# Task Tracker

A local, live dashboard for the strategist's daily plate: tasks and initiatives across client brands plus Internal/Admin. It is a small Node server with SQLite, a plain HTML/JS dashboard (no build step), and a REST API that scheduled scripts can push into. No cloud services. It runs beside the Command Center and keeps its own database.

## Run it

Needs Node 24 or newer (the repo's `engines` setting).

```sh
npm ci
npm run tracker
```

Open <http://127.0.0.1:4300>.

On the first run the server:

- creates `data/tracker.sqlite` (git-ignored) with the brands table and the demo tasks listed under [Seed data](#seed-data),
- generates an API token and writes it to `.env` as `TRACKER_API_TOKEN` (file mode 600, git-ignored).

Stop it with Ctrl+C. To start over, stop the server and delete `data/tracker.sqlite*`; the next start seeds again.

| Variable (in `.env` or the shell) | Default | Meaning |
| --- | --- | --- |
| `TRACKER_API_TOKEN` | generated on first run | Bearer token required for every write. At least 16 characters. |
| `TRACKER_PORT` | `4300` | Port. |
| `TRACKER_HOST` | `127.0.0.1` | Bind address. Keep it on loopback. |
| `TRACKER_DB` | `data/tracker.sqlite` | Database path, relative to the repo root unless absolute. |
| `TRACKER_ALLOWED_HOSTS` | none | Extra `Host` header values to accept, comma separated, e.g. behind a private proxy. |
| `TRACKER_ENV_FILE` | `.env` in the repo root | Alternative env file. |

## The dashboard

- **Tiles**: To-Do, Pending, Completed today, Overdue, High priority open. They count **tasks** only (initiatives show progress instead) and **active brands** only. Tick *Include paused brands in tiles* to add Dole-style paused brands. Churned brands never count. Click a tile to filter the list by it.
- **Views**: *Today* (open items due today or overdue, plus anything High priority), *All*, and *Archived* (tasks of churned brands, visible once *Show archived brands* is on).
- **Group by** brand (default), status, or due date. Group headers collapse.
- **Filters**: brand, status, priority, source, and a search box that also matches notes, waiting-on, source and links. Completed items live in a collapsed **Done** section and stay searchable (a search opens it).
- **Quick-add**: type a title, pick a brand, press Enter. The brand you used last is remembered. Choose *Initiative* in the type box to create one.
- **Inline edit**: click a title or a note to edit it (Enter saves a title, Ctrl/⌘+Enter saves notes, Esc cancels). Status, priority and due date are dropdowns that save the moment they change. The `⋯` button opens details: brand, initiative, waiting-on, timestamps, source link, delete.
- **Pending** rows show a *Waiting on* box and an age counter in days since the task went Pending.
- **Initiatives** show complete/total progress and nest their linked tasks. Use `+ task` on an initiative row to add a linked task, or pick the initiative in a task's details.
- **Live refresh**: the page listens to a server-sent-events stream, so tasks pushed through the API appear without a reload. A 30 second poll is the fallback if the stream drops. Writes made by another process directly into the SQLite file are picked up within a couple of seconds.
- **Shortcuts**: `n` new task, `/` search, `?` help, `Esc` leaves a field.
- **Export CSV** downloads the current view (same filters) from `/api/tasks.csv`.
- Light and dark mode (follows the OS until you toggle it).

Dates are calendar dates in **America/New_York**. "Today", Overdue and Completed today all use that day. Timestamps are stored in UTC and shown in ET.

## Brands

Brands live in the `brands` table, not in code. Open **Settings** to change a brand's status:

| Status | Dropdowns | Tasks | Tiles |
| --- | --- | --- | --- |
| Active | normal | shown | counted |
| Paused | shown, greyed, labelled "Paused" | shown, with a Paused tag | left out unless *Include paused* is on |
| Churned | hidden | hidden from All and Today; kept in the **Archived** view | never counted |

*Show archived brands* adds the Archived tab and lists churned brands in the brand filter. Settings always lists every brand so a churned brand can be reactivated. Internal/Admin is the fallback brand and must stay Active.

The same change is available over the API: `PATCH /api/brands/dole` with `{"status": "active"}`.

A brand matches an incoming `brand` value by id (`every-man-jack`), name, or alias, ignoring case and punctuation. Aliases are stored per brand (`Hint Water` and `EMJ` are built in; edit them with `PATCH /api/brands/:id` and `{"aliases": "..."}`). Hint carries its client contacts and Slack channels in the same table.

## Ingest format

Push tasks from a script or a scheduled task as JSON:

```json
{ "title": "", "brand": "", "source": "slack:#ctc_hint", "source_link": "", "priority": "", "due": "", "notes": "who asked and what they need", "type": "task" }
```

| Field | Required | Details |
| --- | --- | --- |
| `title` | yes | Up to 300 characters. Whitespace is collapsed. |
| `brand` | no | A brand name, id or alias. **Missing, unknown or churned brands are still accepted**: the task lands in Internal/Admin with a *needs brand* flag and the value you sent is kept in `brand_hint`. Pick a brand on the row to clear the flag. Paused brands are accepted normally. |
| `source` | no | `slack:#channel`, `dm` (or `slack:dm`, `dm:name`), `manual`, or `other`. Default `manual`, or `other` when a link is given. |
| `source_link` | no | The Slack permalink. **This is the dedupe key** (see below). Must be an `http(s)` URL. |
| `priority` | no | `High`, `Med` or `Low` (`Medium` is accepted). Default `Med`. |
| `due` | no | `YYYY-MM-DD` as a New York calendar date. An ISO timestamp with a timezone is converted to its ET date. Empty means no due date. |
| `notes` | no | Who asked and what they need. |
| `type` | no | `task` (default) or `initiative`. |
| `status`, `waiting_on`, `initiative_id` | no | Also accepted on create. `status` is `To-Do`, `Pending` or `Complete`. |

### Dedupe on `source_link`

If a task with the same `source_link` already exists (the link is normalised: host lower-cased, `#fragment` dropped, query string kept), nothing is created and **only the notes can change**. Status, priority, due date, waiting-on, title, brand and initiative are never overwritten, whatever the request says.

- Notes you never edited by hand are replaced with the new text.
- If you edited the notes yourself, the new text is **appended** as `— Update YYYY-MM-DD: …` so your edits survive.
- Sending the same notes again changes nothing.
- A task you deleted stays deleted: its `source_link` is remembered and the re-send is ignored (`ignored_deleted`). `DELETE /api/tasks/:id?purge=1` removes it completely, including that memory.

### Examples

The token is in `.env`. Load it into a shell variable:

```sh
TRACKER_API_TOKEN=$(grep '^TRACKER_API_TOKEN=' .env | cut -d= -f2)
```

One task:

```sh
curl -s -X POST http://127.0.0.1:4300/api/tasks \
  -H "Authorization: Bearer $TRACKER_API_TOKEN" -H 'Content-Type: application/json' \
  -d '{"title":"Send Jamie the pacing view","brand":"Hint","source":"slack:#ctc_hint","source_link":"https://ctc.slack.com/archives/C0HINT/p1766410000000100","priority":"Med","due":"2026-12-23","notes":"Jamie Gasparella wants the weekly pacing view","type":"task"}'
```

Response `201` for a new task, `200` when the link already existed:

```json
{ "action": "created", "deduped": false, "id": 23, "task": { "id": 23, "title": "Send Jamie the pacing view", "brand": "Hint", "status": "To-Do", "priority": "Med", "due": "2026-12-23", "source_kind": "slack", "needs_brand": false, "...": "..." } }
```

`action` is `created`, `updated_notes`, `unchanged` or `ignored_deleted`.

Many at once, either a bare array or `{"tasks": [...]}`, up to 500 per call:

```sh
curl -s -X POST http://127.0.0.1:4300/api/tasks/bulk \
  -H "Authorization: Bearer $TRACKER_API_TOKEN" -H 'Content-Type: application/json' \
  -d '[{"title":"A","brand":"Ritual"},{"title":"B","brand":"Unknown brand"},{"brand":"Ritual"}]'
```

```json
{ "summary": { "received": 3, "created": 2, "updated_notes": 0, "unchanged": 0, "ignored_deleted": 0, "needs_brand": 1, "errors": 1 },
  "results": [ { "index": 0, "ok": true, "action": "created", "id": 24, "brand": "Ritual", "needs_brand": false },
               { "index": 1, "ok": true, "action": "created", "id": 25, "brand": "Internal/Admin", "needs_brand": true },
               { "index": 2, "ok": false, "error": "title is required." } ] }
```

Items succeed or fail independently. The status is `200` when every item succeeded, `207` when some failed, and `400` when all did.

### Using it from a scheduled Claude task

The tracker listens on loopback, so the task has to run **on the same machine** (a local scheduled task or cron job). A task running in the cloud cannot reach `127.0.0.1`. Paste something like this into the task's instructions:

> For every message that needs my action, build `{ "title", "brand", "source": "slack:#<channel>", "source_link": "<permalink>", "priority": "High|Med|Low", "due": "YYYY-MM-DD or empty", "notes": "who asked and what they need", "type": "task" }`. Use the client's brand name exactly as in Slack; leave `brand` empty if unsure. POST the array to `http://127.0.0.1:4300/api/tasks/bulk` with header `Authorization: Bearer $TRACKER_API_TOKEN` (read it from `.env`). Always include `source_link` so repeats are merged. Do not set status. Report the `summary` from the response.

The tracker only records work. It never sends messages, changes campaigns, approves samples, or moves money.

## REST API

Every endpoint is under `http://127.0.0.1:4300`. Reads are open on loopback. **POST, PATCH and DELETE need `Authorization: Bearer <TRACKER_API_TOKEN>`** and a JSON `Content-Type`. Errors look like `{"error": "..."}` with `400` (validation), `401`, `404`, `409`, `413` or `415`.

| Method and path | Purpose |
| --- | --- |
| `GET /api/tasks` | List tasks. Filters below. Returns `{tasks, meta}`. |
| `POST /api/tasks` | Create one task, or dedupe it by `source_link`. |
| `POST /api/tasks/bulk` | Create many (see above). |
| `GET /api/tasks/:id` | One task. |
| `PATCH /api/tasks/:id` | Change any of `title, brand, status, priority, due, notes, waiting_on, source, source_link, type, initiative_id`. Send `null` or `""` to clear `due`, `waiting_on` or `initiative_id`. |
| `DELETE /api/tasks/:id` | Delete (soft). `?purge=1` removes it for good. Deleting an initiative unlinks its tasks. |
| `GET /api/tasks/:id/history` | Change log for one task. |
| `GET /api/tasks.csv` | CSV export, same filters as the list. |
| `GET /api/brands` | All brands with status, contacts, Slack channels, aliases, open/total task counts. |
| `PATCH /api/brands` or `/api/brands/:id` | Change `status` (`active`, `paused`, `churned`), `name`, `contacts`, `slack_channels`, `aliases`, `notes`. The first form takes the id in the body. |
| `GET /api/summary?include_paused=1` | The tile numbers, plus how many open tasks need a brand. |
| `GET /api/snapshots?days=90` | Daily snapshots, see below. |
| `GET /api/events` | Server-sent events (`hello`, `change`). |
| `GET /api/health` | Liveness check. |

List filters (all optional, combine freely):

| Parameter | Meaning |
| --- | --- |
| `brand` | Brand id, name or alias. An explicit brand also returns a churned brand's tasks. |
| `status` / `priority` | One value or a comma list: `status=To-Do,Pending`. |
| `source` | `slack`, `dm`, `manual`, `other`, or an exact value such as `slack:#ctc_hint`. |
| `q` | Search words (all must match) across title, notes, waiting-on, source, link and brand. |
| `type` | `task` or `initiative`. `initiative_id` lists an initiative's tasks. |
| `view` | `today` (open and due today/overdue, or High), `open`, `archived` (churned brands only), `all`. |
| `due` | `overdue`, `today`, `none`, or a date. |
| `needs_brand` | `1` for tasks that were routed to Internal/Admin. |
| `archived` | `1` to include churned brands in an otherwise default list. |

By default churned brands are excluded. Results are ordered by priority, then due date.

Task fields: `id, type, title, brand, brand_id, brand_status, status, priority, due, overdue, source, source_kind, source_link, notes, waiting_on, initiative_id, initiative_title, progress {done,total} (initiatives), needs_brand, brand_hint, age_days (Pending), pending_since, completed_at, created_at, updated_at`.

### Daily snapshots

The `daily_snapshots` table holds one row per New York day: open To-Do and Pending counts, overdue, High open, tasks created, and **tasks completed that day**, plus a per-brand breakdown in `by_brand` (with each brand's status, so paused or churned brands can be filtered out). The current day's row is refreshed after every change and every 10 minutes, so each day is final once it ends. Totals include every brand. To chart completed per day:

```sh
curl -s 'http://127.0.0.1:4300/api/snapshots?days=30' | jq -r '.snapshots[] | [.date, .completed] | @csv'
```

## Seed data

The first run creates the brands (1st Phorm, Alpha Lion, Every Man Jack, Ritual, Hint, Internal/Admin active; Dole paused; BioTRUST churned) and these tasks:

- **Hint**: reply to Bonnie about the ~$10K extra December budget and testing ad spend (High, due the day the database is created); confirm the December contest accrual, possible 12/28 start (High); answer Bonnie's questions on creator quality, approval criteria and pacing against 300–400 samples a month (Med). They sit under an initiative, *Hint December launch*, which shows 0/3.
- **Ritual**: confirm the retainer draft-approval process and update the creative brief (Fiona); pay out creators as funds land in Cruva (**Pending**, waiting on client deposit).
- **Every Man Jack**: change the Harry Potter ROAS target back to 3; apply the cologne brief changes.
- **1st Phorm**: answer the question on the sampling cap (3,000 products a month).
- **Alpha Lion**: get an extension on the contest payout (**Pending**, waiting on Euka).
- **Internal/Admin**: move TikTok logins to the 1Password vault (**Complete**).

Priorities not stated in the brief are Med. Source links are blank because none were provided. The Hint initiative and its links, and the Slack channel on the two Bonnie tasks, were inferred from the brief; edit or delete them freely. No Dole or BioTRUST tasks are seeded.

## Security notes

- The server binds to loopback and answers only to `127.0.0.1`, `localhost` and `[::1]` on its own port (other `Host` headers get `421`, which blocks DNS rebinding).
- Writes need the bearer token, a JSON content type, and no foreign `Origin`. The dashboard receives the token inside the page it loads from the local server; you never paste it. The token stops websites and stray requests from writing. It does not protect against code already running as you, since that code can read `.env`.
- The page is served with a strict Content-Security-Policy, and all task text is escaped before display. CSV cells that start with `=`, `+`, `-` or `@` are prefixed with `'` so spreadsheets do not run them.
- Keep `.env` and `data/` out of Git (already ignored) and treat the database as confidential client data.

## Backup

Quit the server and copy `data/tracker.sqlite` (and the `-wal` / `-shm` files if present), or take a live copy with `sqlite3 data/tracker.sqlite ".backup backup.sqlite"`.

## Tests

`npm test` runs the tracker tests in `tests/tracker.test.ts` (data layer and HTTP API, including dedupe, brand routing, tiles, snapshots, auth and live events) with the rest of the suite. `npm run check` type-checks the server.
