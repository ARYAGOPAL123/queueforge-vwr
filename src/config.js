const fs = require("node:fs");

const DEFAULT_CONFIG = Object.freeze({
  MAX_CAPACITY: 10,
  ADMIT_RATE: 2,
  ADMIT_INTERVAL_SECONDS: 60,
  ADMISSION_TICK_SECONDS: 30,
  SESSION_TIMEOUT_MINUTES: 5
});

function readPositiveNumber(value, fallback, name) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    if (value === undefined || value === null || value === "") {
      return fallback;
    }
    throw new Error(`${name} must be a positive number.`);
  }
  return number;
}

function normalizeConfig(input = {}) {
  const config = {
    MAX_CAPACITY: Math.floor(readPositiveNumber(input.MAX_CAPACITY, DEFAULT_CONFIG.MAX_CAPACITY, "MAX_CAPACITY")),
    ADMIT_RATE: Math.floor(readPositiveNumber(input.ADMIT_RATE, DEFAULT_CONFIG.ADMIT_RATE, "ADMIT_RATE")),
    ADMIT_INTERVAL_SECONDS: readPositiveNumber(
      input.ADMIT_INTERVAL_SECONDS,
      DEFAULT_CONFIG.ADMIT_INTERVAL_SECONDS,
      "ADMIT_INTERVAL_SECONDS"
    ),
    ADMISSION_TICK_SECONDS: readPositiveNumber(
      input.ADMISSION_TICK_SECONDS,
      DEFAULT_CONFIG.ADMISSION_TICK_SECONDS,
      "ADMISSION_TICK_SECONDS"
    ),
    SESSION_TIMEOUT_MINUTES: readPositiveNumber(
      input.SESSION_TIMEOUT_MINUTES,
      DEFAULT_CONFIG.SESSION_TIMEOUT_MINUTES,
      "SESSION_TIMEOUT_MINUTES"
    )
  };

  if (config.MAX_CAPACITY < 1) {
    throw new Error("MAX_CAPACITY must be at least 1.");
  }
  if (config.ADMIT_RATE < 1) {
    throw new Error("ADMIT_RATE must be at least 1.");
  }

  return Object.freeze({
    ...config,
    SESSION_TIMEOUT_MS: config.SESSION_TIMEOUT_MINUTES * 60 * 1000,
    ADMISSION_TICK_MS: config.ADMISSION_TICK_SECONDS * 1000,
    ADMIT_INTERVAL_MS: config.ADMIT_INTERVAL_SECONDS * 1000
  });
}

function loadCapacityFile(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  return normalizeConfig(JSON.parse(raw));
}

module.exports = {
  DEFAULT_CONFIG,
  loadCapacityFile,
  normalizeConfig
};
