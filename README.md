# 1010! Block Puzzle

A complete, polished, browser-playable **1010!-style block puzzle** with a global leaderboard backed by **Azure Table Storage**.

- **Frontend:** Vanilla HTML5, CSS3 and modern JavaScript (no framework, no build step)
- **Backend:** Node.js **Azure Functions v4 programming model** (`/api`) — deploys as managed Functions on **Azure Static Web Apps**
- **Database:** **Azure Table Storage** via `@azure/data-tables` (`TableClient`)
- **Fallback:** offline play with `localStorage` personal best, cached leaderboard, and a queued score that is submitted automatically when the API comes back

**Live GitHub Pages deployment:** https://rifaterdemsahin.github.io/block-puzzle/

> GitHub Pages is static hosting, so there it runs in **Local mode** (personal best + cached leaderboard + queued scores are stored in `localStorage`). The global leaderboard works when the game is hosted on Azure Static Web Apps with the Functions API (or when `window.BLOCK_PUZZLE_API_BASE` is pointed at a deployed API — see [Connecting GitHub Pages to a remote API](#connecting-github-pages-to-a-remote-api)).

---

## Files

```
block-puzzle/
├── index.html                       # Game shell: header, board, tray, modals (leaderboard + game over)
├── styles.css                       # Theme tokens (light/dark), responsive layout, animations
├── game.js                          # Game engine: pieces, drag & drop, line clears, scoring, game over, sound
├── api-client.js                    # Fetch wrapper for /api/highscores with timeouts + offline fallback
├── staticwebapp.config.json         # Azure Static Web Apps routing + Node 20 Functions runtime
├── .nojekyll                        # Serve static files as-is on GitHub Pages
├── .gitignore                       # Ignores node_modules, api/local.settings.json, Azurite data
├── README.md                        # This file
├── .github/
│   └── workflows/
│       └── azure-static-web-apps.yml # Manual (workflow_dispatch) deploy to Azure Static Web Apps
└── api/                             # Azure Functions backend (v4 programming model)
    ├── package.json                 # @azure/functions + @azure/data-tables, "main": "src/functions/*.js"
    ├── host.json                    # Functions host config (extension bundle 4.x)
    ├── local.settings.json.example  # Required env vars for local development (Azurite connection string)
    ├── src/
    │   ├── functions/
    │   │   ├── getHighscores.js     # GET  /api/highscores  -> top 10 [{ name, score, createdAt }]
    │   │   └── saveHighscore.js     # POST /api/highscores  -> validate, save, return top 10
    │   └── lib/
    │       ├── table.js             # TableClient setup, table creation, RowKey ordering, queries
    │       └── validation.js        # Name sanitization + score validation rules
    └── test/
        └── validation.test.js       # node:test unit tests for validation + RowKey ordering
```

---

## Gameplay

- **Board:** 10 × 10 grid.
- **Pieces:** 3 random pieces are always shown in the tray below the board. Shapes include the 1×1, bars 1×2–1×5 (horizontal and vertical), 2×2 and 3×3 squares, and 2×2 / 3×3 L-shapes in all four orientations (19 shapes total, each shape family has its own vibrant colour).
- **Refill:** a new tray of 3 pieces is dealt only after all 3 current pieces have been placed.
- **Controls:**
  - Drag & drop with **pointer events** — works with mouse, touch and pen.
  - A translucent **ghost preview** snaps to the target cells while dragging over a valid position.
  - On touch devices the dragged piece is **lifted above the finger** so the block is not hidden.
  - Invalid drops glide smoothly back to the tray.
- **Line clearing:** any full row or column is cleared simultaneously; overlapping rows and columns in one move are cleared together with a pop/shrink animation.
- **Game over:** after every placement/clear/refill the game checks whether any remaining tray piece fits anywhere on the board. If none fit, the Game Over dialog shows the final score, personal best and a form to submit to the global leaderboard.
- **Sound:** synthesized Web Audio effects for place / line clear / game over, with a mute button (persisted).
- **Theme:** dark / light toggle (persisted), follows the system preference on first visit.

### Scoring

| Event | Points |
| --- | --- |
| Placing a piece | +1 per block cell (1–9 points) |
| Clear 1 line | +10 |
| Clear 2 lines in one move | +30 (10 + 20) |
| Clear 3 lines in one move | +60 (10 + 20 + 30) |
| Clear 4 lines in one move | +100 (10 + 20 + 30 + 40) |

In general a multi-line clear of `n` lines awards `10 × (1 + 2 + … + n)` — the combo multiplier grows with each extra line cleared in the same move.

---

## Run locally

### Prerequisites

- [Node.js 18+](https://nodejs.org/) (Node 20 recommended to match Azure)
- Azure Functions Core Tools v4 — `npm install -g azure-functions-core-tools@4`
- Azurite (local Table Storage emulator) — `npm install -g azurite`
- Azure Static Web Apps CLI — `npm install -g @azure/static-web-apps-cli`

All three tools can also be run with `npx` if you do not want a global install.

### Step 1 — Install API dependencies and local settings

```bash
cd api
npm install
cp local.settings.json.example local.settings.json
```

`api/local.settings.json` (git-ignored) should contain:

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

### Step 2 — Start Azurite (terminal 1)

```bash
mkdir -p .azurite
npx azurite --silent --location .azurite --debug .azurite/debug.log
```

Azurite listens on the default emulator ports (Table: `127.0.0.1:10002`). `UseDevelopmentStorage=true` connects to it automatically.

### Step 3 — Start the game + Functions API with Static Web Apps CLI (terminal 2)

From the repository root:

```bash
npx swa start . --api-location api
```

Open **http://localhost:4280** — the SWA CLI serves the static frontend and proxies `/api/*` to your local Functions host with no CORS configuration needed.

<details>
<summary>Alternative: run the API directly with Azure Functions Core Tools</summary>

```bash
cd api
func start            # http://localhost:7071/api/highscores
```

Then serve the frontend from another terminal (e.g. `npx serve .`) — note that a plain static server does not proxy `/api/*`, so use `swa start` if you want the leaderboard to work locally.

</details>

### Step 4 — Verify

```bash
curl http://localhost:4280/api/highscores
# [] (first run)

curl -X POST http://localhost:4280/api/highscores \
  -H 'Content-Type: application/json' \
  -d '{"name":"Ada","score":120}'
# [{"name":"Ada","score":120,"createdAt":"..."}]
```

Run the backend unit tests:

```bash
cd api && npm test
```

---

## Backend API (`/api`)

Both endpoints are HTTP-triggered Azure Functions using the v4 programming model and `@azure/data-tables`.

### `GET /api/highscores`

- Queries the `highscores` table with `PartitionKey = "leaderboard"`.
- Returns the **top 10** scores sorted descending as JSON:

```json
[
  { "name": "Ada", "score": 120, "createdAt": "2026-12-26T12:00:00.000Z" }
]
```

### `POST /api/highscores`

- Accepts `{ "name": "Ada", "score": 120 }`.
- Validation (HTTP 400 with `{ "error": "..." }` on failure):
  - name: string, control characters stripped, whitespace collapsed, trimmed, non-empty, **max 20 characters**
  - score: **integer**, `1 <= score <= 1,000,000`
  - body must be valid JSON object
- Saves the entity to Azure Table Storage using `AZURE_STORAGE_CONNECTION_STRING` from environment variables (table is created on first use if missing).
- Returns the updated **top 10** leaderboard (HTTP 200, same shape as `GET`).

### Table schema

| Property | Value |
| --- | --- |
| Table | `highscores` (override with `HIGHSCORES_TABLE_NAME`) |
| `PartitionKey` | `"leaderboard"` |
| `RowKey` | inverted zero-padded score + timestamp + random suffix, e.g. `0999880-0001798287600000-a1b2c3d4` |
| `name` | sanitized player name |
| `score` | integer score |
| `createdAt` | ISO-8601 timestamp |

**Why the inverted RowKey?** Azure Table Storage returns entities ordered by `PartitionKey`, then `RowKey` ascending, and has no `ORDER BY`. Inverting the score means ascending RowKey order *is* descending score order, so the top 10 leaderboard is simply the first page of the partition — no full-table scan and no sorting in code. Ties are ordered by submission time (oldest first). Every submission still creates its own entity (random suffix keeps RowKeys unique).

### Error behaviour

| Situation | Response |
| --- | --- |
| Missing `AZURE_STORAGE_CONNECTION_STRING` | `503 { "error": "Leaderboard storage is not configured." }` |
| Storage failure | `500 { "error": "Failed to ..." }` |
| Invalid input / JSON | `400 { "error": "..." }` |

The frontend treats `5xx` / network errors as “offline” (see below) and surfaces `4xx` messages to the player.

---

## Offline / `localStorage` fallback

The game is fully playable without the API. `api-client.js` wraps every request with a 6-second timeout and normalizes errors; `game.js` handles the rest.

| `localStorage` key | Purpose |
| --- | --- |
| `blockpuzzle.best` | Personal best score (updated live while playing) |
| `blockpuzzle.theme` | `light` or `dark` |
| `blockpuzzle.muted` | `1` when sound is muted |
| `blockpuzzle.playerName` | Last name used for a submission |
| `blockpuzzle.leaderboardCache` | Last successfully fetched / submitted top 10 leaderboard |
| `blockpuzzle.pendingScores` | Queue of scores that failed to submit due to network / 5xx errors |

- **Personal best:** always saved locally, even offline.
- **Global high score (header):** comes from the API top entry; when offline the cached leaderboard is shown and labelled as cached.
- **Leaderboard panel:** shows the live top 10 when available, otherwise the last cached leaderboard with an “Offline — showing the last saved leaderboard” note.
- **Score submission:** if the POST fails with a network error or `5xx`, the score is queued in `pendingScores` and the modal explains it will be submitted automatically. On next page load and whenever the browser fires the `online` event, the queue is flushed and the leaderboard refreshes. `4xx` errors are shown to the player and not queued.
- **Static GitHub Pages host:** requests are skipped entirely (no console 404 noise) and the game runs in local mode.

---

## Deploy to Azure Static Web Apps

You need an Azure subscription, the [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli) (`az`) and a GitHub repository containing this project.

### Step 1 — Create the Storage Account and get the connection string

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

Copy the connection string — you will add it to the Static Web App settings in Step 3.

Optional: pre-create the table with `az storage table create --name highscores --connection-string "<connection-string>"` (otherwise the API creates it automatically on first request).

### Step 2 — Create the Static Web App linked to GitHub

**Option A — Azure Portal (step by step):**

1. Portal → **Create a resource** → search **Static Web App** → **Create**.
2. **Basics:** choose subscription, resource group (`block-puzzle-rg`), name (`block-puzzle`), plan type **Free**.
3. **Deployment details:**
   - Source: **GitHub**
   - Organization / Repository: `rifaterdemsahin/block-puzzle`
   - Branch: `main`
   - Build presets: **Custom**
   - **App location:** `/`
   - **Api location:** `api`
   - **Output location:** *(leave empty)*
4. **Create.** Azure commits a GitHub Actions workflow (`.github/workflows/azure-static-web-apps-*.yml`) and starts the first deployment.
5. When the deployment finishes, open the Static Web App **Overview** page and copy its URL (e.g. `https://happy-rock-0abc123.azurestaticapps.net`).

**Option B — Azure CLI:**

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
```

Then check the deployment token and add it to GitHub as the `AZURE_STATIC_WEB_APPS_API_TOKEN` secret if you use the included manual workflow:

```bash
az staticwebapp secrets list --name block-puzzle --query properties.apiKey -o tsv
# GitHub repo → Settings → Secrets and variables → Actions → New repository secret
# Name: AZURE_STATIC_WEB_APPS_API_TOKEN   Value: <token>
```

The included `.github/workflows/azure-static-web-apps.yml` is manual (`workflow_dispatch` only) so it never fails on pushes before the token is configured. Run it from **Actions → Azure Static Web Apps CI/CD → Run workflow**. If you deploy via the Portal (Option A), Azure generates its own workflow that deploys on every push to `main`.

### Step 3 — Link the Storage Account (app settings)

The Functions API reads `AZURE_STORAGE_CONNECTION_STRING` from the Static Web App's environment variables.

**Portal:** Static Web App → **Settings → Environment variables → Add**

| Name | Value |
| --- | --- |
| `AZURE_STORAGE_CONNECTION_STRING` | *(connection string from Step 1)* |

Save, then re-deploy (or run the workflow) so `staticwebapp.config.json` (`platform.apiRuntime: "node:20"`) and the Functions app are picked up.

**CLI:**

```bash
az staticwebapp appsettings set \
  --name block-puzzle \
  --setting-names AZURE_STORAGE_CONNECTION_STRING="<connection-string>"
```

### Step 4 — Verify the deployment

```bash
curl https://<your-swa-name>.azurestaticapps.net/api/highscores
curl -X POST https://<your-swa-name>.azurestaticapps.net/api/highscores \
  -H 'Content-Type: application/json' \
  -d '{"name":"Ada","score":120}'
```

Open the Static Web App URL in a browser: play, trigger Game Over, submit a score, and open the leaderboard from the header — the Global stat should show the top score from Table Storage.

> **Routing:** `staticwebapp.config.json` sets `navigationFallback.rewrite` to `/index.html` while excluding `/api/*` and static assets, so the Functions API is never rewritten to HTML. Same-origin `/api/*` calls mean there is **no CORS configuration** to manage.

---

## Deploy to GitHub Pages

The repository is already configured to deploy on every push to `main`:

1. Push to `main`:
   ```bash
   git add . && git commit -m "Build 1010! block puzzle" && git push origin main
   ```
2. In GitHub → **Settings → Pages**, set **Source: Deploy from a branch**, **Branch: `main`**, folder **`/ (root)`**, and save. (Already enabled for this repo.)
3. The game is published at https://rifaterdemsahin.github.io/block-puzzle/ — the `.nojekyll` file ensures files are served untouched.
4. The `/api` folder is included in the repo and ignored by the static game; on GitHub Pages the game automatically uses **Local mode** (personal best, cached leaderboard, queued scores in `localStorage`).

### Connecting GitHub Pages to a remote API

Deploy the API with Azure Static Web Apps (above), then set the API base URL **before** loading `api-client.js` in `index.html`:

```html
<script>window.BLOCK_PUZZLE_API_BASE = 'https://<your-swa-name>.azurestaticapps.net';</script>
<script src="api-client.js"></script>
```

The remote Functions app also needs CORS for the GitHub Pages origin (SWA `globalHeaders` / portal **API → CORS**), or a reverse proxy. Without it, the game simply stays in Local mode.

---

## Accessibility & browser support

- Semantic buttons with `aria-label`s, live regions for the toast and submission status, dialog roles with Escape-to-close for the leaderboard.
- `touch-action: none` on the board and tray and a viewport-locked layout prevent scrolling while dragging.
- Respects `prefers-reduced-motion` and `prefers-color-scheme`.
- Works in current Chrome, Edge, Firefox and Safari (Pointer Events, CSS `color-mix`, `aspect-ratio`, `100svh`/`100dvh`).

## License

MIT
