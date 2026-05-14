(function () {
  const page = document.body.dataset.page;
  const state = {
    pollId: null
  };

  if (page === "dashboard") {
    bootDashboard();
  }
  if (page === "wait") {
    bootWaitPage();
  }
  if (page === "site") {
    bootSitePage();
  }

  function bootDashboard() {
    const form = document.getElementById("accessForm");
    const userInput = document.getElementById("userId");
    const refresh = document.getElementById("refreshState");
    const replaySample = document.getElementById("replaySample");
    const replayRealistic = document.getElementById("replayRealistic");
    const replayFlash = document.getElementById("replayFlash");
    const replayBot = document.getElementById("replayBot");
    const resetSystem = document.getElementById("resetSystem");
    userInput.value = getOrCreateUserId();

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const userId = userInput.value.trim() || getOrCreateUserId(true);
      localStorage.setItem("queueforge:userId", userId);
      setGatewayStatus("Checking");

      try {
        const result = await postJson("/api/request-access", { userId });
        renderDecision(result);
        setGatewayStatus(result.status === "active" ? "Admitted" : "Queued");
        setTimeout(() => {
          window.location.href = result.redirectTo;
        }, 450);
      } catch (error) {
        setGatewayStatus("Error");
        renderDecision({ status: "error", message: error.message });
      }
    });

    refresh.addEventListener("click", () => loadDashboardState());
    replaySample.addEventListener("click", () => replayDataset("sample"));
    replayRealistic.addEventListener("click", () => replayDataset("realistic"));
    replayFlash.addEventListener("click", () => replayDataset("flash"));
    replayBot.addEventListener("click", () => replayDataset("bot"));
    resetSystem.addEventListener("click", resetDashboard);
    loadDashboardState();
    state.pollId = setInterval(loadDashboardState, 2500);
  }

  async function loadDashboardState() {
    const snapshot = await getJson("/api/state");
    document.getElementById("activeCount").textContent = snapshot.active.length;
    document.getElementById("queuedCount").textContent = snapshot.queue.length;
    document.getElementById("capacityCount").textContent = `${snapshot.capacity.used}/${snapshot.capacity.total}`;
    document.getElementById("admittedCount").textContent =
      snapshot.metrics.directAdmissions + snapshot.metrics.queueAdmissions;
    document.getElementById("preventedCount").textContent = snapshot.analytics.rejectionPrevented;
    document.getElementById("peakQueueCount").textContent = snapshot.metrics.peakQueueLength;
    document.getElementById("maxWaitCount").textContent = `${snapshot.analytics.maxEstimatedWaitMinutes}m`;
    document.getElementById("pressureCount").textContent = titleCase(snapshot.analytics.queuePressure);
    document.getElementById("capacityStatus").textContent = `${snapshot.capacity.used}/${snapshot.capacity.total}`;
    document.getElementById("queueStatus").textContent = `${snapshot.queue.length} waiting`;
    document.getElementById("riskStatus").textContent = `Risk ${snapshot.analytics.riskScore}`;
    renderOpsStrip(snapshot);
    renderTrafficMix(snapshot.analytics.trafficMix);
    renderCapacity(snapshot);
    renderQueue(snapshot.queue);
    renderAudit(snapshot.recentEvents);
  }

  async function replayDataset(dataset) {
    const label = dataset === "realistic" ? "Realistic surge" : "Sample surge";
    setDemoStatus(`Running ${label}`);
    const result = await postJson("/api/admin/replay", { dataset, reset: true });
    setDemoStatus(`${result.replayed} events replayed`);
    renderReplayDecision(result);
    await loadDashboardState();
  }

  async function resetDashboard() {
    setDemoStatus("Resetting");
    await postJson("/api/admin/reset", {});
    setDemoStatus("Reset complete");
    await loadDashboardState();
  }

  function setDemoStatus(text) {
    document.getElementById("demoStatus").textContent = text;
  }

  function renderReplayDecision(result) {
    const queued = result.decisions.filter((entry) => entry.result === "queued").length;
    const admitted = result.decisions.length - queued;
    const peakQueue = result.snapshot.metrics.peakQueueLength;
    const maxWait = result.snapshot.analytics.maxEstimatedWaitMinutes;
    const box = document.getElementById("decisionBox");
    box.innerHTML = `<span class="decision-kicker">Dataset replay</span><strong>${escapeHtml(result.dataset)}</strong><small>${admitted} admitted, ${queued} queued, peak queue ${peakQueue}, max wait ${maxWait}m</small>`;
  }

  function renderOpsStrip(snapshot) {
    const nextQueued = snapshot.analytics.nextQueued || "none";
    const nextAdmission = snapshot.analytics.nextAdmissionAt
      ? formatClock(snapshot.analytics.nextAdmissionAt)
      : "waiting";
    document.getElementById("opsStrip").innerHTML = `
      <span>Next queued: ${escapeHtml(nextQueued)}</span>
      <span>Slots open: ${snapshot.analytics.activeSlotsRemaining}</span>
      <span>Rate: ${snapshot.analytics.averageQueueAdmissionRatePerMinute}/min</span>
      <span>Next tick: ${nextAdmission}</span>
      <span>Risk: ${snapshot.analytics.riskScore}</span>
    `;
  }

  function renderTrafficMix(mix) {
    renderMixList(document.getElementById("sourceMix"), mix.bySource);
    renderMixList(document.getElementById("regionMix"), mix.byRegion);
  }

  function renderMixList(container, values) {
    const entries = Object.entries(values || {}).sort((a, b) => b[1] - a[1]);
    if (entries.length === 0) {
      container.innerHTML = `<div class="empty-row">No traffic metadata</div>`;
      return;
    }
    const max = Math.max(...entries.map((entry) => entry[1]));
    container.innerHTML = entries.map(([label, count]) => `
      <div class="mix-row">
        <span>${escapeHtml(label)}</span>
        <div class="mix-track" aria-hidden="true"><b style="width: ${(count / max) * 100}%"></b></div>
        <strong>${count}</strong>
      </div>
    `).join("");
  }

  function renderDecision(result) {
    const box = document.getElementById("decisionBox");
    if (result.status === "active") {
      box.innerHTML = `<span class="decision-kicker">Last decision</span><strong>${escapeHtml(result.userId)} admitted</strong><small>Spot ${result.spot}/${result.capacity}</small>`;
      return;
    }
    if (result.status === "queued") {
      box.innerHTML = `<span class="decision-kicker">Last decision</span><strong>${escapeHtml(result.userId)} queued</strong><small>Position #${result.position}, ${result.estimatedWaitMinutes} min estimate</small>`;
      return;
    }
    box.innerHTML = `<span class="decision-kicker">Last decision</span><strong>Request failed</strong><small>${escapeHtml(result.message || "Unknown error")}</small>`;
  }

  function setGatewayStatus(text) {
    document.getElementById("gatewayStatus").textContent = text;
  }

  function renderCapacity(snapshot) {
    const grid = document.getElementById("capacityGrid");
    const activeByIndex = new Map(snapshot.active.map((entry, index) => [index, entry]));
    const cells = [];
    for (let index = 0; index < snapshot.capacity.total; index += 1) {
      const entry = activeByIndex.get(index);
      cells.push(`
        <div class="capacity-cell ${entry ? "filled" : ""}">
          <span>${String(index + 1).padStart(2, "0")}</span>
          <strong>${entry ? escapeHtml(entry.userId) : "Open"}</strong>
          <small>${entry ? formatSeconds(entry.remainingSeconds) : "Ready"}</small>
        </div>
      `);
    }
    grid.innerHTML = cells.join("");
  }

  function renderQueue(queue) {
    const list = document.getElementById("queueList");
    if (queue.length === 0) {
      list.innerHTML = `<li class="empty-row">No users waiting</li>`;
      return;
    }
    list.innerHTML = queue.map((entry) => `
      <li>
        <span class="queue-position">#${entry.position}</span>
        <strong>${escapeHtml(entry.userId)}</strong>
        <small>${entry.estimatedWaitMinutes} min</small>
      </li>
    `).join("");
  }

  function renderAudit(events) {
    const list = document.getElementById("auditList");
    if (events.length === 0) {
      list.innerHTML = `<div class="empty-row">No events yet</div>`;
      return;
    }
    list.innerHTML = events.map((event) => `
      <div class="audit-row">
        <span>${formatClock(event.at)}</span>
        <strong>${escapeHtml(event.userId)}</strong>
        <small>${escapeHtml(event.type.replaceAll("_", " "))}</small>
      </div>
    `).join("");
  }

  function bootWaitPage() {
    const userId = getUserIdFromUrl();
    if (!userId) {
      window.location.href = "/";
      return;
    }
    localStorage.setItem("queueforge:userId", userId);
    document.getElementById("waitUser").textContent = userId;
    document.getElementById("leaveQueue").addEventListener("click", async () => {
      await postJson("/api/leave", { userId });
      window.location.href = "/";
    });

    pollWaitStatus(userId);
    state.pollId = setInterval(() => pollWaitStatus(userId), 2000);
  }

  async function pollWaitStatus(userId) {
    const status = await getJson(`/api/status?userId=${encodeURIComponent(userId)}`);
    if (status.status === "active") {
      window.location.href = `/site.html?userId=${encodeURIComponent(userId)}`;
      return;
    }
    if (status.status !== "queued") {
      window.location.href = "/";
      return;
    }

    document.getElementById("waitPosition").textContent = `#${status.position}`;
    document.getElementById("waitMessage").textContent =
      `You are number ${status.position} in line. Estimated wait: ${status.estimatedWaitMinutes} minutes.`;
    document.getElementById("waitQueueLength").textContent = `${status.queueLength} waiting`;
    const progress = Math.max(6, Math.min(96, 100 - (status.position / Math.max(status.queueLength, 1)) * 100));
    document.getElementById("waitProgress").style.width = `${progress}%`;
  }

  function bootSitePage() {
    const userId = getUserIdFromUrl();
    if (!userId) {
      window.location.href = "/";
      return;
    }
    localStorage.setItem("queueforge:userId", userId);
    document.getElementById("siteWelcome").textContent = `${userId} admitted`;
    document.getElementById("leaveSite").addEventListener("click", async () => {
      await postJson("/api/leave", { userId });
      window.location.href = "/";
    });

    pollSiteStatus(userId);
    state.pollId = setInterval(() => pollSiteStatus(userId), 1000);
  }

  async function pollSiteStatus(userId) {
    const status = await getJson(`/api/status?userId=${encodeURIComponent(userId)}`);
    if (status.status !== "active") {
      window.location.href = "/";
      return;
    }
    document.getElementById("sessionTimer").textContent = formatSeconds(status.remainingSeconds);
  }

  async function getJson(url) {
    const response = await fetch(url, { headers: { Accept: "application/json" } });
    if (!response.ok) {
      throw new Error(`Request failed with ${response.status}`);
    }
    return response.json();
  }

  async function postJson(url, body) {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body)
    });
    if (!response.ok) {
      throw new Error(`Request failed with ${response.status}`);
    }
    return response.json();
  }

  function getOrCreateUserId(forceNew) {
    if (!forceNew) {
      const existing = localStorage.getItem("queueforge:userId");
      if (existing) {
        return existing;
      }
    }
    const generated = `Browser_${Math.random().toString(16).slice(2, 8)}`;
    localStorage.setItem("queueforge:userId", generated);
    return generated;
  }

  function getUserIdFromUrl() {
    return new URLSearchParams(window.location.search).get("userId");
  }

  function formatSeconds(totalSeconds) {
    const safe = Math.max(0, Number(totalSeconds) || 0);
    const minutes = Math.floor(safe / 60);
    const seconds = safe % 60;
    return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }

  function formatClock(timestamp) {
    return new Date(timestamp).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
  }

  function escapeHtml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function titleCase(value) {
    return String(value || "")
      .split("_")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ");
  }
})();
