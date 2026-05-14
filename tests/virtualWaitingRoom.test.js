const test = require("node:test");
const assert = require("node:assert/strict");
const { VirtualWaitingRoom } = require("../src/virtualWaitingRoom");

const CONFIG = {
  MAX_CAPACITY: 10,
  ADMIT_RATE: 2,
  ADMIT_INTERVAL_SECONDS: 60,
  ADMISSION_TICK_SECONDS: 30,
  SESSION_TIMEOUT_MINUTES: 5
};

test("admits the first 10 users and queues overflow in FIFO order", () => {
  const room = new VirtualWaitingRoom(CONFIG);
  const start = 0;

  for (let index = 1; index <= 10; index += 1) {
    const result = room.requestAccess(`User_${String(index).padStart(2, "0")}`, start + index);
    assert.equal(result.status, "active");
    assert.equal(result.spot, index);
  }

  const user11 = room.requestAccess("User_11", start + 15_000);
  const user12 = room.requestAccess("User_12", start + 20_000);

  assert.equal(user11.status, "queued");
  assert.equal(user11.position, 1);
  assert.equal(user12.status, "queued");
  assert.equal(user12.position, 2);
  assert.equal(room.snapshot(start + 20_000).queue.length, 2);
});

test("matches the traffic surge expectation for User_25", () => {
  const room = new VirtualWaitingRoom(CONFIG);

  for (let index = 1; index <= 25; index += 1) {
    const result = room.requestAccess(`User_${String(index).padStart(2, "0")}`, index * 1000);
    if (index <= 10) {
      assert.equal(result.status, "active");
      assert.equal(result.spot, index);
    }
    if (index === 25) {
      assert.equal(result.status, "queued");
      assert.equal(result.position, 15);
    }
  }
});

test("admits queued users one at a time every 30 seconds after sessions expire", () => {
  const room = new VirtualWaitingRoom(CONFIG);
  const start = 0;

  for (let index = 1; index <= 12; index += 1) {
    room.requestAccess(`User_${index}`, start);
  }

  const beforeExpiry = room.processAdmissionTick(start + 4 * 60 * 1000 + 30 * 1000);
  assert.deepEqual(beforeExpiry.admitted, []);
  assert.equal(room.statusFor("User_11", start + 4 * 60 * 1000 + 30 * 1000).status, "queued");

  const firstTick = room.processAdmissionTick(start + 5 * 60 * 1000);
  assert.equal(firstTick.expired.length, 10);
  assert.equal(firstTick.admitted.length, 1);
  assert.equal(firstTick.admitted[0].userId, "User_11");

  const secondTick = room.processAdmissionTick(start + 5 * 60 * 1000 + 30 * 1000);
  assert.equal(secondTick.admitted.length, 1);
  assert.equal(secondTick.admitted[0].userId, "User_12");
});

test("duplicate users keep their existing state", () => {
  const room = new VirtualWaitingRoom(CONFIG);

  for (let index = 1; index <= 11; index += 1) {
    room.requestAccess(`User_${index}`, 0);
  }

  const duplicateActive = room.requestAccess("User_1", 1000);
  const duplicateQueued = room.requestAccess("User_11", 1000);

  assert.equal(duplicateActive.status, "active");
  assert.equal(duplicateActive.reason, "already_active");
  assert.equal(duplicateQueued.status, "queued");
  assert.equal(duplicateQueued.reason, "already_queued");
  assert.equal(duplicateQueued.position, 1);
  assert.equal(room.snapshot(1000).queue.length, 1);
});

test("estimated wait accounts for capacity and admission rate", () => {
  const room = new VirtualWaitingRoom(CONFIG);
  const start = 0;

  for (let index = 1; index <= 11; index += 1) {
    room.requestAccess(`User_${index}`, start);
  }

  const status = room.statusFor("User_11", start);
  assert.equal(status.status, "queued");
  assert.equal(status.position, 1);
  assert.equal(status.estimatedWaitMinutes, 5);
});

test("preserves request metadata in queue snapshots and traffic analytics", () => {
  const room = new VirtualWaitingRoom(CONFIG);

  for (let index = 1; index <= 10; index += 1) {
    room.requestAccess(`User_${index}`, 0, {
      source: "email",
      region: "IN",
      path: "/flash-sale"
    });
  }

  room.requestAccess("User_11", 1000, {
    source: "paid_search",
    region: "US",
    path: "/checkout"
  });

  const snapshot = room.snapshot(1000);
  assert.equal(snapshot.queue[0].metadata.source, "paid_search");
  assert.equal(snapshot.analytics.trafficMix.bySource.email, 10);
  assert.equal(snapshot.analytics.trafficMix.bySource.paid_search, 1);
  assert.equal(snapshot.analytics.trafficMix.byRegion.IN, 10);
  assert.equal(snapshot.analytics.trafficMix.byRegion.US, 1);
});

test("analytics expose operational pressure and risk", () => {
  const room = new VirtualWaitingRoom(CONFIG);

  for (let index = 1; index <= 25; index += 1) {
    room.requestAccess(`User_${index}`, index * 1000);
  }

  const snapshot = room.snapshot(30_000);
  assert.equal(snapshot.analytics.queuePressure, "surge");
  assert.equal(snapshot.analytics.rejectionPrevented, 15);
  assert.equal(snapshot.metrics.peakQueueLength, 15);
  assert.ok(snapshot.analytics.riskScore > 0);
});
