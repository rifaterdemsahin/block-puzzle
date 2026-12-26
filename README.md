# Block Puzzle Ad Free

A complete, polished, browser-playable block puzzle game — no ads, no frameworks, no build step.

- **Frontend:** Vanilla HTML5, CSS3 and modern JavaScript
- **Backends:**
  - **Fly.io** (`server.js` + `Dockerfile` + `fly.toml`): one Node.js service that serves the game, the leaderboard API, health checks and a **client error reporting system**
  - **Azure Functions v4** (`/api`): same API as managed Functions on **Azure Static Web Apps**, backed by **Azure Table Storage** (`@azure/data-tables`)
- **Database:** Azure Table Storage when `AZURE_STORAGE_CONNECTION_STRING` is configured; on Fly.io without Azure it falls back to a JSON file on the Fly volume (`/data/state.json`), and to memory for local runs
- **Offline fallback:** full play without any API using `localStorage` (personal best, cached leaderboard, queued score submissions)

**Live deployments**

| Host | URL | Mode |
| --- | --- | --- |
| Fly.io (full-stack) | https://block-puzzle-ad-free.fly.dev/ | Game + API + error log (disk store on Fly volume) |
| GitHub Pages (static) | https://rifaterdemsahin.github.io/block-puzzle/ | Local mode (`localStorage` fallback, no API) |
| Azure Static Web Apps | `https://<your-swa-name>.azurestaticapps.net` | Game + Azure Functions + Azure Table Storage |

---

## Files

```
block-puzzle/
├── index.html                        # Game shell: header, board, tray, leaderboard + game-over dialogs
├── styles.css                        # Theme tokens (light/dark), responsive layout, animations
├── game.js                           # Engine: pieces, robust drag & drop, clears, scoring, game over, sound, error hooks
├── api-client.js                     # Fetch wrapper for /api/* with timeouts, offline fallback + error reporting
├── staticwebapp.config.json          # Azure Static Web Apps routing + Node 20 Functions runtime
├── server.js                         # Fly.io / local Node server: static files + highscores + client-errors + health
├── package.json                      # Root package for the Fly.io server (start script, @azure/data-tables)
├── package-lock.json
├── Dockerfile                        # Production image for Fly.io
├── fly.toml                          # Fly.io app config (volume mount, health check, region)
├── .dockerignore
├── test/
│   └── server.test.js                # node:test integration tests for server.js, store fallbacks, error log
├── .nojekyll                         # Serve static files as-is on GitHub Pages
├── .gitignore                        # Ignores node_modules, api/local.settings.json, Azurite data
├── README.md                         # This file
├── .github/
│   └── workflows/
│       └── azure-static-web-apps.yml # Manual (workflow_dispatch) deploy to Azure Static Web Apps
└── api/                              # Azure Functions backend (v4 programming model)
    ├── package.json                  # @azure/functions + @azure/data-tables, "main": "src/functions/*.js"
    ├── host.json                     # Functions host config (extension bundle 4.x)
    ├── local.settings.json.example   # Required env vars for local development (Azurite connection string)
    ├── src/
    │   ├── functions/
    │   │   ├── getHighscores.js      # GET  /api/highscores
    │   │   ├── saveHighscore.js      # POST /api/highscores
    │   │   ├── clientErrors.js       # GET/POST /api/client-errors (backend error log)
    │   │   └── health.js             # GET  /api/health
    │   └── lib/
    │       ├── table.js              # Azure Table Storage: leaderboard + client error tables, RowKey ordering
    │       ├── validation.js         # Name sanitization + score validation
    │       ├── errors.js             # Client error report validation/sanitization
    │       ├── memory-store.js       # Fallback store (in-memory or JSON file) used by server.js on Fly.io
    │       └── store.js              # Picks Azure Table Storage or the fallback store
    └── test/
        └── validation.test.js        # node:test unit tests (validation, RowKeys, error payloads)
```

---

## Gameplay

