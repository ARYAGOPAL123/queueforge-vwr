const { normalizeConfig } = require("./config");

class VirtualWaitingRoom {
  constructor(config = {}) {
    this.config = normalizeConfig(config);
    this.activeUsers = new Map();
    this.queuedUsers = new Map();
    this.queue = [];
    this.auditLog = [];
    this.metrics = {
      totalRequests: 0,
      directAdmissions: 0,
      queued: 0,
      queueAdmissions: 0,
      expired: 0,
      left: 0,
      duplicateRequests: 0,
      peakQueueLength: 0,
      peakActiveUsers: 0,
      maxEstimatedWaitSeconds: 0
    };
  }

  requestAccess(userId, now = Date.now(), metadata = {}) {
    const id = normalizeUserId(userId);
    this.expireSessions(now);
    this.metrics.totalRequests += 1;

    if (this.activeUsers.has(id)) {
      this.metrics.duplicateRequests += 1;
      return this.statusFor(id, now, "already_active");
    }

    if (this.queuedUsers.has(id)) {
      this.metrics.duplicateRequests += 1;
      return this.statusFor(id, now, "already_queued");
    }

    if (this.activeUsers.size < this.config.MAX_CAPACITY && this.queue.length === 0) {
      const admitted = this.admitUser(id, now, "direct", metadata);
      this.metrics.directAdmissions += 1;
      this.writeAudit("admitted", id, now, `Spot ${this.activeUsers.size}/${this.config.MAX_CAPACITY}`);
      return admitted;
    }

    const queued = this.enqueueUser(id, now, metadata);
    this.metrics.queued += 1;
    this.metrics.peakQueueLength = Math.max(this.metrics.peakQueueLength, this.queue.length);
    this.metrics.maxEstimatedWaitSeconds = Math.max(
      this.metrics.maxEstimatedWaitSeconds,
      queued.estimatedWaitSeconds
    );
    this.writeAudit("queued", id, now, `Position #${queued.position}`);
    return queued;
  }

  processAdmissionTick(now = Date.now()) {
    const expired = this.expireSessions(now);
    const admitted = [];
    const perTick = this.admissionsPerTick();

    while (
      admitted.length < perTick &&
      this.activeUsers.size < this.config.MAX_CAPACITY &&
      this.queue.length > 0
    ) {
      const entry = this.queue.shift();
      this.queuedUsers.delete(entry.userId);
      const result = this.admitUser(entry.userId, now, "queue", entry.metadata);
      this.metrics.queueAdmissions += 1;
      this.writeAudit("admitted_from_queue", entry.userId, now, `Spot ${this.activeUsers.size}/${this.config.MAX_CAPACITY}`);
      admitted.push(result);
    }

    return { expired, admitted };
  }

  leave(userId, now = Date.now()) {
    const id = normalizeUserId(userId);
    this.expireSessions(now);

    if (this.activeUsers.delete(id)) {
      this.metrics.left += 1;
      this.writeAudit("left", id, now, "User left live site");
      return { userId: id, status: "left", wasActive: true, wasQueued: false };
    }

    if (this.queuedUsers.has(id)) {
      const entry = this.queuedUsers.get(id);
      this.queuedUsers.delete(id);
      this.queue = this.queue.filter((queued) => queued.userId !== id);
      this.metrics.left += 1;
      this.writeAudit("cancelled", id, now, `Removed from position #${entry.positionSnapshot}`);
      return { userId: id, status: "left", wasActive: false, wasQueued: true };
    }

    return { userId: id, status: "not_found", wasActive: false, wasQueued: false };
  }

