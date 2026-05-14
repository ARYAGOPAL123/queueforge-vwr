# Recruiter Demo Script

Use this when presenting the project.

## 1. Start

```powershell
cd "c:\Users\aryago.WOLDEV\Desktop\QueueForge VWR"
node src/server.js
```

Open:

```text
http://localhost:3000
```

## 2. Official Challenge Proof

Click `Sample surge`.

Point out:

- First 10 users are admitted.
- `User_11` is queued at position `#1`.
- `User_12` is queued at position `#2`.
- `User_25` is queued at position `#15`.
- Queue is FIFO.

## 3. Advanced Stress Proof

Click `Realistic surge`.

Point out:

- 75-user campaign spike.
- Dashboard shows prevented overloads, peak queue, pressure, max wait, active capacity, and audit events.

## 4. Extra Scenarios

Run terminal simulations:

```powershell
node src/simulator.js data/traffic_flash_sale.csv data/capacity.json
node src/simulator.js data/traffic_bot_attack.csv data/capacity.json
```

## 5. Operational Proof

Open:

```text
http://localhost:3000/api/health
http://localhost:3000/api/metrics
```

Then click `Export CSV` from the dashboard.