- **Board:** 10 × 10 grid.
- **Pieces:** 3 random pieces are always shown in the tray below the board: 1×1, bars 1×2–1×5 (horizontal and vertical), 2×2 and 3×3 squares, and 2×2 / 3×3 L-shapes in all four orientations — 19 shapes, each shape family with its own vibrant colour.
- **Refill:** a new tray of 3 pieces is dealt only after all 3 current pieces have been placed.
- **Drag & drop:**
  - Pointer Events with full **mouse / touch / pen** support, plus mouse + touch fallback listeners for browsers without Pointer Events.
  - The whole tray slot is a grab target (not just the block cells), and the pointer is captured during the drag.
  - A translucent **ghost preview** snaps to the target cells; on touch devices the dragged piece floats above the finger.
  - The board is re-measured on every move so drops stay accurate after scrolls, resizes, zoom changes or mobile browser chrome collapsing.
  - Dropping on occupied cells is invalid and glides the piece back to the tray; a placement poking a fraction of a cell over the board edge snaps to the nearest in-bounds valid cells.
  - Native HTML5 drag, text selection and long-press context menus are suppressed on the board and tray.
- **Line clearing:** full rows and columns are cleared simultaneously (multi-line combos supported) with a pop/shrink animation.
- **Game over:** after every placement/clear/refill the game checks whether any remaining tray piece fits anywhere on the board. If none fit, the Game Over dialog shows the final score, personal best and the global score submission form.
- **Sound:** synthesized Web Audio effects for place / line clear / game over, with a mute button (persisted).
- **Theme:** dark / light toggle (persisted), follows system preference on first visit.

### Scoring

| Event | Points |
| --- | --- |
| Placing a piece | +1 per block cell (1–9 points) |
| Clear 1 line | +10 |
| Clear 2 lines in one move | +30 |
| Clear 3 lines in one move | +60 |
| Clear 4 lines in one move | +100 |

In general `n` lines cleared in one move award `10 × (1 + 2 + … + n)`.

---

## Run locally

### Option A — Full stack with the Node server (fastest)

```bash
npm install
npm start                 # http://localhost:3000
```

This serves the game, the leaderboard API, the error log and the health endpoint from one process. Without `AZURE_STORAGE_CONNECTION_STRING` it stores data in memory; set `DATA_FILE=./.data/state.json` to persist to a JSON file.

```bash
DATA_FILE=./.data/state.json PORT=3000 npm start
```

Run the server tests:

```bash
npm test
```

### Option B — Azurite + Azure Functions + Static Web Apps CLI

Prerequisites: Node 18+ (Node 20 recommended), and:

```bash
npm install -g azure-functions-core-tools@4 azurite @azure/static-web-apps-cli
```

1. Install API dependencies and local settings:
   ```bash
   cd api
   npm install
   cp local.settings.json.example local.settings.json
   ```
   `api/local.settings.json` (git-ignored):
   ```json
   {
     "IsEncrypted": false,
     "Values": {
       "AzureWebJobsStorage": "UseDevelopmentStorage=true",
       "FUNCTIONS_WORKER_RUNTIME": "node",
       "AZURE_STORAGE_CONNECTION_STRING": "UseDevelopmentStorage=true"
     }
   }
   ```
2. Start **Azurite** (terminal 1, from the repo root):
   ```bash
   mkdir -p .azurite
   npx azurite --silent --location .azurite --debug .azurite/debug.log
   ```
3. Start the game + Functions API (terminal 2, from the repo root):
   ```bash
   npx swa start . --api-location api
   ```
   Open **http://localhost:4280** — `/api/*` is proxied to the local Functions host, no CORS setup needed.
4. Run the API unit tests: `cd api && npm test`.

Verify with curl:

```bash
curl http://localhost:4280/api/health
curl http://localhost:4280/api/highscores
curl -X POST http://localhost:4280/api/highscores \
  -H 'Content-Type: application/json' -d '{"name":"Ada","score":120}'
```

---

## Backend API

