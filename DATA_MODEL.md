# Data model and source of truth

| SQLite relation | Key and purpose |
| --- | --- |
| workspace | Stable workspace ID and display name |
| entry | UUID, workspace foreign key, typed kind, optional initiative link, title, people, product, dates, status, source, provenance, typed detail fields |
| source_record | Unique source plus external ID, local entry foreign key, latest provider payload and import timestamp |
| source_observation | Accepted provider revisions for source reconciliation |
| sync_run | Import attempt, status, counts and error. Failed rows retain the attempted body for retry |
| audit | Entry revisions with before and after payload and action timestamp |
| recurrence | One generated successor per completed occurrence |

The shared record shape supports strategy, documents, tasks, alerts, goals, performance, campaigns, affiliate records, contracts and deliverables, contests, financials, SKU economics, meetings, communications, products, research, and team members. Type-specific fields are validated and stored as JSON. Several soft relationships, such as assignee names and product labels, can migrate to normalized person and SKU IDs when authoritative identities are available. Initiative references are enforced against the selected workspace.

The daily performance grain is one date, one brand, and one product scope. Use an empty product for shop-wide rows. The portfolio uses shop-wide records when no product is selected, then uses product-scoped rows when filtered. Unresolved duplicate scopes are excluded from totals. An explicit local value can resolve a conflict when unique. The view reports available coverage. The source row retains the provider’s time basis. ROI only uses rows with both GMV Max spend and matching attributed revenue.

| Record | Authoritative source |
| --- | --- |
| Shop GMV, orders, paid spend, attributed GMV | Native TikTok Shop and Ads reports. Use Euka or Cruva where reporting definitions reconcile |
| Goals, product economics, budgets | Current approved brand plan and original financial worksheets, using effective dates |
| Affiliate and creator operations | Euka or Cruva for actual activity, reconciled to approved trackers for contracts, deliverables and payouts |
| Documents | Original Google Drive file and permissions |
| Internal work and experiments | Local tracker after migration is approved. Map existing Airtable or Sheets records by stable ID |
| Client decisions and deadlines | Confirmed source message or meeting record. AI suggestions retain evidence and review status |
| Research | Original finding and evidence links, with local notes for hypotheses and decisions |

An import preserves an existing local edit on the same mapped record. The newest source revision stays available in the source tables. Unknown numbers remain absent. Enter costs explicitly before calculating contribution and break-even ROAS. The initial SKU calculation excludes advertising from pre-ad contribution.