  statusFor(userId, now = Date.now(), reason = "status") {
    const id = normalizeUserId(userId);
    this.expireSessions(now);

    if (this.activeUsers.has(id)) {
      const active = this.activeUsers.get(id);
      return {
        userId: id,
        status: "active",
        reason,
        admittedAt: active.admittedAt,
        expiresAt: active.expiresAt,
        remainingSeconds: Math.max(0, Math.ceil((active.expiresAt - now) / 1000)),
        activeCount: this.activeUsers.size,
        capacity: this.config.MAX_CAPACITY,
        queueLength: this.queue.length
      };
    }

    if (this.queuedUsers.has(id)) {
      const position = this.positionFor(id);
      const waitMs = this.estimateWaitMs(id, now);
      return {
        userId: id,
        status: "queued",
        reason,
        position,
        estimatedWaitSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
        estimatedWaitMinutes: Math.max(1, Math.ceil(waitMs / (60 * 1000))),
        activeCount: this.activeUsers.size,
        capacity: this.config.MAX_CAPACITY,
        queueLength: this.queue.length
      };
    }

    return {
      userId: id,
      status: "unknown",
      reason,
      activeCount: this.activeUsers.size,
      capacity: this.config.MAX_CAPACITY,
      queueLength: this.queue.length
    };
  }

  snapshot(now = Date.now()) {
    this.expireSessions(now);

    const active = [...this.activeUsers.values()].map((entry) => ({
      userId: entry.userId,
      admittedAt: entry.admittedAt,
      source: entry.source,
      metadata: entry.metadata,
      expiresAt: entry.expiresAt,
      remainingSeconds: Math.max(0, Math.ceil((entry.expiresAt - now) / 1000))
    }));

    const queue = this.queue.map((entry, index) => {
      const waitMs = this.estimateWaitMs(entry.userId, now);
      return {
        userId: entry.userId,
        enqueuedAt: entry.enqueuedAt,
        metadata: entry.metadata,
        position: index + 1,
        estimatedWaitSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
        estimatedWaitMinutes: Math.max(1, Math.ceil(waitMs / (60 * 1000)))
      };
    });

    return {
      now,
      config: publicConfig(this.config),
      active,
      queue,
      metrics: { ...this.metrics },
      analytics: this.analytics(now),
      recentEvents: this.auditLog.slice(-30).reverse(),
      capacity: {
        used: active.length,
        total: this.config.MAX_CAPACITY,
        available: Math.max(0, this.config.MAX_CAPACITY - active.length)
      }
    };
  }

  reset() {
    this.activeUsers.clear();
    this.queuedUsers.clear();
    this.queue = [];
    this.auditLog = [];
    this.metrics = {
      totalRequests: 0,
      directAdmissions: 0,
      queued: 0,
      queueAdmissions: 0,
      expired: 0,
      left: 0,
      duplicateRequests: 0,
      peakQueueLength: 0,
      peakActiveUsers: 0,
      maxEstimatedWaitSeconds: 0
    };
  }

  enqueueUser(userId, now, metadata = {}) {
    const entry = {
      userId,
      enqueuedAt: now,
      metadata,
      positionSnapshot: this.queue.length + 1
    };
    this.queue.push(entry);
    this.queuedUsers.set(userId, entry);
    return this.statusFor(userId, now, "queued");
  }

  admitUser(userId, now, source, metadata = {}) {
    const entry = {
      userId,
      admittedAt: now,
      source,
      metadata,
      expiresAt: now + this.config.SESSION_TIMEOUT_MS
    };
    this.activeUsers.set(userId, entry);
    this.metrics.peakActiveUsers = Math.max(this.metrics.peakActiveUsers, this.activeUsers.size);
    return {
      userId,
      status: "active",
      reason: source === "direct" ? "admitted" : "admitted_from_queue",
      admittedAt: entry.admittedAt,
      expiresAt: entry.expiresAt,
      remainingSeconds: Math.ceil(this.config.SESSION_TIMEOUT_MS / 1000),
      activeCount: this.activeUsers.size,
      capacity: this.config.MAX_CAPACITY,
      queueLength: this.queue.length,
      spot: this.activeUsers.size,
      metadata
    };
  }

  expireSessions(now) {
    const expired = [];
    for (const [userId, entry] of this.activeUsers.entries()) {
      if (entry.expiresAt <= now) {
        this.activeUsers.delete(userId);
        expired.push({ userId, expiredAt: now, admittedAt: entry.admittedAt });
        this.metrics.expired += 1;
        this.writeAudit("expired", userId, now, "Session timeout reached");
      }
    }
    return expired;
  }

  admissionsPerTick() {
    const ticksPerInterval = this.config.ADMIT_INTERVAL_MS / this.config.ADMISSION_TICK_MS;
    return Math.max(1, Math.floor(this.config.ADMIT_RATE / ticksPerInterval));
  }