All endpoints are same-origin JSON APIs. They are implemented twice with identical behaviour: in `server.js` (Fly.io) and as Azure Functions in `api/src/functions/`.

### `GET /api/highscores`

Returns the **top 10** scores sorted descending:

```json
[{ "name": "Ada", "score": 120, "createdAt": "2026-12-26T12:00:00.000Z" }]
```

- Azure: queries the `highscores` table with `PartitionKey = "leaderboard"`.
- Fly.io fallback: reads the JSON file on the Fly volume (or memory).

### `POST /api/highscores`

Accepts `{ "name": "Ada", "score": 120 }`.

Validation (HTTP 400 `{ "error": "..." }` on failure):
- `name`: string, control characters stripped, whitespace collapsed, trimmed, non-empty, **max 20 characters**
- `score`: integer, `1 <= score <= 1,000,000`
- body must be a valid JSON object (max 16 KB; larger → 413)

Saves the entity and returns the updated top 10 leaderboard (HTTP 200).

### `POST /api/client-errors`

The endpoint behind the **backend error checking system**. The frontend (`api-client.js` → `ApiClient.reportError`, wired into `game.js`) reports:

- uncaught `window` errors
- unhandled promise rejections
- exceptions thrown inside drag-start / drag-move / drop / placement handling

Request body:

```json
{
  "message": "TypeError: ...",
  "source": "game.js",
  "line": 12,
  "column": 4,
  "stack": "...",
  "context": "drag pointerup",
  "url": "https://block-puzzle-ad-free.fly.dev/",
  "userAgent": "..."
}
```

- Fields are sanitized and capped (message 500, stack 4000, url 500, user agent 400 chars).
- Stored in the Azure Table `clienterrors` (`PartitionKey = "errors"`, RowKey = inverted timestamp → newest first) or in the JSON file / memory store on Fly.io.
- Also written to the server log (`fly logs` shows `client error reported` lines).
- Always returns HTTP 200 `{ "ok": true, "stored": true|false }` so reporting never disrupts gameplay. Returns 400 only for an invalid report.

### `GET /api/client-errors?limit=50`

Returns the most recent client errors (max 100) for inspection:

```json
{ "count": 1, "storage": "disk", "errors": [ { "message": "...", "context": "window.error", "createdAt": "..." } ] }
```

- Set `ERRORS_ADMIN_TOKEN` to require an `x-admin-token` header (otherwise the endpoint is open, convenient for local debugging).

### `GET /api/health`

```json
{ "status": "ok", "service": "block-puzzle-ad-free", "storage": "disk", "time": "2026-12-26T12:50:31.433Z", "uptimeSeconds": 13 }
```

Useful for uptime checks and to confirm which store is active (`azure-table`, `disk`, `memory`).

### Azure Table Storage schema

| Table | PartitionKey | RowKey | Properties |
| --- | --- | --- | --- |
| `highscores` (env `HIGHSCORES_TABLE_NAME`) | `leaderboard` | inverted score + timestamp + random suffix | `name`, `score`, `createdAt` |
| `clienterrors` (env `CLIENT_ERRORS_TABLE_NAME`) | `errors` | inverted timestamp + random suffix | `message`, `source`, `line`, `column`, `stack`, `context`, `url`, `userAgent`, `createdAt` |

**Why inverted RowKeys?** Azure Table Storage returns entities ordered by `PartitionKey`, then `RowKey` ascending, and has no `ORDER BY`. Inverting the score makes ascending RowKey order equal descending score order, so the top 10 is the first page of the partition (no full-table scan). Inverting the timestamp does the same for error reports (newest first). A random suffix keeps RowKeys unique. The table is created automatically on first use.

---

## Offline / `localStorage` fallback

