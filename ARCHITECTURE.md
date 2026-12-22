# Architecture

The first release uses Next.js App Router, TypeScript, plain CSS, and Node 24 SQLite. Next provides the local web server and same-origin API. CSS variables provide a responsive interface and theme switching with no Tailwind build dependency. Node's built-in SQLite keeps installation self-contained and leaves the database portable across machines. SQLite is appropriate for a single operator and serialized transactions.

## Runtime boundaries

| Layer | Responsibility |
| --- | --- |
| `app/page.tsx` and `app/workspace.tsx` | Server reads and a responsive workspace for filtering, editing, searching, and reporting |
| `app/api/store/route.ts` | JSON operations, bounded request sizes, origin checks on mutations |
| `lib/db.ts` | SQLite transactions, validation, batch intake, deduplication, task recurrence, local overrides, history |
| `lib/model.ts` | Record types, workspace keys, form fields, Eastern reporting-date helpers |
| `scripts/import.ts` | Local job or manual intake of authorized source-linked exports |

The task tracker in `tracker/` is a separate runtime: a dependency-free Node HTTP server (`tracker/server.ts`), its own SQLite file through `tracker/db.ts`, and a static dashboard in `tracker/public`. It shares only the Eastern-date helpers in `lib/model.ts`. Writes need a local bearer token, and the server answers only to loopback host names. See [tracker/README.md](tracker/README.md).

Connector calls live outside the app runtime. A Codex operator can validate permission and metric definitions, then supply structured records. A future provider adapter can return the same input contract. The SQLite transaction layer is the migration boundary for PostgreSQL.

## Security and permissions

The server binds to loopback by default. The local OS account and device protect access. The application has no team sign-in, tenant ACLs, or production sharing endpoint. An authenticated private reverse proxy requires separate access control and explicit arrangement. Origin checks are additional protection for writes. Keep the data directory private and store credentials through separately approved provider flows.

The app writes local working records, source history, and an audit trail. Sending external messages, funding changes, outreach management, discounts, product changes, sample decisions, contracts, and financial or creator payouts require a separate expressly authorized provider action. Task approval text records an approval requirement. It grants no provider permissions. AI suggestions and workspace edits do not trigger those actions.

As collaboration requirements become concrete, migrate the store to PostgreSQL, implement account authentication and row-level workspace authorization, move ingestion to an isolated worker, and expose audited authorization gates for any approved external actions.
