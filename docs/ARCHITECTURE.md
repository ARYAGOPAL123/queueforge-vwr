# QueueForge VWR Architecture

QueueForge VWR is built as a small production-style traffic control layer.

## Request Flow

1. A user enters through `/gate` or `POST /api/request-access`.
2. The gateway checks the active session map and FIFO queue.
3. If capacity is available and nobody is waiting, the user is admitted.
4. If the site is full, or fairness requires preserving the queue, the user is placed in FIFO order.
5. A scheduler runs every 30 seconds and admits the next queued user when capacity exists.
6. Active sessions expire after 5 minutes.

## Design Choices

- **In-memory state** keeps the challenge simple and dependency-free.
- **Pure queue engine** in `src/virtualWaitingRoom.js` makes behavior deterministic and testable.
- **HTTP layer** in `src/server.js` only handles routing, JSON, static assets, and admin/demo endpoints.
- **Dataset replay** uses the same gateway logic as live requests, so simulations and UI demos stay honest.
- **FIFO fairness** is preserved: later arrivals do not jump ahead of queued users.

## Production Upgrade Path

For a real deployment, the same architecture can evolve naturally:

- Store active sessions and queue in Redis.
- Run admission ticks through a single leader or distributed lock.
- Add signed queue tokens to prevent tampering.
- Push wait-page updates through Server-Sent Events or WebSockets.
- Export metrics to Prometheus and traces to OpenTelemetry.
- Put the gateway behind a CDN or reverse proxy.

## Important Endpoints

- `GET /gate`
- `POST /api/request-access`
- `GET /api/status`
- `GET /api/state`
- `POST /api/admin/replay`
- `POST /api/admin/reset`
- `GET /api/export/events.csv`
- `GET /api/health`
- `GET /api/metrics`
