const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { URL } = require("node:url");
const { loadCapacityFile } = require("./config");
const { VirtualWaitingRoom } = require("./virtualWaitingRoom");
const { readTrafficCsv } = require("./simulator");

const ROOT_DIR = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const CAPACITY_FILE = path.join(ROOT_DIR, "data", "capacity.json");
const DATA_DIR = path.join(ROOT_DIR, "data");
const PORT = Number(process.env.PORT || 3000);
const DATASETS = Object.freeze({
  sample: "traffic_surge.csv",
  realistic: "traffic_realistic.csv",
  flash: "traffic_flash_sale.csv",
  bot: "traffic_bot_attack.csv"
});

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8"
};

function createServer(room = new VirtualWaitingRoom(loadCapacityFile(CAPACITY_FILE))) {
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);

      if (request.method === "GET" && url.pathname === "/gate") {
        return handleGateway(request, response, room, url);
      }

      if (url.pathname.startsWith("/api/")) {
        return await handleApi(request, response, room, url);
      }

      return serveStatic(request, response, url);
    } catch (error) {
      return sendJson(response, 500, {
        error: "internal_server_error",
        message: error.message
      });
    }
  });

  return server;
}

function handleGateway(request, response, room, url) {
  const userId = url.searchParams.get("userId") || getCookie(request, "vwr_user") || makeBrowserUserId();
  const result = room.requestAccess(userId, Date.now(), {
    source: url.searchParams.get("source") || "browser",
    path: url.searchParams.get("path") || "/gate",
    region: url.searchParams.get("region") || "unknown",
    ip: clientIp(request)
  });
  const destination = result.status === "active" ? "/site.html" : "/wait.html";
  response.writeHead(302, {
    Location: `${destination}?userId=${encodeURIComponent(result.userId)}`,
    "Set-Cookie": `vwr_user=${encodeURIComponent(result.userId)}; Path=/; SameSite=Lax`
  });
  response.end();
}

async function handleApi(request, response, room, url) {
  if (request.method === "POST" && url.pathname === "/api/request-access") {
    const body = await readJson(request);
    const result = room.requestAccess(body.userId || makeBrowserUserId(), Date.now(), {
      source: body.source || "manual",
      path: body.path || "/",
      region: body.region || "unknown",
      ip: clientIp(request)
    });
    return sendJson(response, 200, {
      ...result,
      redirectTo: result.status === "active"
        ? `/site.html?userId=${encodeURIComponent(result.userId)}`
        : `/wait.html?userId=${encodeURIComponent(result.userId)}`
    });
  }

  if (request.method === "GET" && url.pathname === "/api/status") {
    const userId = url.searchParams.get("userId");
    if (!userId) {
      return sendJson(response, 400, { error: "missing_user_id" });
    }
    return sendJson(response, 200, room.statusFor(userId));
  }

  if (request.method === "GET" && url.pathname === "/api/state") {
    return sendJson(response, 200, room.snapshot());
  }

  if (request.method === "GET" && url.pathname === "/api/health") {
    return sendJson(response, 200, {
      ok: true,
      service: "queueforge-vwr",
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      capacity: room.snapshot().capacity
    });
  }

  if (request.method === "GET" && url.pathname === "/api/metrics") {
    return sendText(response, 200, metricsText(room.snapshot()), "text/plain; charset=utf-8");
  }

  if (request.method === "GET" && url.pathname === "/api/datasets") {
    return sendJson(response, 200, listDatasets());
  }

  if (request.method === "GET" && url.pathname === "/api/export/events.csv") {
    return sendCsv(response, "queueforge-events.csv", auditLogToCsv(room.snapshot().recentEvents));
  }

  if (request.method === "POST" && url.pathname === "/api/admin/replay") {
    const body = await readJson(request);
    const dataset = DATASETS[body.dataset] || DATASETS.sample;
    const reset = body.reset !== false;
    const replayed = replayDataset(room, path.join(DATA_DIR, dataset), { reset });
    return sendJson(response, 200, replayed);
  }

  if (request.method === "POST" && url.pathname === "/api/leave") {
    const body = await readJson(request);
    if (!body.userId) {
      return sendJson(response, 400, { error: "missing_user_id" });
    }
    return sendJson(response, 200, room.leave(body.userId));
  }

  if (request.method === "POST" && url.pathname === "/api/admin/reset") {
    room.reset();
    return sendJson(response, 200, { ok: true });
  }

  return sendJson(response, 404, { error: "not_found" });
}

