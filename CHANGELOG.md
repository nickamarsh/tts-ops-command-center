# Changelog

## Unreleased

- Added a local task and initiative tracker (`npm run tracker`, `tracker/`): a Node server with its own SQLite database, a live browser dashboard with Today, All and Archived views, tiles, filters, grouping, inline editing and CSV export, and a token-protected REST API with bulk ingest.
- Added a brands table with editable Active, Paused and Churned status. Paused brands stay visible but leave the tiles by default. Churned brands move to an Archived view. Unknown or churned brands sent through the API route to Internal/Admin with a needs-brand flag.
- Repeated `source_link` values update notes only and never overwrite status, priority, due date or waiting-on. Added server-sent events with a polling fallback, pending-age counters, initiative progress, and a daily snapshot table.

## 0.1.0

- Added a local Next.js workspace with SQLite, a portfolio, six workspaces, editable operations records, and global search.
- Added tasks with table, board and calendar views, recurrence and initiative links, a document index, an alert inbox, and specialist prompts.
- Added transactional source imports, a CLI, sync history, retries, and immutable source observations that preserve local edits.
- Audited available connector access and ran a dated, read-only Ritual retrieval in Cruva. Added the integration and rollout notes.
