# Integration capability audit

This audit covers permissions observed through the connected Codex tools and existing automation evidence. The process running on the Mac or in Cloud uses the local import contract. An unattended app connection needs an approved credential and a separate runtime test for each source.

| Source | Observed access | Independent app requirement and fallback | Proposed cadence ET |
| --- | --- | --- | --- |
| GitHub | Repository metadata confirmed private. Cloud checkout has the initialized main branch | Private repository authorization for clone and push. Keep source code only | On code change |
| Google Drive / Docs | Listed the operating folder and read the SOP document after retrying a rate limit | Approved Drive read access or original source links. Doc writes are outside the app | On demand |
| Google Sheets | Read Operations Hub metadata and all five tabs. The prior finished connector check records an internal sheet write and readback | Authorize the workbook or provide a scoped export. Preserve record keys, blanks, links, and provisional rules | Daily or 1–3 hours |
| Cruva | Listed active Ritual shop and returned a dated read-only shop report for Dec 16, 2026. The prior scheduled connector check also reported a dated metric | Authorized provider adapter, scheduled bridge, or directed export. Verify date cutoffs and metric definitions against the dashboard | 1–3 hours |
| Euka | Listed 1st Phorm, Alpha Lion, Every Man Jack, and Hint Inc. Ritual was absent. Downstream MCP entitlements can vary | Confirm brand/store mapping and approved API or MCP authentication. Use authorized exports as fallback. Ritual uses Cruva for the pilot | 1–3 hours |
| TikTok Shop Seller Center | Authorized native shop credentials and data scope are unverified | Approved Seller Center access or native exports. Verify settlement, shop date and currency basis | Daily or hourly |
| TikTok Ads Manager / Business Center | Ads diagnosis tooling is registered. Authorized account reporting and admin scopes are unverified | Company-approved read-only advertiser access, source-defined GMV Max reports, or native exports | Daily or hourly |
| Kalodata | Direct connector access is unverified | Research in authorized workspace and save evidence-linked findings or exports | On demand |
| Slack | Membership listing succeeded. Exact brand channels, DMs, and unattended scope remain unverified | Approved channel and DM scope through the Slack connector or Slack app. Review candidate actions locally | 15–30 minutes where permitted |
| Gmail | Inbox label read succeeded. Client-message scope and unattended access remain unverified | Work account authorization and approved client/label filters. Import only relevant evidence or drafts | 30–60 minutes |
| Google Calendar | Calendar listing succeeded. Brand-event mapping remains unverified | Approved calendar scope or a dated events export | Hourly |
| Zoom | Search capability discovery includes meetings. Transcript access for specific brand calls is unverified | Approved recording and transcript access. Import recaps with links to authorized sources | After applicable calls |
| Airtable | Base listing succeeded. Intended tables and record scopes remain unverified | Confirm approved base/table mappings and credentials or exports before importing | Every few hours |
| ChatGPT / Codex schedules | Hosted lookup returned a finished one-time connector check. The workbook records the existing local end-of-day handoff | Verify scheduled workspace identities and connector permissions before enabling any recurring bridge | See AUTOMATIONS.md |
| Ezra | Playbook describes Ezra's role. App connectivity and work-data access remain unverified | Run the supplied prompt against an authorized work-only source or enter a human-reviewed brief | 8:30 AM and handoff |

Each provider may expose write capabilities to its authorized operator. The application’s intake only writes local data. Review provider and company permissions before wiring direct or unattended access. Send messages, change campaigns, launch outreach, approve samples, or commit funds only through the separately approved native workflow.

## Ritual pilot

The Cruva shop report distinguished total GMV, affiliate GMV, total ad spend, and all videos posted. The pilot maps the two revenue measures directly, and preserves total spend and all videos separately from GMV Max spend and affiliate video count. The native reporting day is preserved. Missing metrics, including attribution, funding, budget and ROI, remain blank. The API response was checked for the requested date and field definitions. A separate native-dashboard comparison and two consecutive unattended runs are still required for rollout.
