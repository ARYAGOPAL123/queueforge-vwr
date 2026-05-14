# QueueForge VWR

QueueForge VWR is a complete, dependency-free Virtual Waiting Room implementation for the "Core web2 full stack traffic problem" challenge.

It includes:

- A backend gateway that admits users only when capacity is available.
- A FIFO queue for overflow traffic.
- A waiting page that shows position and estimated wait time.
- Scheduled admission logic that admits queued users at the configured rate.
- Session expiration so active users leave automatically after the timeout.
- A browser dashboard for live state.
- Admin demo controls for replaying the sample and realistic datasets in the UI.
- Operational analytics: prevented overloads, peak queue size, pressure state, max wait, and next admission.
- Traffic intelligence by source and region.
- Health and Prometheus-style metrics endpoints for operational readiness.
- CSV export for recent queue events.
- CSV/JSON datasets and a simulator.
- Multiple scenario datasets for judging stress behavior.
- Automated tests for the core queue behavior.

## Challenge Rules Implemented

The supplied capacity limits are in [data/capacity.json](data/capacity.json):

| Parameter | Value | Behavior |
| --- | ---: | --- |
| `MAX_CAPACITY` | 10 | Maximum active users on the live site. |
| `ADMIT_RATE` | 2 | Users admitted from the queue per configured interval. |
| `ADMIT_INTERVAL_SECONDS` | 60 | Admission-rate window. |
| `ADMISSION_TICK_SECONDS` | 30 | Scheduler tick. With `ADMIT_RATE=2/60s`, this admits 1 user every 30 seconds. |
| `SESSION_TIMEOUT_MINUTES` | 5 | Active users expire after 5 minutes. |

## Run Locally

No install step is required because the project uses only Node.js built-ins.

```bash
npm start
```

Open:

```text
http://localhost:3000
```

Recruiter demo flow:

1. Open the dashboard.
2. Click `Sample surge` to replay the official challenge dataset.
3. Click `Realistic surge`, `Flash sale`, or `Bot spike` to replay advanced scenarios.
4. Watch Active, Queued, Prevented, Peak Queue, Max Wait, Pressure, Risk, capacity slots, traffic source mix, region mix, FIFO queue, and audit stream update.
5. Click `Export CSV` to download the recent audit events.

Optional environment variable:

```bash
PORT=4000 npm start
```

Windows PowerShell fallback if `npm.ps1` is blocked by execution policy:

```powershell
node src/server.js
```

## Run the Simulation

Golden challenge dataset:

```bash
npm run simulate
```

Direct command:

```bash
node src/simulator.js data/traffic_surge.csv data/capacity.json
```

The simulator reads [data/traffic_surge.csv](data/traffic_surge.csv), applies [data/capacity.json](data/capacity.json), prints each gateway decision, then continues time until the queue drains.

The dataset intentionally includes the recruiter examples:

- `User_01` at `09:00:01` is admitted as spot `1/10`.
- `User_05` at `09:00:05` is admitted as spot `5/10`.
- `User_11` at `09:00:15` is queued at position `#1`.
- `User_12` at `09:00:20` is queued at position `#2`.
- `User_25` at `09:00:45` is queued at position `#15`.

Realistic stress dataset:

```bash
npm run simulate:realistic
```

Direct command:

```bash
node src/simulator.js data/traffic_realistic.csv data/capacity.json
```

[data/traffic_realistic.csv](data/traffic_realistic.csv) is a synthetic but realistic campaign-spike dataset. It keeps the required `timestamp,user_id,action` fields and adds `source,path,region` fields so the file looks closer to actual web traffic logs while remaining easy to grade. This is better than replacing the recruiter dataset because judges can verify the exact expected rows first, then run the richer surge scenario.

Additional scenarios:

```bash
node src/simulator.js data/traffic_flash_sale.csv data/capacity.json
node src/simulator.js data/traffic_bot_attack.csv data/capacity.json
```

- [data/traffic_flash_sale.csv](data/traffic_flash_sale.csv): dense burst from marketing channels and checkout paths.
- [data/traffic_bot_attack.csv](data/traffic_bot_attack.csv): suspicious high-frequency requests mixed with normal humans.

## Run Tests

```bash
npm test
```

Direct command:

```bash
node --test tests/virtualWaitingRoom.test.js
```

The tests validate capacity enforcement, FIFO ordering, duplicate-user handling, session timeout behavior, and estimated wait logic.

## API

### `GET /gate?userId=User_01`

Gateway endpoint that redirects:

- Active users to `/site.html?userId=...`
- Queued users to `/wait.html?userId=...`

### `POST /api/request-access`

Body:

```json
{ "userId": "User_01" }
```

Returns the admission decision as JSON.

### `GET /api/status?userId=User_01`

Returns whether the user is active, queued, expired, or unknown.

### `GET /api/state`

Returns live dashboard state: active users, queue, config, metrics, and recent events.

### `GET /api/health`

Returns service health, uptime, timestamp, and capacity status.

### `GET /api/metrics`

Returns Prometheus-style text metrics for active users, queued users, total requests, prevented overloads, and risk score.

### `POST /api/admin/replay`

Body:

```json
{ "dataset": "realistic", "reset": true }
```

Available dataset IDs: `sample`, `realistic`, `flash`, `bot`.

### `GET /api/export/events.csv`

Downloads recent audit events as CSV.

### `POST /api/leave`

Body:

```json
{ "userId": "User_01" }
```

Removes an active or queued user.

## Architecture

The project separates responsibilities:

- [src/virtualWaitingRoom.js](src/virtualWaitingRoom.js): deterministic queue engine.
- [src/config.js](src/config.js): config normalization and file loading.
- [src/server.js](src/server.js): HTTP gateway, API routes, static frontend, scheduler.
- [src/simulator.js](src/simulator.js): dataset reader and event replay.
- [public/](public): dashboard, waiting room, and live-site UI.
- [tests/](tests): Node test suite.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): design and production upgrade path.
- [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md): presentation script for reviewers.

The important fairness rule is that new arrivals do not bypass the queue. If anyone is already waiting, later users are queued even when a seat opens before the next admission tick.
