import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATIONS = path.join(ROOT, "migrations");
const DATABASE = "SBNS_DB";
const WRANGLER = path.join(ROOT, "node_modules", "wrangler", "bin", "wrangler.js");
const COMMANDS = new Set(["check", "test"]);
const TABLES = ["analyses", "analysis_jobs", "audit_events", "claim_sources", "claims", "echo_candidate_assessments", "echo_candidate_sources", "echo_candidates", "echo_decisions", "echo_jobs", "echo_packet_intakes", "echo_packets", "echo_rights_assessments", "editorial_decisions", "editorial_drafts", "idempotency_records", "intakes", "monitoring_events", "publication_attempts", "research_record_revisions", "research_records", "sbns_meta", "sources", "watchdesk_run_lock", "watchdesk_runs", "watchdesk_source_candidates"];
const INDEXES = ["idx_analyses_intake_created", "idx_analysis_jobs_active_intake", "idx_analysis_jobs_intake_created", "idx_analysis_jobs_state_updated", "idx_audit_events_entity_created", "idx_claims_analysis", "idx_claims_intake", "idx_echo_assessments_candidate_revision", "idx_echo_candidates_packet_state", "idx_echo_decisions_packet_decided", "idx_echo_jobs_active_packet", "idx_echo_jobs_state_updated", "idx_echo_packet_intakes_intake", "idx_echo_packet_intakes_primary", "idx_echo_packets_issue_revision", "idx_echo_packets_state_updated", "idx_echo_rights_candidate_asset", "idx_echo_sources_assessment_role", "idx_echo_sources_intake_source", "idx_editorial_decisions_intake_decided", "idx_editorial_drafts_intake_revision", "idx_idempotency_actor_created", "idx_intakes_origin_submitted", "idx_intakes_status_updated", "idx_monitoring_events_status_checked", "idx_monitoring_events_story_checked", "idx_publication_attempts_intake_started", "idx_research_record_revisions_record_revision", "idx_research_records_editorial_status", "idx_sources_intake", "idx_sources_normalized_url", "idx_watchdesk_runs_started", "idx_watchdesk_source_candidates_status_activity"];

function fail(message) { throw new Error(message); }

async function wrangler(args, options = {}) {
  try {
    return await execFileAsync(process.execPath, [WRANGLER, ...args], { cwd: ROOT, windowsHide: true, maxBuffer: 4 * 1024 * 1024, ...options });
  } catch (error) {
    const detail = error.stderr?.trim() || error.stdout?.trim() || error.message;
    throw new Error(detail);
  }
}

async function withLocalDatabase(action) {
  const persist = await mkdtemp(path.join(tmpdir(), "sbns-d1-test-"));
  try {
    await wrangler(["d1", "migrations", "apply", DATABASE, "--local", "--persist-to", persist]);
    return await action(persist);
  } finally {
    await rm(persist, { recursive: true, force: true });
  }
}

async function execute(persist, sql) {
  const { stdout } = await wrangler(["d1", "execute", DATABASE, "--local", "--persist-to", persist, "--command", sql, "--json"]);
  const value = JSON.parse(stdout);
  if (!Array.isArray(value) || value.some((entry) => entry.success !== true)) fail(`Local D1 command failed: ${sql}`);
  return value.at(-1)?.results ?? [];
}

async function expectSqlFailure(label, persist, sql) {
  try { await execute(persist, sql); }
  catch { return; }
  fail(`${label}: expected local D1 failure`);
}

function expect(condition, message) { if (!condition) fail(message); }
function names(rows) { return rows.map((row) => row.name).sort(); }
function same(actual, expected) { return actual.length === expected.length && actual.every((value, index) => value === expected[index]); }

async function schemaState(persist) {
  const tables = await execute(persist, "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%' AND name != 'd1_migrations' ORDER BY name");
  const indexes = await execute(persist, "SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%' ORDER BY name");
  const version = await execute(persist, "SELECT value FROM sbns_meta WHERE key='schema_version'");
  return { tables: names(tables), indexes: names(indexes), version: version[0]?.value };
}

