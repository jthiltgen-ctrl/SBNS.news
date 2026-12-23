# Private Research Records

SBNS private research records use the existing **sbns-admin** Worker, Cloudflare
Access human-editor authentication, D1 binding, admin assets, and audit log.
The public **sbns-news** Worker serves one separately curated, unlisted static
presentation at **/research/lovers-lane**. That page is not generated from,
connected to, or a public view of the private D1 record.

## Record model

Each record outline includes 18 narrative sections and structured collections
for sources, chronology, evidence, claims, competing hypotheses, legal
authorities, recovery mechanisms, evidence requirements, financial
transactions, records requests, institutional responses, and research updates.

An authenticated editor can create a record through **Research records**. The
create action stores only the metadata supplied in the protected form and an
empty section/collection structure. It does not add findings, evidence, request
submissions, or financial amounts. Editors can update section notes in the
phone-friendly editor or edit the complete structured JSON for evidence,
records requests, legal authorities, claims, ledger entries, and other linked
material.

Each save checks the expected version, keeps publication status fixed as
`unpublished`, appends a full revision snapshot, and writes an audit event. The
editor-only API uses `Cache-Control: no-store` and `X-Robots-Tag`. Requests for
the record pass through the same human Access authentication as the existing
Newsroom; the service-token health identity cannot read it. Revision history is
also restricted to the editor API.

Record documents store source references, page locators, checksums, evidence
class, authenticity limitations, and publication eligibility. Binary source
documents are not copied into the application repository, static assets, or
record JSON. Their storage must follow the existing approved private evidence
store; this implementation does not introduce a new attachment store.

The cost summary includes only supported, non-duplicate paid transactions
classified as corrective legal expense. Reimbursements and supported ordinary
cost offsets are subtracted separately. With no qualifying source-backed costs,
the interface displays **Not yet established**.

## Access and deployment boundary

The migration `0007_private_research_records.sql` creates the private D1 tables.
The admin deployment workflow applies migrations only after a qualifying push
to `main`; a pull request does not apply the migration or deploy the Worker.
The existing admin host must remain behind its current Cloudflare Access
application. No source content or evidence is embedded in the admin HTML/JS.

The public Worker, published story JSON, RSS feed, sitemap, and public content
generator do not import, serialize, or enumerate private research records. The
single **/research/lovers-lane** static page is a manually curated public
presentation, separately authorized by the operator on December 22, 2026. It
has **noindex, nofollow, noarchive** HTML and HTTP directives, is absent from
menus, sitemap, RSS, and story feeds, and contains no source PDFs or private
request drafts. Anyone with its direct URL can view or share it; it is not a
confidential or access-controlled page. It is not a workflow for publishing
other D1 records.

Updates to the unlisted page require editorial review and an explicit operator
decision. Any other research record still requires its own publication
authorization and a separate, reviewed presentation. No public worker or
publication code may automatically expose private D1 content.

## Current source status

An empty record outline must not be mistaken for a completed investigation or
for a finding that records do not exist. Populate it only from reviewed source
material, keep secondary reporting attributed, and leave unknown financial
amounts unquantified.