function serveStatic(request, response, url) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return sendJson(response, 405, { error: "method_not_allowed" });
  }

  const pathname = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
  const targetPath = path.resolve(PUBLIC_DIR, `.${pathname}`);
  const relative = path.relative(PUBLIC_DIR, targetPath);

  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    return sendJson(response, 403, { error: "forbidden" });
  }

  fs.readFile(targetPath, (error, data) => {
    if (error) {
      return sendJson(response, 404, { error: "not_found" });
    }
    const extension = path.extname(targetPath);
    response.writeHead(200, {
      "Content-Type": MIME_TYPES[extension] || "application/octet-stream",
      "Cache-Control": "no-store"
    });
    if (request.method === "HEAD") {
      return response.end();
    }
    return response.end(data);
  });
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let raw = "";
    request.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        request.destroy();
        reject(new Error("Request body too large."));
      }
    });
    request.on("end", () => {
      if (!raw.trim()) {
        return resolve({});
      }
      try {
        return resolve(JSON.parse(raw));
      } catch (error) {
        return reject(new Error("Invalid JSON body."));
      }
    });
    request.on("error", reject);
  });
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(payload, null, 2));
}

function sendText(response, statusCode, text, contentType) {
  response.writeHead(statusCode, {
    "Content-Type": contentType,
    "Cache-Control": "no-store"
  });
  response.end(text);
}

function sendCsv(response, filename, csv) {
  response.writeHead(200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${filename}"`,
    "Cache-Control": "no-store"
  });
  response.end(csv);
}

function replayDataset(room, filePath, options = {}) {
  if (options.reset) {
    room.reset();
  }

  const events = readTrafficCsv(filePath);
  const baseNow = Date.now();
  const firstAt = events[0]?.at || 0;
  const decisions = events.map((event) => {
    const simulatedNow = baseNow + (event.at - firstAt);
    const result = room.requestAccess(event.userId, simulatedNow, event.metadata);
    return {
      timestamp: event.timestamp,
      userId: event.userId,
      action: event.action,
      result: result.status,
      position: result.position || null,
      spot: result.spot || null,
      estimatedWaitMinutes: result.estimatedWaitMinutes || 0
    };
  });

  return {
    dataset: path.basename(filePath),
    replayed: decisions.length,
    decisions,
    snapshot: room.snapshot(baseNow + 1000)
  };
}

function auditLogToCsv(events) {
  const rows = [["time", "type", "user_id", "detail"]];
  for (const event of [...events].reverse()) {
    rows.push([
      new Date(event.at).toISOString(),
      event.type,
      event.userId,
      event.detail || ""
    ]);
  }
  return rows.map((row) => row.map(csvCell).join(",")).join("\n");
}

function listDatasets() {
  return Object.entries(DATASETS).map(([id, filename]) => ({
    id,
    filename,
    path: `/data/${filename}`
  }));
}

function metricsText(snapshot) {
  const lines = [
    "# HELP queueforge_active_users Current active users.",
    "# TYPE queueforge_active_users gauge",
    `queueforge_active_users ${snapshot.active.length}`,
    "# HELP queueforge_queued_users Current queued users.",
    "# TYPE queueforge_queued_users gauge",
    `queueforge_queued_users ${snapshot.queue.length}`,
    "# HELP queueforge_total_requests Total access requests.",
    "# TYPE queueforge_total_requests counter",
    `queueforge_total_requests ${snapshot.metrics.totalRequests}`,
    "# HELP queueforge_prevented_overloads Requests protected by the waiting room.",
    "# TYPE queueforge_prevented_overloads counter",
    `queueforge_prevented_overloads ${snapshot.analytics.rejectionPrevented}`,
    "# HELP queueforge_risk_score Operational risk score from capacity saturation and queue pressure.",
    "# TYPE queueforge_risk_score gauge",
    `queueforge_risk_score ${snapshot.analytics.riskScore}`
  ];
  return `${lines.join("\n")}\n`;
}

function clientIp(request) {
  return request.headers["x-forwarded-for"]?.split(",")[0]?.trim()
    || request.socket.remoteAddress
    || "unknown";
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function getCookie(request, name) {
  const cookieHeader = request.headers.cookie || "";
  const cookies = cookieHeader.split(";").map((cookie) => cookie.trim());
  for (const cookie of cookies) {
    const [key, ...value] = cookie.split("=");
    if (key === name) {
      return decodeURIComponent(value.join("="));
    }
  }
  return null;
}

function makeBrowserUserId() {
  return `Guest_${crypto.randomBytes(4).toString("hex")}`;
}

if (require.main === module) {
  const room = new VirtualWaitingRoom(loadCapacityFile(CAPACITY_FILE));
  const server = createServer(room);
  setInterval(() => {
    room.processAdmissionTick(Date.now());
  }, room.config.ADMISSION_TICK_MS);

  server.listen(PORT, () => {
    console.log(`QueueForge VWR running at http://localhost:${PORT}`);
    console.log(`Gateway endpoint: http://localhost:${PORT}/gate`);
  });
}

module.exports = {
  createServer
};