  positionFor(userId) {
    const index = this.queue.findIndex((entry) => entry.userId === userId);
    return index === -1 ? null : index + 1;
  }

  estimateWaitMs(userId, now = Date.now()) {
    if (!this.queuedUsers.has(userId)) {
      return 0;
    }

    const perTick = this.admissionsPerTick();
    const maxCapacity = this.config.MAX_CAPACITY;
    const sessionMs = this.config.SESSION_TIMEOUT_MS;
    const tickMs = this.config.ADMISSION_TICK_MS;
    const queue = this.queue.map((entry) => entry.userId);
    const activeExpiries = [...this.activeUsers.values()]
      .map((entry) => entry.expiresAt)
      .sort((a, b) => a - b);

    let cursor = now;
    for (let guard = 0; guard < 10000; guard += 1) {
      cursor += tickMs;

      while (activeExpiries.length > 0 && activeExpiries[0] <= cursor) {
        activeExpiries.shift();
      }

      const seats = Math.max(0, maxCapacity - activeExpiries.length);
      const admissions = Math.min(perTick, seats, queue.length);

      for (let index = 0; index < admissions; index += 1) {
        const nextUser = queue.shift();
        if (nextUser === userId) {
          return cursor - now;
        }
        activeExpiries.push(cursor + sessionMs);
      }

      activeExpiries.sort((a, b) => a - b);
    }

    return tickMs * queue.length;
  }

  writeAudit(type, userId, at, detail) {
    this.auditLog.push({ type, userId, at, detail });
    if (this.auditLog.length > 500) {
      this.auditLog = this.auditLog.slice(-500);
    }
  }

  analytics(now = Date.now()) {
    const totalAdmissions = this.metrics.directAdmissions + this.metrics.queueAdmissions;
    const queueLength = this.queue.length;
    const activeCount = this.activeUsers.size;
    const saturation = this.config.MAX_CAPACITY === 0
      ? 0
      : Math.round((activeCount / this.config.MAX_CAPACITY) * 100);
    const queuePressure = queueLength === 0
      ? "normal"
      : queueLength < this.config.MAX_CAPACITY
        ? "busy"
        : "surge";
    const nextQueued = this.queue[0]?.userId || null;
    const nextAdmissionAt = queueLength > 0
      ? now + this.config.ADMISSION_TICK_MS
      : null;

    return {
      totalAdmissions,
      rejectionPrevented: this.metrics.queued,
      saturation,
      queuePressure,
      nextQueued,
      nextAdmissionAt,
      activeSlotsRemaining: Math.max(0, this.config.MAX_CAPACITY - activeCount),
      maxEstimatedWaitMinutes: Math.ceil(this.metrics.maxEstimatedWaitSeconds / 60),
      averageQueueAdmissionRatePerMinute: this.config.ADMIT_RATE,
      trafficMix: trafficMix([...this.activeUsers.values(), ...this.queue]),
      riskScore: Math.min(100, saturation + Math.min(50, queueLength * 3))
    };
  }
}

function normalizeUserId(userId) {
  const id = String(userId || "").trim();
  if (!id) {
    throw new Error("userId is required.");
  }
  return id.slice(0, 80);
}

function publicConfig(config) {
  return {
    MAX_CAPACITY: config.MAX_CAPACITY,
    ADMIT_RATE: config.ADMIT_RATE,
    ADMIT_INTERVAL_SECONDS: config.ADMIT_INTERVAL_SECONDS,
    ADMISSION_TICK_SECONDS: config.ADMISSION_TICK_SECONDS,
    SESSION_TIMEOUT_MINUTES: config.SESSION_TIMEOUT_MINUTES
  };
}

function trafficMix(entries) {
  const bySource = {};
  const byRegion = {};
  for (const entry of entries) {
    const source = entry.metadata?.source || "unknown";
    const region = entry.metadata?.region || "unknown";
    bySource[source] = (bySource[source] || 0) + 1;
    byRegion[region] = (byRegion[region] || 0) + 1;
  }
  return { bySource, byRegion };
}

module.exports = {
  VirtualWaitingRoom,
  normalizeUserId
};
