const fs = require("node:fs");
const path = require("node:path");
const { loadCapacityFile } = require("./config");
const { VirtualWaitingRoom } = require("./virtualWaitingRoom");

const DEFAULT_TRAFFIC_FILE = path.resolve(__dirname, "..", "data", "traffic_surge.csv");
const DEFAULT_CAPACITY_FILE = path.resolve(__dirname, "..", "data", "capacity.json");

function main() {
  const trafficFile = path.resolve(process.argv[2] || DEFAULT_TRAFFIC_FILE);
  const capacityFile = path.resolve(process.argv[3] || DEFAULT_CAPACITY_FILE);
  const events = readTrafficCsv(trafficFile);
  const room = new VirtualWaitingRoom(loadCapacityFile(capacityFile));
  const clock = createSimulationClock(events);
  const tickMs = room.config.ADMISSION_TICK_MS;
  let nextTick = alignNextTick(events[0].at, tickMs);
  const summary = {
    peakQueueLength: 0,
    maxEstimatedWaitMinutes: 0,
    directAdmissions: 0,
    queued: 0
  };

  printHeader("QueueForge VWR Simulation");
  console.log(`Traffic file : ${trafficFile}`);
  console.log(`Capacity file: ${capacityFile}`);
  console.log("");
  console.log("Gateway decisions");
  console.log(pad("Time", 10), pad("User", 10), pad("Action", 18), "Result");
  console.log("-".repeat(72));

  for (const event of events) {
    while (nextTick <= event.at) {
      logTick(room, clock, nextTick);
      nextTick += tickMs;
    }

    const result = room.requestAccess(event.userId, event.at);
    updateSummary(summary, room, result);
    console.log(
      pad(clock.format(event.at), 10),
      pad(event.userId, 10),
      pad(event.action, 18),
      formatDecision(result)
    );
  }

  console.log("");
  console.log("Queue drain");
  console.log(pad("Time", 10), pad("Expired", 18), "Admitted from queue");
  console.log("-".repeat(72));

  const maxDrainTime = events[events.length - 1].at + events.length * tickMs + room.config.SESSION_TIMEOUT_MS * 3;
  while ((room.queue.length > 0 || room.activeUsers.size > 0) && nextTick <= maxDrainTime) {
    logTick(room, clock, nextTick, true);
    nextTick += tickMs;
  }

  console.log("");
  console.log("Final state");
  const snapshot = room.snapshot(nextTick);
  console.log(`Active users : ${snapshot.active.length}`);
  console.log(`Queued users : ${snapshot.queue.length}`);
  console.log(`Total requests: ${snapshot.metrics.totalRequests}`);
  console.log(`Direct admissions: ${summary.directAdmissions}`);
  console.log(`Queued requests : ${summary.queued}`);
  console.log(`Peak queue size: ${summary.peakQueueLength}`);
  console.log(`Max wait shown : ${summary.maxEstimatedWaitMinutes} min`);
}

function logTick(room, clock, at, showEmpty = false) {
  const result = room.processAdmissionTick(at);
  if (!showEmpty && result.expired.length === 0 && result.admitted.length === 0) {
    return;
  }

  const expired = result.expired.map((entry) => entry.userId).join(", ") || "-";
  const admitted = result.admitted.map((entry) => entry.userId).join(", ") || "-";
  console.log(pad(clock.format(at), 10), pad(expired, 18), admitted);
}

function readTrafficCsv(filePath) {
  const raw = fs.readFileSync(filePath, "utf8").trim();
  const [headerLine, ...lines] = raw.split(/\r?\n/);
  const headers = headerLine.split(",").map((header) => header.trim());
  const timestampIndex = headers.indexOf("timestamp");
  const userIndex = headers.indexOf("user_id");
  const actionIndex = headers.indexOf("action");

  if (timestampIndex === -1 || userIndex === -1 || actionIndex === -1) {
    throw new Error("Traffic CSV must include timestamp,user_id,action columns.");
  }

  return lines
    .filter(Boolean)
    .map((line) => {
      const cells = line.split(",").map((cell) => cell.trim());
      return {
        timestamp: cells[timestampIndex],
        at: parseTime(cells[timestampIndex]),
        userId: cells[userIndex],
        action: cells[actionIndex],
        metadata: headers.reduce((metadata, header, index) => {
          if (!["timestamp", "user_id", "action"].includes(header)) {
            metadata[header] = cells[index] || "";
          }
          return metadata;
        }, {})
      };
    })
    .sort((a, b) => a.at - b.at);
}

function parseTime(value) {
  const match = /^(\d{2}):(\d{2}):(\d{2})$/.exec(value);
  if (!match) {
    throw new Error(`Invalid timestamp: ${value}`);
  }
  const [, hours, minutes, seconds] = match.map(Number);
  return ((hours * 60 + minutes) * 60 + seconds) * 1000;
}

function createSimulationClock(events) {
  const first = events[0]?.at || 0;
  return {
    format(at) {
      const totalSeconds = Math.floor(at / 1000);
      const hours = Math.floor(totalSeconds / 3600) % 24;
      const minutes = Math.floor((totalSeconds % 3600) / 60);
      const seconds = totalSeconds % 60;
      return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
    },
    first
  };
}

function alignNextTick(firstEventAt, tickMs) {
  return Math.ceil(firstEventAt / tickMs) * tickMs;
}

function formatDecision(result) {
  if (result.status === "active") {
    return `Admitted (Spot ${result.spot}/${result.capacity})`;
  }
  return `Queued (Position #${result.position}, estimated wait ${result.estimatedWaitMinutes} min)`;
}

function updateSummary(summary, room, result) {
  if (result.status === "active") {
    summary.directAdmissions += result.reason === "admitted" ? 1 : 0;
  }
  if (result.status === "queued") {
    summary.queued += 1;
    summary.maxEstimatedWaitMinutes = Math.max(summary.maxEstimatedWaitMinutes, result.estimatedWaitMinutes);
  }
  summary.peakQueueLength = Math.max(summary.peakQueueLength, room.queue.length);
}

function printHeader(title) {
  console.log(title);
  console.log("=".repeat(title.length));
}

function pad(value, width) {
  const text = String(value);
  return text.length >= width ? text : text.padEnd(width, " ");
}

if (require.main === module) {
  main();
}

module.exports = {
  readTrafficCsv,
  parseTime
};
