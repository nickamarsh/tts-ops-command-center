# TTS Ops Command Center

A private, local-first operating workspace for Ritual, Every Man Jack, 1st Phorm, Alpha Lion, Hint Water, and CTC / TBAR.

## Run on a Mac

Install Node.js 24 or newer, clone the private repository, and run the following from the checkout.

```sh
npm ci
npm run dev
```

Open [the local Command Center](http://127.0.0.1:3000). For a production build on the same machine, use `npm run build` and `npm start`. Both start commands default to loopback. Use `npm test` and `npm run check` to verify changes.

The first run creates `data/command-center.sqlite` and initializes six workspace names. Operational records are entered or imported on each machine. The local data directory and environment files are ignored by Git. Start from [.env.example](.env.example) for optional configuration. The CLI reads variables from its environment.

## Use the workspace

- Filter the portfolio by workspace and reporting date. Open brand workspaces from the sidebar or the portfolio list.
- Create and edit tasks, link initiatives, assign owners, and use table, board, and due-date calendar views. Completing a recurring task creates its next occurrence.
- Use the inbox to resolve, dismiss, snooze, or convert an alert to a task. The dashboard ranks open work by priority and due date. Specialist prompts and playbook links are under Resources.
- Open Operations for dated KPI snapshots, goals, advertising, affiliate operations, creator programs, financials, product economics, research, meetings, communications, products, and team records.
- Add original source links to documents and operational records. Use global search to find records across workspaces.

## Import and refresh

On Integrations, choose the source and paste or upload a JSON array. The same format works with `npm run import -- "Source name" /path/to/records.json` for an authorized export or local scheduled process. Refresh rereads the local database. Provider-side collection runs separately.

Each imported record needs a stable `externalId`, `kind`, `brand`, `title`, `sourceUrl`, and an ISO `asOf` timestamp with a timezone. Performance additionally needs a daily `reportDate` in `YYYY-MM-DD` format. Optional fields and supported type keys are in [lib/model.ts](lib/model.ts). Leave unknown numeric fields absent. Here is an example shape with no metric values.

```json
[
  {
    "externalId": "ritual:2026-12-16:shop",
    "kind": "performance",
    "brand": "ritual",
    "title": "Ritual daily shop report",
    "reportDate": "2026-12-16",
    "sourceUrl": "https://example.com/original-report",
    "asOf": "2026-12-17T16:00:00Z",
    "extra": {"currency": "USD", "basis": "Shop reporting day"}
  }
]
```

Import all subsequent versions with the same source name and stable ID. An older observation cannot overwrite a newer one. Manual edits to source records remain in place. Failed batches roll back as a unit and can be retried from Sync history. For a malformed input, correct the file and submit it again. The import limit is 2 MB and 2,000 records per batch.

## Backup and restore

Quit the server and any import process before backing up or restoring the database. Keep a private copy of the entire data directory, including SQLite WAL and SHM files if still present, or take a live snapshot with SQLite’s backup command. Restore to a new path and point `TTS_OPS_DB` at it to verify the copy before replacing the working database. SQLite paths are relative to the checkout unless an absolute path is supplied. Opening a database applies any pending schema migrations.

See [Architecture](ARCHITECTURE.md), [Integration audit](INTEGRATIONS.md), [Data model](DATA_MODEL.md), [Automation plan](AUTOMATIONS.md), and [Implementation plan](IMPLEMENTATION_PLAN.md).

## Read-only provider sync

The Integrations page offers **Test connection** and **Sync now** for Cruva and
the Operations Hub. Configure the credentials in the server environment using
[.env.example](.env.example), then restart the server. Keep the secrets and
credential file outside Git.

- **Cruva.** Create an API key scoped to the Ritual shop and the read-only
  `POST /shop/stats` route. Set the key and Ritual's Cruva shop ID. Each sync
  reads the previous seven completed Eastern calendar days using Cruva's
  native reporting-day buckets. In Performance, total ad spend and all videos
  posted are retained separately from GMV Max spend and affiliate videos.
- **Operations Hub.** Enable the Google Sheets API for a dedicated service
  account and give its email Viewer access to the Operations Hub workbook. Point
  the app at the private service-account JSON file. The app requests a
  Sheets read-only token and reads only the **Brand Rules** tab. The tab's
  review date and target basis are retained without assigning a target month.

The CLI uses the same sync flow. Pass the same environment and SQLite path the
app uses when running it from a local scheduler.

```sh
npm run sync -- Cruva
npm run sync -- "Operations Hub"
```

Provider sync uses the same local source history and override rules as manual
imports. Returning unchanged values leaves the existing records and their
timestamps intact. Run attempts appear in **Sync history**. After fixing a
provider error, use **Sync now** to fetch a fresh response.
