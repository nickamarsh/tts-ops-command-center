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

## Task tracker

A separate, lightweight daily task and initiative dashboard with a REST API for scheduled scripts lives in [tracker/](tracker/README.md). Start it with `npm run tracker` and open [http://127.0.0.1:4300](http://127.0.0.1:4300). It keeps its own database (`data/tracker.sqlite`) and does not touch the workspace data below.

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

Quit the server and any import process before backing up or restoring the database. Keep a private copy of the entire data directory, including SQLite WAL and SHM files if still present, or take a live snapshot with SQLite’s backup command. Restore to a new path and point `TTS_OPS_DB` at it to verify the copy before replacing the working database. SQLite paths are relative to the checkout unless an absolute path is supplied. Schema setup currently creates version 1 on open.

See [Architecture](ARCHITECTURE.md), [Integration audit](INTEGRATIONS.md), [Data model](DATA_MODEL.md), [Automation plan](AUTOMATIONS.md), and [Implementation plan](IMPLEMENTATION_PLAN.md).