| `localStorage` key | Purpose |
| --- | --- |
| `blockpuzzle.best` | Personal best score (updated live) |
| `blockpuzzle.theme` | `light` or `dark` |
| `blockpuzzle.muted` | `1` when sound is muted |
| `blockpuzzle.playerName` | Last name used for a submission |
| `blockpuzzle.leaderboardCache` | Last fetched / submitted top 10 leaderboard |
| `blockpuzzle.pendingScores` | Scores queued after a network / 5xx failure |

- Personal best is always saved locally.
- If the leaderboard cannot be reached, the header Global stat and the leaderboard dialog fall back to the cached top 10 with an “Offline — showing the last saved leaderboard” note.
- Submission failures caused by network / 5xx errors are queued in `pendingScores`; the queue is flushed automatically on the next page load and on the browser `online` event. 4xx validation errors are shown to the player and not queued.
- On the static GitHub Pages host (`*.github.io` without `BLOCK_PUZZLE_API_BASE`) the client skips API calls entirely and runs in local mode.

---

## Deploy to Fly.io

The app is configured by `fly.toml`, `Dockerfile` and `server.js`. A machine with a 1 GB volume (`block_puzzle_data` mounted at `/data`) keeps the leaderboard and error log across restarts and deploys.

```bash
# 1. Authenticate (once)
fly auth login

# 2. Create the app (already exists: block-puzzle-ad-free)
fly apps create block-puzzle-ad-free --org personal

# 3. Create the data volume in the primary region
fly volumes create block_puzzle_data --region iad --size 1 --yes

# 4. Build remotely and deploy
fly deploy --remote-only

# 5. Verify
curl https://block-puzzle-ad-free.fly.dev/api/health
curl https://block-puzzle-ad-free.fly.dev/api/highscores
```

**Live URL:** https://block-puzzle-ad-free.fly.dev/

Useful operations:

```bash
fly status -a block-puzzle-ad-free
fly logs -a block-puzzle-ad-free
fly ssh console -a block-puzzle-ad-free -C "cat /data/state.json"

# Inspect errors reported by players:
curl https://block-puzzle-ad-free.fly.dev/api/client-errors?limit=20
```

**Optional — use Azure Table Storage on Fly.io instead of the volume file:**

```bash
fly secrets set AZURE_STORAGE_CONNECTION_STRING="<connection-string>" -a block-puzzle-ad-free
fly secrets set ERRORS_ADMIN_TOKEN="<admin-token>" -a block-puzzle-ad-free   # protect GET /api/client-errors
fly deploy --remote-only
```

When the connection string is present the server switches to Azure Table Storage (`storage: "azure-table"` in `/api/health`).

Environment variables supported by `server.js`:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `DATA_FILE` | *(none)* | JSON file for the fallback store (Fly: `/data/state.json`) |
| `AZURE_STORAGE_CONNECTION_STRING` | *(none)* | Use Azure Table Storage instead of the fallback store |
| `HIGHSCORES_TABLE_NAME` | `highscores` | Leaderboard table |
| `CLIENT_ERRORS_TABLE_NAME` | `clienterrors` | Error log table |
| `ERRORS_ADMIN_TOKEN` | *(none)* | If set, `GET /api/client-errors` requires `x-admin-token` |

---

## Deploy to Azure Static Web Apps

Prerequisites: Azure subscription, [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli), GitHub repository.

### 1. Create a Storage Account and copy its connection string

```bash
az group create --name block-puzzle-rg --location westeurope

az storage account create \
  --name blockpuzzle<unique> \
  --resource-group block-puzzle-rg \
  --location westeurope \
  --sku Standard_LRS \
  --kind StorageV2

az storage account show-connection-string \
  --resource-group block-puzzle-rg \
  --name blockpuzzle<unique> \
  --query connectionString -o tsv
```

### 2. Create the Static Web App linked to GitHub

**Portal:**
1. **Create a resource → Static Web App → Create**.
2. Basics: subscription, resource group `block-puzzle-rg`, name `block-puzzle`, plan **Free**.
3. Deployment details: source **GitHub**, repository `rifaterdemsahin/block-puzzle`, branch `main`, build preset **Custom**:
   - **App location:** `/`
   - **Api location:** `api`
   - **Output location:** *(empty)*