async function check() {
  const files = (await readdir(MIGRATIONS)).filter((file) => file.endsWith(".sql")).sort();
  expect(same(files, ["0001_editorial_foundation.sql", "0002_admin_queue.sql", "0003_live_analysis.sql", "0004_watchdesk_runs.sql", "0005_echo_durable_contracts.sql", "0006_watchdesk_source_learning.sql", "0007_private_research_records.sql"]), "Migration directory must contain 0001 through 0007");
  const migration = await readFile(path.join(MIGRATIONS, files[0]), "utf8");
  expect(migration.includes("PRAGMA foreign_keys = ON;"), "Migration must enable foreign keys");
  expect(!migration.includes("submission_contacts"), "Phase 1 must not create submission_contacts");
  await withLocalDatabase(async (persist) => {
    const state = await schemaState(persist);
    expect(same(state.tables, TABLES), `Unexpected tables: ${state.tables.join(", ")}`);
    expect(same(state.indexes, INDEXES), `Unexpected indexes: ${state.indexes.join(", ")}`);
    expect(state.version === "7", "schema_version must be 7");
  });
  console.log(`Persistence schema valid: 7 migrations, ${TABLES.length} tables, ${INDEXES.length} indexes, schema_version 7.`);
}

async function test() {
  await withLocalDatabase(async (persist) => {
    let count = 0;
    const pass = (condition, message) => { expect(condition, message); count += 1; };
    const now = "2026-08-19T21:30:00.000Z";

    const version = await execute(persist, "SELECT value FROM sbns_meta WHERE key='schema_version'");
    pass(version[0]?.value === "7", "schema_version test failed");

    await execute(persist, `INSERT INTO intakes VALUES ('intake-1','editor','https://example.com/source','${now}',NULL,'submitted','not_started','${now}','${now}')`);
    const intake = await execute(persist, "SELECT * FROM intakes WHERE id='intake-1'");
    pass(intake[0]?.origin === "editor", "create/read intake failed");

    await expectSqlFailure("duplicate intake", persist, `INSERT INTO intakes VALUES ('intake-1','editor','https://example.com/other','${now}',NULL,'submitted','not_started','${now}','${now}')`);
    count += 1;

    await execute(persist, `INSERT INTO intakes VALUES ('intake-visitor','visitor','https://example.com/visitor','${now}',NULL,'submitted','not_started','${now}','${now}'),('intake-monitor','monitor','https://example.com/monitor','${now}',NULL,'submitted','not_started','${now}','${now}'),('intake-discovery','discovery','https://example.com/discovery','${now}',NULL,'submitted','not_started','${now}','${now}')`);
    const origins = await execute(persist, "SELECT COUNT(*) AS count FROM intakes WHERE origin IN ('editor','visitor','monitor','discovery')");
    pass(origins[0]?.count === 4, "valid origins failed");

    await expectSqlFailure("invalid origin", persist, `INSERT INTO intakes VALUES ('bad-origin','robot','https://example.com','${now}',NULL,'submitted','not_started','${now}','${now}')`);
    count += 1;

    await expectSqlFailure("analysis FK", persist, `INSERT INTO analyses VALUES ('analysis-orphan','missing','1.0','hold','low','Local',NULL,0,'{}','${now}',NULL)`);
    count += 1;

    await execute(persist, `INSERT INTO analyses VALUES ('analysis-1','intake-1','1.0','hold','medium','Local',2,1,'{"schema_version":"1.0"}','${now}',NULL)`);
    const latest = await execute(persist, "SELECT id, severity FROM analyses WHERE intake_id='intake-1' ORDER BY created_at DESC, id DESC LIMIT 1");
    pass(latest[0]?.id === "analysis-1" && latest[0]?.severity === 2, "latest analysis failed");

    await expectSqlFailure("severity", persist, `INSERT INTO analyses VALUES ('analysis-bad','intake-1','1.0','hold','low','Local',6,0,'{}','${now}',NULL)`);
    count += 1;

    await execute(persist, `INSERT INTO sources (id,intake_id,url,normalized_url,name,source_type,verification_status,extracted_text,extraction_format,created_at) VALUES ('source-1','intake-1','https://example.com/report','https://example.com/report','Synthetic report','audit','verified','Bounded evidence text','text','${now}')`);
    await execute(persist, `INSERT INTO claims VALUES ('claim-1','intake-1','analysis-1','A synthetic material claim',1,'verified',NULL,'${now}')`);
    await execute(persist, "INSERT INTO claim_sources VALUES ('claim-1','source-1','intake-1')");
    const links = await execute(persist, "SELECT COUNT(*) AS count FROM claim_sources WHERE claim_id='claim-1' AND source_id='source-1'");
    pass(links[0]?.count === 1, "source/claim relationship failed");

    await expectSqlFailure("unresolved relationship", persist, "INSERT INTO claim_sources VALUES ('claim-1','missing-source','intake-1')");
    count += 1;

    await execute(persist, `INSERT INTO editorial_drafts VALUES ('draft-1','intake-1',1,'story-1','Headline one','Summary one','Kicker one','Local',2,'["audit"]','${now}','editor@example.com')`);
    const draft1 = await execute(persist, "SELECT revision, headline FROM editorial_drafts WHERE id='draft-1'");
    pass(draft1[0]?.revision === 1, "draft revision 1 failed");

    await expectSqlFailure("duplicate revision", persist, `INSERT INTO editorial_drafts VALUES ('draft-duplicate','intake-1',1,NULL,'Other','Other','Other','Local',2,'[]','${now}','editor@example.com')`);
    count += 1;

    await execute(persist, `INSERT INTO editorial_drafts VALUES ('draft-2','intake-1',2,'story-1','Headline two','Summary two','Kicker two','Local',2,'["audit"]','${now}','editor@example.com')`);
    const revisions = await execute(persist, "SELECT revision, headline FROM editorial_drafts WHERE intake_id='intake-1' ORDER BY revision");
    pass(revisions.length === 2 && revisions[0].headline === "Headline one" && revisions[1].headline === "Headline two", "immutable draft revisions failed");

    await execute(persist, `INSERT INTO editorial_decisions VALUES ('decision-hold','intake-1',NULL,'hold','editor@example.com','${now}',NULL)`);
    pass((await execute(persist, "SELECT decision FROM editorial_decisions WHERE id='decision-hold'"))[0]?.decision === "hold", "hold without draft failed");

    await execute(persist, `INSERT INTO editorial_decisions VALUES ('decision-reject','intake-1',NULL,'reject','editor@example.com','${now}',NULL)`);
    pass((await execute(persist, "SELECT decision FROM editorial_decisions WHERE id='decision-reject'"))[0]?.decision === "reject", "reject without draft failed");

    await expectSqlFailure("approve without draft", persist, `INSERT INTO editorial_decisions VALUES ('decision-bad','intake-1',NULL,'approve','editor@example.com','${now}',NULL)`);
    count += 1;

    await execute(persist, `INSERT INTO editorial_decisions VALUES ('decision-approve','intake-1','draft-2','approve','editor@example.com','${now}',NULL)`);
    pass((await execute(persist, "SELECT draft_id FROM editorial_decisions WHERE id='decision-approve'"))[0]?.draft_id === "draft-2", "approve with draft failed");

    await expectSqlFailure("publication draft FK", persist, `INSERT INTO publication_attempts (id,intake_id,draft_id,state,started_at) VALUES ('publication-bad','intake-1','missing-draft','queued','${now}')`);
    count += 1;

    await execute(persist, `INSERT INTO monitoring_events VALUES ('monitor-1','git-story-id','https://example.com/development','status_change','${now}','no_action','true',0,'{}','review_ready','${now}','${now}')`);
    pass((await execute(persist, "SELECT story_id FROM monitoring_events WHERE id='monitor-1'"))[0]?.story_id === "git-story-id", "Git story ID monitoring failed");

    await execute(persist, `INSERT INTO audit_events VALUES ('audit-1','editor','editor@example.com','intake.created','intake','intake-1','{}','${now}')`);
    pass((await execute(persist, "SELECT action FROM audit_events WHERE id='audit-1'"))[0]?.action === "intake.created", "audit insert/read failed");

    await execute(persist, `INSERT INTO research_records (id,slug,title,subtitle,classification,jurisdiction,research_initiated_at,research_status,editorial_status,version,document_json,created_at,created_by,updated_at,updated_by) VALUES ('research-1','synthetic-record','Synthetic Record','Private outline','Investigative Research Record','Synthetic jurisdiction','2026-12-03','in_progress','editorial_review_required',1,'{"schema_version":1}','${now}','editor@example.com','${now}','editor@example.com')`);
    const privateRecord = await execute(persist, "SELECT publication_status,version FROM research_records WHERE slug='synthetic-record'");
    pass(privateRecord[0]?.publication_status === "unpublished" && privateRecord[0]?.version === 1, "research record must remain unpublished at rest");
    await execute(persist, `INSERT INTO research_record_revisions VALUES ('research-rev-1','research-1',1,'{}','{"schema_version":1}','Created private outline','${now}','editor@example.com')`);
    await execute(persist, `INSERT INTO research_record_revisions VALUES ('research-rev-2','research-1',2,'{}','{"schema_version":1,"introduction":"revision two"}','Updated private outline','${now}','editor@example.com')`);
    const researchRevisions = await execute(persist, "SELECT revision,document_json FROM research_record_revisions WHERE record_id='research-1' ORDER BY revision");
    pass(researchRevisions.length === 2 && researchRevisions[0].revision === 1 && researchRevisions[1].document_json.includes("revision two"), "research version snapshots append by revision");
    await expectSqlFailure("duplicate Research Record revision", persist, `INSERT INTO research_record_revisions VALUES ('research-rev-duplicate','research-1',2,'{}','{}','Duplicate','${now}','editor@example.com')`);
    count += 1;
    await expectSqlFailure("immutable Research Record revision update", persist, "UPDATE research_record_revisions SET change_note='rewritten' WHERE id='research-rev-1'");
    count += 1;
    await expectSqlFailure("immutable Research Record revision delete", persist, "DELETE FROM research_record_revisions WHERE id='research-rev-1'");
    count += 1;
    await expectSqlFailure("published Research Record status", persist, "UPDATE research_records SET publication_status='published' WHERE id='research-1'");
    count += 1;
    await expectSqlFailure("orphan Research Record revision", persist, `INSERT INTO research_record_revisions VALUES ('research-rev-orphan','missing-record',1,'{}','{}','Orphan','${now}','editor@example.com')`);
    count += 1;

    const persistence = await import("../src/persistence.js");
    const auditExports = Object.keys(persistence).filter((name) => /Audit/.test(name));
    pass(same(auditExports.sort(), ["createDecisionWithAudit", "createDraftWithAudit", "createIntakeJobWithAudit", "createIntakeWithAudit", "createRetryJobWithAudit", "insertAuditEvent", "listAuditEvents", "recordAnalysisRetryWithAudit", "recordEchoRequestWithAudit"]), "audit helpers must be atomic create or insert/read only");

    const state = await schemaState(persist);
    pass(same(state.indexes, INDEXES), "expected indexes missing");
    pass(same(state.tables, TABLES) && !state.tables.includes("submission_contacts"), "expected tables failed");

    const foreignKeys = await execute(persist, "PRAGMA foreign_keys");
    const violations = await execute(persist, "PRAGMA foreign_key_check");
    pass(foreignKeys[0]?.foreign_keys === 1 && violations.length === 0, "foreign keys not enabled/enforced");

    const bounded = await execute(persist, "SELECT extracted_text, extraction_format, content_hash, source_title FROM sources WHERE id='source-1'");
    pass(bounded[0]?.extracted_text === "Bounded evidence text" && bounded[0]?.extraction_format === "text", "bounded source fields failed");

    await execute(persist, `INSERT INTO analyses VALUES ('analysis-b','intake-visitor','1.0','hold','medium','Local',2,1,'{}','${now}',NULL)`);
    await expectSqlFailure("cross-intake claim analysis", persist, `INSERT INTO claims VALUES ('claim-cross','intake-1','analysis-b','Cross-intake claim',1,'verified',NULL,'${now}')`);
    count += 1;
    await execute(persist, `INSERT INTO claims VALUES ('claim-b','intake-visitor','analysis-b','Same-intake claim',1,'verified',NULL,'${now}')`);
    pass((await execute(persist, "SELECT intake_id FROM claims WHERE id='claim-b'"))[0]?.intake_id === "intake-visitor", "same-intake claim analysis failed");

    await execute(persist, `INSERT INTO editorial_drafts VALUES ('draft-b','intake-visitor',1,'story-b','Headline B','Summary B','Kicker B','Local',2,'[]','${now}','editor@example.com')`);
    await expectSqlFailure("cross-intake decision draft", persist, `INSERT INTO editorial_decisions VALUES ('decision-cross','intake-1','draft-b','approve','editor@example.com','${now}',NULL)`);
    count += 1;
    await execute(persist, `INSERT INTO editorial_decisions VALUES ('decision-b','intake-visitor','draft-b','approve','editor@example.com','${now}',NULL)`);
    pass((await execute(persist, "SELECT intake_id FROM editorial_decisions WHERE id='decision-b'"))[0]?.intake_id === "intake-visitor", "same-intake decision draft failed");

    await expectSqlFailure("cross-intake publication draft", persist, `INSERT INTO publication_attempts (id,intake_id,draft_id,state,started_at) VALUES ('publication-cross','intake-1','draft-b','queued','${now}')`);
    count += 1;
    await execute(persist, `INSERT INTO publication_attempts (id,intake_id,draft_id,state,started_at) VALUES ('publication-b','intake-visitor','draft-b','queued','${now}')`);
    pass((await execute(persist, "SELECT intake_id FROM publication_attempts WHERE id='publication-b'"))[0]?.intake_id === "intake-visitor", "same-intake publication draft failed");

    await execute(persist, `INSERT INTO sources (id,intake_id,url,normalized_url,name,source_type,verification_status,created_at) VALUES ('source-b','intake-visitor','https://example.com/b','https://example.com/b','Source B','audit','verified','${now}')`);
    await expectSqlFailure("cross-intake claim source", persist, "INSERT INTO claim_sources VALUES ('claim-1','source-b','intake-1')");
    count += 1;
    await execute(persist, "INSERT INTO claim_sources VALUES ('claim-b','source-b','intake-visitor')");
    pass((await execute(persist, "SELECT intake_id FROM claim_sources WHERE claim_id='claim-b' AND source_id='source-b'"))[0]?.intake_id === "intake-visitor", "same-intake claim source failed");

    await execute(persist, `INSERT OR IGNORE INTO intakes VALUES ('intake-watchdesk','discovery','https://example.com/watchdesk','${now}','DISCOVERY CANDIDATE','submitted','not_started','${now}','${now}')`);
    await execute(persist, `INSERT OR IGNORE INTO audit_events VALUES ('audit-watchdesk','system',NULL,'watchdesk.candidate_submitted','intake','intake-watchdesk','{"candidate":{"research_burden":"MODERATE","content_fingerprint":"synthetic"}}','${now}')`);
    pass((await execute(persist, "SELECT origin, analysis_status FROM intakes WHERE id='intake-watchdesk'"))[0]?.origin === "discovery", "Watchdesk discovery intake reuse failed");
    await execute(persist, `INSERT OR IGNORE INTO intakes VALUES ('intake-watchdesk','discovery','https://example.com/watchdesk','${now}','DISCOVERY CANDIDATE','submitted','not_started','${now}','${now}')`);
    await execute(persist, `INSERT OR IGNORE INTO audit_events VALUES ('audit-watchdesk','system',NULL,'watchdesk.candidate_submitted','intake','intake-watchdesk','{"candidate":{"research_burden":"MODERATE","content_fingerprint":"synthetic"}}','${now}')`);
    pass((await execute(persist, "SELECT COUNT(*) AS count FROM intakes WHERE id='intake-watchdesk'"))[0]?.count === 1 && (await execute(persist, "SELECT COUNT(*) AS count FROM audit_events WHERE id='audit-watchdesk'"))[0]?.count === 1, "Watchdesk idempotent insert failed");
    const watchdeskState = await execute(persist, "SELECT json_extract(metadata_json, '$.candidate.research_burden') AS burden FROM audit_events WHERE id='audit-watchdesk'");
    const watchdeskJobs = await execute(persist, "SELECT COUNT(*) AS count FROM analysis_jobs WHERE intake_id='intake-watchdesk'");
    pass(watchdeskState[0]?.burden === "MODERATE" && watchdeskJobs[0]?.count === 0, "Watchdesk metadata must persist without a formal analysis job");

    await execute(persist, `INSERT INTO watchdesk_runs (id,trigger_type,dry_run,requested_by,started_at,completed_at,status,metrics_json) VALUES ('run-zero','scheduled',0,'system:watchdesk-schedule','${now}','${now}','success','{"submitted_to_newsroom":0}')`);
    const zeroRun = await execute(persist, "SELECT status, json_extract(metrics_json, '$.submitted_to_newsroom') AS submitted FROM watchdesk_runs WHERE id='run-zero'");
    pass(zeroRun[0]?.status === "success" && zeroRun[0]?.submitted === 0, "zero-result Watchdesk run must persist without an intake");
    await expectSqlFailure("invalid Watchdesk status", persist, `INSERT INTO watchdesk_runs (id,trigger_type,dry_run,requested_by,started_at,status) VALUES ('run-bad','scheduled',0,'system:watchdesk-schedule','${now}','published')`);
    count += 1;
    await expectSqlFailure("Watchdesk submission ceiling", persist, `INSERT INTO watchdesk_runs (id,trigger_type,dry_run,requested_by,started_at,status,submitted_count) VALUES ('run-too-many','scheduled',0,'system:watchdesk-schedule','${now}','success',6)`);
    count += 1;
    await execute(persist, `INSERT INTO watchdesk_run_lock VALUES ('watchdesk','run-zero','${now}','2026-08-19T22:00:00.000Z')`);
    await expectSqlFailure("duplicate Watchdesk lock", persist, `INSERT INTO watchdesk_run_lock VALUES ('watchdesk','run-other','${now}','2026-08-19T22:00:00.000Z')`);
    count += 1;
    await execute(persist, "INSERT INTO watchdesk_run_lock VALUES ('watchdesk','run-other','2026-08-19T21:45:00.000Z','2026-08-19T22:15:00.000Z') ON CONFLICT(name) DO UPDATE SET run_id=excluded.run_id, acquired_at=excluded.acquired_at, expires_at=excluded.expires_at WHERE watchdesk_run_lock.expires_at <= excluded.acquired_at");
    pass((await execute(persist, "SELECT run_id FROM watchdesk_run_lock"))[0]?.run_id === "run-zero", "active Watchdesk lease must refuse takeover");
    await execute(persist, "INSERT INTO watchdesk_run_lock VALUES ('watchdesk','run-other','2026-08-19T22:01:00.000Z','2026-08-19T22:31:00.000Z') ON CONFLICT(name) DO UPDATE SET run_id=excluded.run_id, acquired_at=excluded.acquired_at, expires_at=excluded.expires_at WHERE watchdesk_run_lock.expires_at <= excluded.acquired_at");
    pass((await execute(persist, "SELECT run_id FROM watchdesk_run_lock"))[0]?.run_id === "run-other", "expired Watchdesk lease must permit bounded recovery");

    expect(count === 49, `Expected 49 persistence scenarios, got ${count}`);
    console.log(`Persistence tests passed: ${count} local D1 scenarios, including constraints, relationships, immutable revisions, and audit safety.`);
  });
}

const command = process.argv[2];
if (!COMMANDS.has(command)) {
  console.error("Usage: node scripts/persistence.mjs <check|test>");
  process.exitCode = 1;
} else {
  try {
    if (command === "check") await check();
    if (command === "test") await test();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