4. Create. Azure commits its own GitHub Actions workflow and deploys. If the generated workflow tries to build the root project, switch it to the included `.github/workflows/azure-static-web-apps.yml` (uses `skip_app_build: true` since the frontend needs no build).

**CLI:**

```bash
az staticwebapp create \
  --name block-puzzle \
  --resource-group block-puzzle-rg \
  --source https://github.com/rifaterdemsahin/block-puzzle \
  --location "West Europe" \
  --branch main \
  --app-location "/" \
  --api-location "api" \
  --output-location ""

az staticwebapp secrets list --name block-puzzle --query properties.apiKey -o tsv
# Add it on GitHub as the AZURE_STATIC_WEB_APPS_API_TOKEN secret, then run
# Actions → Azure Static Web Apps CI/CD → Run workflow
```

### 3. Link the Storage Account

Portal: Static Web App → **Settings → Environment variables → Add**

| Name | Value |
| --- | --- |
| `AZURE_STORAGE_CONNECTION_STRING` | connection string from step 1 |

CLI:

```bash
az staticwebapp appsettings set \
  --name block-puzzle \
  --setting-names AZURE_STORAGE_CONNECTION_STRING="<connection-string>"
```

### 4. Verify

```bash
curl https://<your-swa-name>.azurestaticapps.net/api/health
curl https://<your-swa-name>.azurestaticapps.net/api/highscores
curl -X POST https://<your-swa-name>.azurestaticapps.net/api/highscores \
  -H 'Content-Type: application/json' -d '{"name":"Ada","score":120}'
curl https://<your-swa-name>.azurestaticapps.net/api/client-errors
```

Open the site: play, reach Game Over, submit a score, open the leaderboard from the header. `staticwebapp.config.json` rewrites SPA routes to `/index.html` while excluding `/api/*`, so Functions endpoints are never rewritten — and same-origin calls mean no CORS configuration.

---

## Deploy to GitHub Pages

```bash
git add . && git commit -m "Update Block Puzzle Ad Free" && git push origin main
```

- GitHub → **Settings → Pages** → Source **Deploy from a branch**, branch `main`, folder `/ (root)`.
- Published at https://rifaterdemsahin.github.io/block-puzzle/ (`.nojekyll` keeps files untouched).
- The static site runs in **Local mode**: personal best, cached leaderboard and queued scores live in `localStorage`; `server.js`/Docker files are inert there.

### Connecting GitHub Pages to a remote API

Set the API base URL before loading `api-client.js` in `index.html`:

```html
<script>window.BLOCK_PUZZLE_API_BASE = 'https://block-puzzle-ad-free.fly.dev';</script>
<script src="api-client.js"></script>
```

Add CORS on the Fly server or proxy the API for cross-origin use; without it the game stays in Local mode.

---

## Tests & verification

| Layer | Command / tool | Coverage |
| --- | --- | --- |
| Server + stores | `npm test` (root) | static whitelist, health, highscores, validation, 413, client errors, admin token, disk persistence |
| Azure Functions logic | `cd api && npm test` | name/score validation, error payload validation, RowKey ordering |
| Functions host + Azurite | `func start` + curl | GET/POST highscores, client errors, health against Table Storage emulator |
| Browser E2E (Chrome/Playwright) | — | mouse drag, real touch drag via CDP, ghost preview, invalid drop return, combo line clears, game over, leaderboard, offline queue/flush, fallback drag without PointerEvent, error reporting |

## Accessibility & browser support

- Semantic buttons with `aria-label`s, live regions for the toast and submission status, dialog roles with Escape-to-close for the leaderboard.
- `touch-action: none` on the board and tray and a viewport-locked layout prevent scrolling while dragging; reduced-motion and color-scheme preferences are respected.
- Current Chrome, Edge, Firefox and Safari (Pointer Events, with mouse/touch fallbacks for older browsers).

## License

MIT
