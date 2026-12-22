import { filterAssignments, queueCounts } from "./desk-state.js";
import { draftZero, evidenceLedger } from "./editorial-production.js";
import { analysisFailureFields } from "./analysis-diagnostics.js";
import { echoFailureFields } from "./echo-diagnostics.js";

const views = [...document.querySelectorAll("main > section")];
const queue = document.querySelector("#queue");
const queueStatus = document.querySelector("#queue-status");
const detail = document.querySelector("#detail");
const watchdeskStatus = document.querySelector("#watchdesk-status");
const watchdeskLatest = document.querySelector("#watchdesk-latest");
const watchdeskMetrics = document.querySelector("#watchdesk-metrics");
const watchdeskSources = document.querySelector("#watchdesk-sources");
const watchdeskResult = document.querySelector("#watchdesk-result");
const watchdeskHistory = document.querySelector("#watchdesk-history");
const watchdeskSourcePortfolio = document.querySelector("#watchdesk-source-portfolio");
const watchdeskDry = document.querySelector("#watchdesk-dry");
const watchdeskLive = document.querySelector("#watchdesk-live");
const discoverySearchForm = document.querySelector("#discovery-search-form");
const discoverySearchStatus = document.querySelector("#discovery-search-status");
const discoverySearchResults = document.querySelector("#discovery-search-results");
const researchRecordStatus = document.querySelector("#research-record-status");
const researchRecordContent = document.querySelector("#research-record-content");
const jobLabels = {
  pending_enqueue: "Waiting to queue", queued: "Queued", running: "Analyzing evidence",
  retrying: "Retrying analysis", complete: "Review ready",
  failed: "Analysis failed", dead_letter: "Analysis failed"
};
let loadedAssignments = [];
let loadedResearchRecord = null;
let researchRecordLoadStarted = false;

function el(tag, value, className) {
  const node = document.createElement(tag);
  if (value !== undefined && value !== null) node.textContent = String(value);
  if (className) node.className = className;
  return node;
}
function show(id, heading) {
  views.forEach((view) => { view.hidden = view.id !== id; });
  if (heading) document.querySelector(heading)?.focus();
  window.scrollTo({ top: 0, behavior: "instant" });
}
function key() { return crypto.randomUUID(); }
async function api(path, options = {}) {
  const headers = { Accept: "application/json", ...(options.body ? { "Content-Type": "application/json", "Idempotency-Key": key() } : {}), ...options.headers };
  const response = await fetch(path, { ...options, headers });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message || "Request failed.");
  return body;
}
function safeJson(value, fallback = null) {
  try { return JSON.parse(value); } catch { return fallback; }
}
function text(value) { return value === undefined || value === null || value === "" ? "—" : String(value); }
function date(value) {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.valueOf()) ? String(value) : parsed.toLocaleString();
}
function panel(id, title, className = "") {
  const node = el("section", null, "panel " + className);
  node.id = id;
  node.append(el("p", id.toUpperCase().replace("STORY-", "").replaceAll("-", " / "), "section-label"), el("h2", title));
  return node;
}
function field(label, value, className = "") {
  const node = el("p", null, className);
  const display = value === "PRIMARY RECORD FOUND" ? "Legacy location claim; review state unverified" : text(value);
  node.append(el("strong", label + ": "), document.createTextNode(display));
  return node;
}
function fieldGrid(entries) {
  const grid = el("div", null, "field-grid");
  entries.forEach(([label, value, wide]) => grid.append(field(label, value, wide ? "wide" : "")));
  return grid;
}
function list(title, values) {
  const wrap = el("div");
  wrap.append(el("h3", title));
  const ul = el("ul");
  (values?.length ? values : ["None recorded."]).forEach((value) => ul.append(el("li", value)));
  wrap.append(ul);
  return wrap;
}
function safeLink(url, label) {
  const value = String(url || "");
  let parsed;
  try { parsed = new URL(value); } catch { return el("span", label || value || "—"); }
  if (!["http:", "https:"].includes(parsed.protocol)) return el("span", label || value);
  const link = el("a", label || value, "source-link");
  link.href = parsed.href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}
function badge(value, kind) {
  const node = el("span", text(value).replaceAll("_", " "), kind + " " + kind + "-" + String(value || "").toLowerCase().replace(/[^a-z0-9_-]/g, "-"));
  return node;
}
function candidateFromItem(item) { return safeJson(item.latest_discovery_metadata_json, {})?.candidate || null; }
function discoveryFromAudit(data) {
  const event = [...data.audit].reverse().find((item) => item.action === "watchdesk.candidate_submitted");
  return safeJson(event?.metadata_json, {})?.candidate || null;
}
function accountableInstitution(candidate) {
  return candidate.schema_version==="1.2" ? (candidate.institution_or_system || "Not yet established") : "Unverified (legacy candidate)";
}
function readiness(candidate) {
  if (candidate.submission_readiness?.ready && candidate.submission_readiness?.mode === "editorial_aperture") return "Newsroom intake — editorial aperture";
  if (candidate.submission_readiness?.ready && candidate.submission_readiness?.mode === "gap") return "Newsroom intake — evidence gap";
  return candidate.submission_readiness?.ready ? "Ready for Newsroom intake" : candidate.submission_readiness ? "Discovery lead — not submission-ready" : "Not recorded (legacy candidate)";
}
function updateQueueSummary() {
  const counts = queueCounts(loadedAssignments);
  document.querySelector("#desk-total").textContent = String(counts.total);
  document.querySelector("#desk-review").textContent = String(counts.reviewReady);
  const wrap = document.querySelector("#queue-counts");
  wrap.replaceChildren();
  [["Loaded", counts.total], ["Review ready", counts.reviewReady], ["Discovery", counts.discovery], ["Needs attention", counts.attention]].forEach(([label, value]) => wrap.append(el("span", label), el("strong", value)));
}
function assignmentCard(item) {
  const candidate = candidateFromItem(item);
  const card = el("article", null, "assignment-card" + (candidate ? " discovery" : "") + (["review_ready", "failed"].includes(item.status) ? " attention" : ""));
  const open = el("button");
  open.type = "button";
  open.setAttribute("aria-label", "Open " + (candidate?.discovered_title || item.submitted_url) + " story file");
  const top = el("span", null, "card-top");
  const laneLabel = candidate?.discovery?.lane === "open_sweep" ? "Open Sweep" : candidate ? "Trusted Source" : item.origin;
  top.append(badge(laneLabel, "origin"), badge(item.status, "status"));
  const title = el("strong", candidate?.discovered_title || item.submitted_url, "card-title");
  const meta = el("span", null, "card-meta");
  if (candidate) {
    [accountableInstitution(candidate), candidate.topic, ...(candidate.discovery?.lens_ids || []).slice(0, 2).map((lens) => "Lens: " + lens.replaceAll("_", " "))].forEach((value) => meta.append(el("span", value)));
  } else {
    ["AI read: " + text(item.latest_recommendation)].forEach((value) => meta.append(el("span", value)));
  }
  const bottom = el("span", null, "card-bottom");
  bottom.append(el("span", "Analysis: " + (jobLabels[item.latest_analysis_job_state] || text(item.analysis_status))), el("span", "Human decision: " + text(item.latest_decision)), el("span", "Last activity: " + date(item.updated_at)));
  open.append(top, title, meta);
  if (candidate) open.append(el("span", candidate.discovery?.lane === "open_sweep"
    ? (candidate.triage?.lead_level === "strong_open_lead" ? "Strong Open Lead" : "Open Lead") + " — unverified · " + (candidate.discovery.event_cluster?.cluster_size || 1) + " coverage URL(s) · admitted for normal analysis"
    : "Readiness: " + readiness(candidate) + " · Rabbit Hole: " + text(candidate.triage?.recommendation) + " · Burden: " + text(candidate.research_burden), "card-secondary"));
  open.append(bottom);
  open.addEventListener("click", () => loadDetail(item.id).catch((error) => { queueStatus.textContent = error.message; }));
  card.append(open);
  return card;
}
function renderQueue() {
  const visible = filterAssignments(loadedAssignments, {
    query: document.querySelector("#queue-search").value,
    status: document.querySelector("#status-filter").value,
    origin: document.querySelector("#origin-filter").value
  });
  queue.replaceChildren(...visible.map(assignmentCard));
  queueStatus.textContent = visible.length + " of " + loadedAssignments.length + " loaded assignments shown" + (loadedAssignments.length === 100 ? " · API limit is 100; older assignments may not be loaded." : ".");
  if (!visible.length) queue.append(el("p", loadedAssignments.length ? "No loaded assignments match these filters." : "The assignment desk is empty."));
}
async function loadQueue() {
  show("queue-view");
  queueStatus.textContent = "Loading queue…";
  const selectedStatus = document.querySelector("#status-filter").value;
  const data = await api("/api/admin/intakes?limit=100" + (selectedStatus ? "&status=" + encodeURIComponent(selectedStatus) : ""));
  loadedAssignments = data.intakes || [];
  updateQueueSummary();
  renderQueue();
}
function renderDiscovery(candidate) {
  if (!candidate) return null;
  const node = panel("story-discovery", "Discovery candidate", "discovery-panel");
  node.append(el("p", "Watchdesk surfaced this candidate for human attention. This discovery record is not itself approval or a formal human decision.", "warning"));
  if (candidate.discovery?.lane === "open_sweep") node.append(el("p", "OPEN SWEEP · LEAD ONLY. Search metadata and emotional language do not establish accuracy, evidence, fault, motive, causation, or institutional responsibility. The normal Story File analysis must verify the article and seek stronger records.", "warning"));
  node.append(fieldGrid([
    ["Discovery lane", candidate.discovery?.lane === "open_sweep" ? "Open Sweep — source trust unknown" : "Trusted Source — governed monitor"],
    ...(candidate.discovery?.lane === "open_sweep" ? [["Open Sweep lead level", candidate.triage?.lead_level === "strong_open_lead" ? "Strong Open Lead — metadata suggests the institution and accountability aperture" : "Open Lead — institutional/accountability nexus requires verification during analysis"]] : []),
    ["Discovery lenses", (candidate.discovery?.lens_ids || []).join(", ") || "Trusted-source monitoring"],
    ["Event / cluster ID", candidate.discovery?.event_cluster?.cluster_id],
    ["Cluster size", candidate.discovery?.event_cluster?.cluster_size || 1],
    ["Representative outlet", candidate.discovery?.event_cluster?.representative_domain || candidate.source?.name],
    ["Search formulations", (candidate.discovery?.query_formulations || []).join(" · ") || "Trusted-source listing"],
    ["Other coverage count", Math.max(0, (candidate.discovery?.event_cluster?.coverage_urls?.length || 1) - 1)],
    ["Possible institution/system (unverified)", candidate.discovery?.event_cluster?.possible_institution_or_system || "Not identified from metadata"],
    ["Possible affected population (unverified)", candidate.discovery?.event_cluster?.possible_affected_population || "Not identified from metadata"],
    ["Human-burden signal", candidate.triage?.discovery_labels?.includes("human_burden") ? "Possible — discovery label only" : "Not identified"],
    ["FML candidate", candidate.triage?.discovery_labels?.includes("fml_candidate") ? "Possible — discovery label only; not a conclusion" : "Not identified"],
    ["Institutional nexus state", candidate.triage?.checks?.institutional_nexus ? "Plausible from title metadata only" : "Not established"],
    ["Reason surfaced", candidate.triage?.rationale],
    ["Admitted to Story File", candidate.discovery?.lane === "open_sweep" ? "Yes — ordinary analysis required; no evidence finding" : "Yes"],
    ["Primary-record status", candidate.primary_record_status], ["Evidence review state", candidate.evidence_review_state || "Unverified (legacy candidate)"],
    ["Material examined", candidate.reviewed_material || "Not recorded"], ["Primary-record location", candidate.primary_record_url || "Not yet located"],
    ["Discovered title", candidate.discovered_title, true], ["Source", candidate.source?.name], ["Source class", candidate.source?.source_class],
    ["Publication / release date", candidate.publication_date], ["Discovered", candidate.discovered_at],
    ["Topic", candidate.topic], ["Accountable institution", accountableInstitution(candidate)],
    ["Jurisdiction", candidate.jurisdiction], ["Submission readiness", candidate.discovery?.lane === "open_sweep" ? "Lead admission only; evidence unverified" : readiness(candidate)],
    ["Accountability pathway", candidate.discovery?.lane === "open_sweep" ? "Open Sweep triage only" : candidate.submission_readiness?.mode || "Not established"],
    ["Why this may belong at SBNS", candidate.why_this_may_belong, true],
    ["Job / expectation (if established)", candidate.apparent_job || "Not yet established", true],
    ["Observed condition (if established)", candidate.observed_condition || "Not yet established", true],
    ["Accountability gap (if established)", candidate.accountability_gap || "Not yet established", true],
    ["Accountability question", candidate.accountability_question || "Not yet established", true],
    ["Research prompt (not evidence)", candidate.research_prompt, true],
    ["Material qualification / counterevidence", candidate.material_qualification, true],
    ["Institutional response", candidate.institutional_response, true],
    ["What remains unproven", candidate.remains_unproven, true],
    ["Rabbit Hole recommendation", candidate.triage?.recommendation],
    ["Triage rationale", candidate.triage?.rationale, true],
    ["Research burden", candidate.research_burden],
    ["Published-story relationship", candidate.published_story_relationship?.story_id],
    ["Related discovery intake", candidate.related_intake_id]
  ]));
  const inspected = el("div", null, "discovery-inspected");
  inspected.append(el("h3", "What the inspected material establishes"));
  if (candidate.record_summary?.length > 320) {
    inspected.append(el("p", candidate.record_summary.slice(0, 320) + "…", "inspected-preview"));
    const full = el("details");
    full.append(el("summary", "Read complete inspected-material analysis"), el("p", candidate.record_summary, "inspected-full"));
    inspected.append(full);
  } else inspected.append(el("p", candidate.record_summary || "Not yet established.", "inspected-full"));
  if (candidate.record_summary_truncated) inspected.append(el("p", "The source supplied more than the bounded 20,000-character Discovery record. Review the linked original before relying on omitted material.", "warning"));
  node.append(inspected);
  const editorial = el("section", null, "editorial-read");
  editorial.append(el("h3", "Editorial Read"), el("p", "Internal interpretation and research opportunity—not evidence established by the source.", "warning"));
  editorial.append(fieldGrid([
    ["Potential SBNS angle", candidate.why_this_may_belong || "Not yet assessed", true],
    ["Accountability pathway", candidate.submission_readiness?.mode || "Unresolved"],
    ["Research burden", candidate.research_burden],
    ["Stronger original record to inspect", candidate.primary_record_url && candidate.primary_record_url !== candidate.normalized_url ? candidate.primary_record_url : "Not identified", true],
    ["Framing to avoid", candidate.remains_unproven || "Do not assert unresolved claims as fact.", true],
    ["Missing context / counterevidence", candidate.material_qualification || "Not yet assessed", true],
    ["Triage rationale", candidate.triage?.rationale || "Not yet assessed", true]
  ]));
  node.append(editorial);
  node.append(el("h3", "Discovered source"), safeLink(candidate.normalized_url));
  const sources = el("div");
  sources.append(el("h3", "Key sources"));
  (candidate.key_sources || []).forEach((source) => sources.append(safeLink(source.url, source.role + ": " + source.url)));
  const clusteredUrls = (candidate.discovery?.event_cluster?.coverage_urls || []).filter((url) => url !== candidate.normalized_url);
  if (clusteredUrls.length) {
    sources.append(el("h3", "Other clustered reporting"), el("p", "Grouped for discovery only; independent corroboration has not been established."));
    clusteredUrls.forEach((url) => sources.append(safeLink(url, url)));
  }
  if (!candidate.key_sources?.length) sources.append(el("p", "None recorded."));
  node.append(sources);
  return node;
}

function renderSemanticControl(data, analysis, candidate) {
  const node = panel("story-semantics", "Editorial Frame", "semantics-panel");
  node.append(el("p", "This is an internal interpretation of the evidence, not a publication decision.", "warning"));
  const latestDraft = data.drafts.at(-1);
  const publicCopy = [latestDraft?.headline, latestDraft?.summary, analysis?.proposed_headline, analysis?.proposed_summary].filter(Boolean).join(" ");
  const highRisk = ["fraud","corruption","theft","illegal","illegality","cover-up","scandal","caused","discrimination","discriminatory"].filter((term) => new RegExp("\\b" + term.replace("-", "\\-") + "\\b","i").test(publicCopy));
  const sourceStates = data.sources.map((source) => source.verification_status);
  const unresolvedSources = sourceStates.filter((state) => !["verified","verified_with_qualification"].includes(state));
  const pathway = candidate?.submission_readiness?.mode === "gap" ? "Classic institutional gap" : candidate?.submission_readiness?.mode === "editorial_aperture" ? "Broader editorial aperture" : analysis ? (analysis.attributable_failure ? "Classic institutional gap" : "Broader accountability question or unresolved") : "Unresolved";
  node.append(fieldGrid([
    ["What kind of accountability story is this?", pathway],
    ["What is actually established?", analysis?.observed_condition || candidate?.observed_condition || "Not yet established", true],
    ["Who or what is connected?", candidate?.institution_or_system || analysis?.attributable_failure || "Institutional nexus not yet established", true],
    ["Are we claiming institutional failure?", analysis?.attributable_failure ? "Established only to the extent stated in analysis: " + analysis.attributable_failure : analysis ? "Not established; may not be necessary to this story" : "Unresolved", true],
    ["Are we claiming a specific harm was caused?", analysis?.causation_supported ? analysis.specific_harm_causation || "Review exact causal claim" : "Not established or unresolved", true],
    ["Source-evidence state", unresolvedSources.length ? "Clarify unresolved or disputed source state" : data.sources.length ? "Reviewed source records present" : "No normalized source recorded"],
    ["Public-copy risk terms", highRisk.length ? "Review: " + highRisk.join(", ") : "No monitored high-risk term detected", true]
  ]));
  node.append(list("DO NOT CLAIM boundaries", analysis?.do_not_claim));
  node.append(list("What remains unresolved? Qualifications and evidence gaps", [
    candidate?.material_qualification,
    candidate?.remains_unproven,
    ...(analysis?.hold_reasons || []),
    ...(analysis?.source_conflicts || []).map((x) => (x.statements || []).join(" / "))
  ].filter(Boolean)));
  return node;
}

async function decideLearnedSource(candidate, decision) {
  let body = { decision };
  if (decision === "approve") {
    const source_name = window.prompt("Source name", candidate.source_name || candidate.hostname);
    if (!source_name) return;
    const discovery_url = window.prompt("Public listing or RSS/Atom URL to monitor", candidate.discovery_url || candidate.representative_url);
    if (!discovery_url) return;
    const source_class = window.prompt("Source class: primary_oversight, primary_institutional, secondary_reporting_signal, local_regional, public_whistleblower_signal", candidate.source_class || "secondary_reporting_signal");
    if (!source_class) return;
    const jurisdiction = window.prompt("Jurisdiction", candidate.jurisdiction || "United States");
    if (!jurisdiction) return;
    const adapter = window.prompt("Adapter: rss_atom or html_links", candidate.adapter || "rss_atom");
    if (!adapter) return;
    const source_id = window.prompt("Stable source ID (lowercase letters/numbers/hyphens)", candidate.source_id || ("learned-" + candidate.hostname.replace(/[^a-z0-9]+/g,"-")));
    if (!source_id) return;
    const paths = window.prompt("Allowed path prefixes, comma-separated", "/");
    if (!paths) return;
    body = { decision, source_name, discovery_url, source_class, jurisdiction, adapter, source_id, allowed_path_prefixes: paths.split(",").map((x)=>x.trim()).filter(Boolean), primary_record: false, enabled: true };
  }
  await api("/api/admin/watchdesk/source-candidates/" + encodeURIComponent(candidate.hostname) + "/decision", { method:"POST", body:JSON.stringify(body) });
  await loadWatchdeskSources();
}

async function loadWatchdeskSources() {
  const data = await api("/api/admin/watchdesk/sources");
  watchdeskSourcePortfolio.replaceChildren();
  const active = data.static_sources.filter((source) => source.enabled);
  const disabled = data.static_sources.filter((source) => !source.enabled);
  watchdeskSourcePortfolio.append(field("Active governed sources", active.length), field("Registered / deferred sources", disabled.length));
  const candidates = data.learned_candidates || [];
  const useful = candidates.filter((candidate) => candidate.status !== "rejected").slice(0, 12);
  if (!useful.length) { watchdeskSourcePortfolio.append(el("p", "No learned source candidates yet.")); return; }
  useful.forEach((candidate) => {
    const card = el("div", null, "source-learning-card");
    card.append(el("strong", candidate.hostname), el("p", candidate.status + " · " + candidate.qualifying_intake_count + " qualifying / " + candidate.observation_count + " analyzed intake(s)"));
    card.append(safeLink(candidate.representative_url, "Representative story"));
    if (candidate.status === "eligible" || candidate.status === "observed") {
      const approve = el("button", "Configure monitoring");
      approve.type="button"; approve.addEventListener("click",()=>decideLearnedSource(candidate,"approve").catch((error)=>{watchdeskResult.textContent=error.message;}));
      const reject = el("button", "Do not monitor");
      reject.type="button"; reject.addEventListener("click",()=>decideLearnedSource(candidate,"reject").catch((error)=>{watchdeskResult.textContent=error.message;}));
      card.append(approve,reject);
    } else if (candidate.status === "approved") card.append(el("p", "Approved monitor: " + text(candidate.source_name)));
    watchdeskSourcePortfolio.append(card);
  });
}

function renderAnalysis(data) {
  const node = panel("story-analysis", "Analysis", "analysis-panel");
  const job = data.analysis_jobs.at(-1);
  node.append(field("Analysis state", jobLabels[job?.state] || data.intake.analysis_status));
  const failureFields = analysisFailureFields(job);
  if (failureFields.length) {
    const diagnostics = el("section", null, "analysis-block failure-diagnostics");
    diagnostics.append(el("h3", "Analysis failure diagnostics"), fieldGrid(failureFields));
    node.append(diagnostics);
  }
  const discoveryNeedsAnalysis = !job && data.intake.origin === "discovery";
  const retryable = discoveryNeedsAnalysis || ["pending_enqueue", "failed", "dead_letter"].includes(job?.state);
  if (retryable) {
    if (discoveryNeedsAnalysis) node.append(el("p", "This discovery intake has no analysis job. Start analysis only when selecting the lead for full Story File review.", "warning"));
    if (job?.last_error_message) node.append(el("p", job.last_error_message, "warning"));
    const retry = el("button", discoveryNeedsAnalysis ? "Analyze selected discovery" : "Retry analysis");
    retry.type = "button";
    retry.addEventListener("click", async () => {
      try { await api("/api/admin/intakes/" + data.intake.id + "/analyze", { method: "POST", body: "{}" }); await loadDetail(data.intake.id, "Analysis queued."); }
      catch (error) { retry.insertAdjacentElement("afterend", el("p", error.message, "warning")); }
    });
    node.append(retry);
  }
  const analysis = safeJson(data.analyses.at(-1)?.raw_analysis_json, null);
  if (!analysis) {
    node.append(el("p", "No completed analysis is available. Human review remains required."));
    return { analysis: node, evidence: renderEvidence(data, null), proposal: null, parsed: null };
  }
  const grid = el("div", null, "analysis-grid");
  const read = el("section", null, "analysis-block");
  read.append(el("h3", "Editorial read"), el("p", analysis.recommendation || "No recommendation", "recommendation " + (analysis.recommendation || "")));
  const disposition = analysis.recommendation === "publish" ? "REVIEW READY" : analysis.recommendation === "reject" ? "NO ACTION" : analysis.primary_source_available ? "DEVELOP" : "EXPLORE";
  read.append(fieldGrid([["Suggested disposition", disposition], ["Confidence", analysis.recommendation_confidence], ["Category", analysis.category], ["Severity", analysis.severity], ["Factual situation", analysis.observed_condition, true], ["Why SBNS", analysis.why_sbns, true], ["Consequence / significance", analysis.consequence_significance, true], ["Institutional response in supplied material", analysis.institution_response_present ? "Present; inspect claim-specific evidence below" : "Not found in supplied material"]]), list("Recommendation reasons", analysis.recommendation_reasons));
  if (analysis.source_expansion) {
    const expansion = el("section", null, "analysis-block");
    expansion.append(el("h3", "Underlying-source expansion"), fieldGrid([["Public-record links examined", analysis.source_expansion.attempted?.length || 0], ["Records retrieved", analysis.source_expansion.retrieved?.length || 0]]));
    (analysis.source_expansion.failures || []).forEach((failure) => expansion.append(field("Unresolved linked record", failure.url + " · " + failure.message)));
    read.append(expansion);
  }
  const truth = el("section", null, "analysis-block truth-test");
  truth.append(el("h3", "Truth test"), el("p", "Observed condition is not attributable failure; attributable failure is not proven specific-harm causation."));
  truth.append(fieldGrid([["Observed condition", analysis.observed_condition], ["Attributable failure", analysis.attributable_failure], ["Specific-harm causation", analysis.specific_harm_causation], ["Qualification required", analysis.qualification_required ? "Yes" : "No"]]));
  const risks = el("section", null, "analysis-block");
  risks.append(el("h3", "Risks"), fieldGrid([["Factual risk", analysis.factual_risk], ["Legal risk", analysis.legal_risk]]), list("Hold reasons", analysis.hold_reasons), list("Reject reasons", analysis.reject_reasons), list("DO NOT CLAIM", analysis.do_not_claim));
  grid.append(read, truth, risks);
  node.append(grid);
  const proposal = panel("story-proposal", "AI proposal — not saved / not approved", "proposal-panel");
  proposal.append(el("p", "Generated suggestions are not established evidence or a human editorial decision.", "warning"));
  proposal.append(fieldGrid([["Headline", analysis.proposed_headline], ["Summary", analysis.proposed_summary, true], ["SBNS Kicker", analysis.proposed_fml_kicker, true], ["Tags", analysis.proposed_topic_tags?.join(", ")]]));
  return { analysis: node, evidence: renderEvidence(data, analysis), proposal, parsed: analysis };
}
function renderEvidence(data, analysis) {
  const node = panel("story-evidence", "Evidence ledger");
  node.append(el("p", "Claims are linked to the specific supplied source and its stated authority. Repetition is not independent corroboration.", "warning"));
  if (!data.sources.length && !analysis?.claims?.length) node.append(el("p", "No extracted sources or claims recorded."));
  data.sources.forEach((source, index) => {
    const card = el("article", null, "source-card");
    card.append(el("p", "SOURCE " + String(index + 1).padStart(2, "0"), "revision-label"), el("h3", source.source_title || source.name || "Untitled source"));
    card.append(safeLink(source.url), fieldGrid([["Source type", source.source_type], ["Verification", source.verification_status], ["Format", source.extraction_format], ["Published", source.published_at]]));
    const disclosure = el("details");
    disclosure.append(el("summary", "View normalized evidence"), el("pre", source.extracted_text, "evidence-text"));
    card.append(disclosure);
    node.append(card);
  });
  evidenceLedger(analysis).forEach((claim) => {
    const card = el("article", null, "claim-card");
    card.append(el("p", "CLAIM " + text(claim.id), "revision-label"), el("h3", claim.text));
    card.append(fieldGrid([["Material", claim.material ? "Yes" : "No"], ["Evidence state", claim.status], ["Qualification", claim.qualification], ["Locator / section", claim.locator]]));
    if (!claim.sources.length) card.append(el("p", "No claim-specific supporting source is recorded.", "warning"));
    claim.sources.forEach((source) => {
      const provenance = el("p", null, "claim-provenance");
      provenance.append(safeLink(source.url, source.name), document.createTextNode(" · " + text(source.relation) + " — " + text(source.explanation) + " · " + text(source.role) + " · " + text(source.authority) + (source.locator ? " · " + source.locator : "")));
      card.append(provenance);
    });
    node.append(card);
  });
  node.append(list("Source conflicts", (analysis?.source_conflicts || []).map((conflict) => (conflict.statements || []).join(" / "))));
  return node;
}
function renderEcho(data, analysis) {
  const node = panel("story-echo", "Cultural Echo / We Were Warned", "echo-panel");
  node.append(el("p", "Internal cultural research only. A candidate is not a story decision or publication permission.", "warning"));
  const echo = data.echo;
  const eligible = analysis?.recommendation === "publish" && analysis.echo_eligible === true && analysis.echo_issue && analysis.echo_search_terms?.length;
  if (!eligible) { node.append(el("p", "Not yet eligible: complete an evidence-backed, review-ready analysis first.")); return node; }
  const latestEchoEvent = [...data.audit].reverse().find((event) => event.action.startsWith("echo."));
  const latestFailure = latestEchoEvent?.action === "echo.research_failed" ? latestEchoEvent : null;
  const failureFields = echoFailureFields(latestFailure);
  if (failureFields.length) node.append(el("h3", "Echo research failure diagnostics"),
    el("p", "Operational diagnostics only; they are not an editorial finding."), fieldGrid(failureFields));
  const latestAudit = [...data.audit].reverse().find((event) => event.action.startsWith("echo.research_"));
  if (!echo && latestAudit?.action === "echo.research_failed") node.append(el("p", "The story analysis and Draft 0 remain available; retry is editor-initiated.", "warning"));
  else if (!echo && latestAudit) node.append(el("p", "Echo research queued or running."));
  else if (!echo) node.append(el("p", "No Echo research has been recorded for this Story File."));
  const failedBoundPacket = echo?.packet.state === "open" && echo.jobs.at(-1)?.state === "failed" && echo.package_binding;
  if (failedBoundPacket) node.append(el("p", "Research failed after its candidate package was frozen. A fresh live search cannot safely retry this packet with changed inputs; retain the reporting draft and request a forward repair.", "warning"));
  if (!echo || echo.packet.state === "open" && echo.jobs.at(-1)?.state === "failed" && !echo.package_binding) {
    const run = el("button", echo?.jobs.at(-1)?.state === "failed" ? "Retry Echo Research" : "Run Echo Research");
    run.type = "button";
    run.addEventListener("click", async () => {
      run.disabled = true;
      try { await api("/api/admin/intakes/" + data.intake.id + "/echo", { method: "POST", body: "{}" }); await loadDetail(data.intake.id, "Echo research requested."); }
      catch (error) { node.append(el("p", error.message, "warning")); run.disabled = false; }
    });
    node.append(run);
  }
  if (!echo) return node;
  node.append(fieldGrid([["Packet state", echo.packet.state === "no_echo" ? "NO CULTURAL ECHO WARRANTED" : echo.packet.state], ["Latest research job", echo.jobs.at(-1)?.state || "Pending"], ["No-Echo reason", echo.packet.no_echo_reason_code]]));
  if (echo.packet.state === "no_echo") { node.append(el("p", "No cultural comparison passed the current context, analogy, rights, and protocol gates. This is a successful outcome.")); return node; }
  for (const candidate of echo.candidates) {
    const card = el("article", null, "echo-candidate");
    card.append(el("h3", candidate.title), fieldGrid([["Creator / date", [candidate.creator, candidate.creation_date].filter(Boolean).join(" · ")], ["Research state", candidate.state], ["Gate result", candidate.gate_reason_code]]));
    const assessment = echo.assessments.find((item) => item.id === candidate.editor_ready_assessment_id) || echo.assessments.filter((item) => item.candidate_id === candidate.id).at(-1);
    if (assessment) card.append(fieldGrid([
      ["Original context", assessment.original_context, true], ["What echoes", assessment.what_echoes, true],
      ["Where comparison breaks", assessment.comparison_breaks, true], ["Uncertainty", assessment.remains_uncertain, true],
      ["Tempted overclaim", assessment.tempted_overclaim, true], ["Present-day evidence", assessment.present_day_evidence, true],
      ["Editorial value", assessment.editorial_value, true], ["Creator intent", assessment.creator_intent_status],
    ]));
    const evaluation = safeJson(echo.evaluations?.find((item) => item.entity_id === candidate.id)?.metadata_json, {});
    card.append(fieldGrid([["Cultural protocol", candidate.gate_reason_code === "CULTURAL_PROTOCOL_UNRESOLVED" ? "Unresolved — do not feature" : candidate.state === "editor_ready" ? "No flagged protocol in reviewed packet; editor must verify" : "Review required"], ["Prior SBNS use", evaluation.prior_use_status || "Not established"]]));
    const sourceList = el("div"); sourceList.append(el("h4", "Context and contemporary sources"));
    echo.sources.filter((source) => source.candidate_id === candidate.id).forEach((source) => sourceList.append(el("p", source.source_role + ": "), safeLink(source.url, source.title || source.canonical_identifier || source.intake_source_id)));
    card.append(sourceList);
    const rights = echo.rights.filter((item) => item.candidate_id === candidate.id).at(-1);
    card.append(field("Rights / proposed use", rights ? rights.status + " · " + rights.permitted_use : "No review recorded"));
    const latestDecision = echo.decisions.filter((item) => item.candidate_id === candidate.id).at(-1);
    if (latestDecision) card.append(field("Human Echo decision", latestDecision.decision.toUpperCase() + " · " + date(latestDecision.decided_at)));
    if (candidate.state === "editor_ready" && assessment?.id === candidate.editor_ready_assessment_id) {
      const controls = el("div", null, "decision-row");
      [["feature", "FEATURE THIS ECHO"], ["hold", "HOLD"], ["reject", "REJECT"]].forEach(([value, label]) => {
        const button = el("button", label, value); button.type = "button";
        button.addEventListener("click", async () => {
          const rationale = window.prompt("Human editorial rationale for " + label);
          if (!rationale?.trim()) return;
          button.disabled = true;
          try { await api("/api/admin/intakes/" + data.intake.id + "/echo/decision", { method: "POST",
            body: JSON.stringify({ candidate_id: candidate.id, assessment_id: assessment.id, decision: value, rationale: rationale.trim() }) });
            await loadDetail(data.intake.id, "Human Echo decision recorded. Story approval and publication remain separate."); }
          catch (error) { card.append(el("p", error.message, "warning")); button.disabled = false; }
        }); controls.append(button);
      }); card.append(controls);
    }
    node.append(card);
  }
  return node;
}
function draftForm(intakeId, latest, proposal) {
  const seed = latest || proposal || {};
  const node = panel("story-copy-editor", latest ? "Edit copy / save new revision" : proposal ? "Save AI proposal as revision 1" : "Create draft revision", "copy-editor");
  node.append(el("p", latest ? "Editing the latest saved revision. Saving creates a new revision; it does not change an existing approval." : proposal ? "This form is seeded from the unsaved AI proposal. Review every field before saving." : "Create a human-reviewed draft before approval."));
  const form = el("form");
  const fields = [["story_id", "Story ID", "input"], ["headline", "Headline", "input"], ["summary", "Summary", "textarea"], ["fml_kicker", "SBNS Kicker", "textarea"], ["topic_tags", "Tags, comma-separated", "input"]];
  fields.forEach(([name, labelText, tag]) => {
    const label = el("label", labelText, ["summary", "fml_kicker", "topic_tags"].includes(name) ? "wide" : "");
    const input = el(tag);
    input.name = name;
    input.value = name === "topic_tags" ? (seed.topic_tags || []).join(", ") : seed[name] || "";
    if (["headline", "summary", "fml_kicker"].includes(name)) input.required = true;
    label.append(input);
    form.append(label);
  });
  [["category", "Category", ["International", "National", "Local"]], ["severity", "Severity", [1, 2, 3, 4, 5]]].forEach(([name, labelText, options]) => {
    const label = el("label", labelText);
    const select = el("select");
    select.name = name;
    options.forEach((value) => {
      const option = el("option", value);
      option.value = String(value);
      option.selected = seed[name] === value;
      select.append(option);
    });
    label.append(select);
    form.append(label);
  });
  const save = el("button", latest ? "Save new revision" : "Save revision 1");
  save.type = "submit";
  const status = el("p");
  status.setAttribute("role", "status");
  form.append(save, status);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    values.severity = Number(values.severity);
    values.topic_tags = values.topic_tags.split(",").map((tag) => tag.trim()).filter(Boolean);
    save.disabled = true;
    try {
      const saved = await api("/api/admin/intakes/" + intakeId + "/drafts", { method: "POST", body: JSON.stringify(values) });
      await loadDetail(intakeId, "Revision " + saved.draft.revision + " saved.");
    } catch (error) { status.textContent = error.message; save.disabled = false; }
  });
  node.append(form);
  return node;
}
function renderDrafts(data, analysis) {
  const node = panel("story-drafts", "Editorial drafts");
  const draft0 = draftZero(analysis);
  const generated = el("section", null, "draft-zero");
  generated.append(el("h3", "Draft 0 — AI Editorial Proposal"), el("p", "Generated from the evidence ledger; not a saved draft, human approval, or publication decision."));
  if (draft0.state === "withheld") {
    generated.append(el("strong", "DRAFT WITHHELD — EVIDENCE GAPS REMAIN"));
    generated.append(list("Minimum missing issues", draft0.missing));
  } else {
    generated.append(el("h4", draft0.headline), el("p", draft0.summary));
    draft0.paragraphs.forEach((paragraph) => {
      generated.append(el("p", paragraph.text + (paragraph.qualification ? " Qualification: " + paragraph.qualification : "")));
      const refs = el("p", null, "draft-citations");
      paragraph.sources.forEach((source) => refs.append(safeLink(source.url, source.name)));
      generated.append(refs);
    });
    generated.append(el("p", draft0.kicker, "kicker"), fieldGrid([["Category", draft0.category], ["Severity", draft0.severity], ["Tags", draft0.tags.join(", ")]]));
  }
  node.append(generated);
  const latest = data.drafts.at(-1);
  const lastApprovedDraftId = data.decisions.filter((item) => item.decision === "approve").at(-1)?.draft_id;
  if (!data.drafts.length) node.append(el("p", "No saved draft revision. AI proposals do not count as saved copy."));
  data.drafts.forEach((draft, index) => {
    const card = el("article", null, "draft-card" + (index === data.drafts.length - 1 ? " latest" : ""));
    card.append(el("p", "SAVED REVISION " + draft.revision + (index === data.drafts.length - 1 ? " / LATEST" : " / PRIOR") + (draft.id === lastApprovedDraftId ? " / LAST APPROVED" : ""), "revision-label"));
    card.append(el("h3", draft.headline), el("p", draft.summary), el("p", draft.fml_kicker, "kicker"));
    card.append(fieldGrid([["Story ID", draft.story_id], ["Category", draft.category], ["Severity", draft.severity], ["Tags", safeJson(draft.topic_tags_json, []).join(", ")]]));
    node.append(card);
  });
  const proposal = analysis?.proposed_headline ? {
    headline: analysis.proposed_headline, summary: analysis.proposed_summary, fml_kicker: analysis.proposed_fml_kicker,
    category: analysis.category, severity: analysis.severity, topic_tags: analysis.proposed_topic_tags
  } : null;
  node.append(draftForm(data.intake.id, latest ? { ...latest, topic_tags: safeJson(latest.topic_tags_json, []) } : null, proposal));
  return node;
}
function renderDecisions(data) {
  const node = panel("story-decision", "Human decision", "decision-panel");
  node.append(el("p", "AI assists. Human editor decides.", "decision-principle"));
  const latestDraft = data.drafts.at(-1);
  const approved = data.decisions.filter((item) => item.decision === "approve").at(-1);
  if (approved && latestDraft && approved.draft_id !== latestDraft.id) node.append(el("p", "Latest draft differs from approved revision. New approval required.", "warning"));
  if (!latestDraft) node.append(el("p", "Save a draft revision before approving."));
  data.decisions.forEach((item) => {
    const revision = data.drafts.find((draft) => draft.id === item.draft_id)?.revision;
    node.append(field(item.decision === "approve" && revision ? "APPROVED — REVISION " + revision : String(item.decision).toUpperCase(), date(item.decided_at), "decision-log"));
  });
  const row = el("div", null, "decision-row");
  [["approve", latestDraft ? "Approve revision " + latestDraft.revision : "Approve · draft required"], ["hold", "Hold"], ["reject", "Reject"]].forEach(([value, label]) => {
    const button = el("button", label, value);
    button.type = "button";
    button.disabled = value === "approve" && !latestDraft;
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await api("/api/admin/intakes/" + data.intake.id + "/decisions", { method: "POST", body: JSON.stringify({ decision: value, draft_id: value === "approve" ? latestDraft.id : null, notes: null }) });
        await loadDetail(data.intake.id, "Human decision recorded.");
      } catch (error) { node.append(el("p", error.message, "warning")); button.disabled = false; }
    });
    row.append(button);
  });
  node.append(row);
  return node;
}
function renderAudit(data) {
  const node = panel("story-audit", "Audit history");
  const log = el("ol", null, "audit-list");
  [...data.audit].reverse().forEach((item) => {
    const entry = el("li", null, "audit");
    entry.append(el("time", date(item.created_at)), el("span", item.actor_id || item.actor_type), el("span", item.action));
    log.append(entry);
  });
  if (!data.audit.length) log.append(el("li", "No activity recorded."));
  node.append(log);
  return node;
}
async function loadDetail(id, notice = "") {
  const data = await api("/api/admin/intakes/" + id);
  detail.replaceChildren();
  show("detail-view");
  if (notice) detail.append(el("p", notice, "warning"));
  const candidate = discoveryFromAudit(data);
  const latestAnalysis = safeJson(data.analyses.at(-1)?.raw_analysis_json, {});
  const header = el("header", null, "file-header");
  const fileTitle = el("h2", candidate?.discovered_title || data.drafts.at(-1)?.headline || data.intake.submitted_url);
  fileTitle.tabIndex = -1;
  header.append(el("p", "STORY FILE / " + data.intake.id, "file-overline"), fileTitle);
  const context = el("div", null, "file-context");
  context.append(badge(data.intake.status, "status"), badge(data.intake.origin, "origin"));
  [["Analysis", jobLabels[data.analysis_jobs.at(-1)?.state] || data.intake.analysis_status], ["AI read", latestAnalysis.recommendation], ["Human decision", data.decisions.at(-1)?.decision], ["Draft", data.drafts.at(-1) ? "Rev " + data.drafts.at(-1).revision : "None"], ["Last activity", date(data.intake.updated_at)]].forEach(([label, value]) => context.append(el("span", label + ": " + text(value))));
  header.append(context);
  const nav = el("nav", null, "file-nav");
  nav.setAttribute("aria-label", "Story file sections");
  const sections = [["story-intake", "Intake"], ["story-discovery", "Discovery"], ["story-semantics", "Editorial Frame"], ["story-analysis", "Analysis"], ["story-evidence", "Evidence"], ["story-echo", "Cultural Echo"], ["story-drafts", "Drafts"], ["story-decision", "Decision"], ["story-audit", "Audit"]];
  sections.filter(([section]) => section !== "story-discovery" || candidate).forEach(([section, label]) => {
    const link = el("a", label); link.href = "#" + section; nav.append(link);
  });
  const sticky = el("div", null, "file-sticky");
  sticky.append(header, nav);
  detail.append(sticky);
  const intake = panel("story-intake", "Intake");
  intake.append(fieldGrid([["URL", data.intake.submitted_url, true], ["Origin", data.intake.origin], ["Submitted", date(data.intake.submitted_at)], ["Workflow", data.intake.status], ["Note", data.intake.submitter_note, true]]));
  detail.append(intake);
  const discovery = renderDiscovery(candidate);
  if (discovery) detail.append(discovery);
  const rendered = renderAnalysis(data);
  detail.append(renderSemanticControl(data, rendered.parsed, candidate), rendered.analysis, rendered.evidence, renderEcho(data, rendered.parsed));
  if (rendered.proposal) detail.append(rendered.proposal);
  detail.append(renderDrafts(data, rendered.parsed), renderDecisions(data), renderAudit(data));
  fileTitle.focus({ preventScroll: true });
}
function metric(target, label, value) {
  const row = el("p", null, "metric-line");
  row.append(el("span", label), el("strong", text(value)));
  target.append(row);
}
function renderWatchdeskRun(run, target) {
  target.replaceChildren();
  if (!run) { target.append(el("p", "No Watchdesk runs recorded yet.")); return; }
  const metrics = run.metrics || {};
  [["Run ID", run.run_id], ["Status", run.status], ["Last completed", date(run.completed_at)], ["Run type", run.trigger_type], ["Mode", run.dry_run ? "Dry run" : "Live"], ["Sources checked", metrics.sources_checked ?? 0], ["Sources succeeded", metrics.sources_succeeded ?? 0], ["Source failures", run.source_failure_count ?? run.source_failures?.length ?? 0], ["Discovered items", metrics.items_discovered ?? 0], ["Discovery leads", metrics.discovery_leads ?? 0], ["Gap-ready", metrics.submission_ready_gap ?? 0], ["Aperture-ready", metrics.submission_ready_aperture ?? 0], ["Submission-ready", metrics.submission_ready ?? 0], ["Would submit", metrics.would_submit ?? 0], ["Submitted", run.submitted_count ?? metrics.submitted_to_newsroom ?? 0]].forEach(([label, value]) => metric(target, label, value));
  metric(target, "Trusted Source lane", `${metrics.trusted_scanned ?? 0} feeds · ${metrics.trusted_candidates ?? 0} hits · ${metrics.trusted_failures ?? 0} failures · ${metrics.trusted_submissions ?? 0} submitted`);
  metric(target, "Open Sweep lane", `${metrics.open_sweep_queries_attempted ?? 0} queries / ${metrics.open_sweep_queries_failed ?? 0} failed · ${metrics.open_sweep_raw_hits ?? 0} hits · ${metrics.open_sweep_event_clusters ?? 0} event clusters · ${metrics.open_sweep_eligible_leads ?? 0} eligible leads (${metrics.open_sweep_strong_open_leads ?? 0} strong / ${metrics.open_sweep_open_leads ?? 0} open) · ${metrics.open_sweep_submissions ?? 0} submitted`);
  metric(target, "Open Sweep triage", `${metrics.open_sweep_triaged_candidates ?? 0} triaged · ${metrics.open_sweep_human_burden_candidates ?? 0} human-burden · ${metrics.open_sweep_fml_candidates ?? 0} FML candidates · ${metrics.open_sweep_no_action_discarded ?? 0} no-action`);
  metric(target, "Combined dedupe / overlap", `${metrics.combined_duplicate_suppressions ?? 0} duplicate suppressions · ${metrics.combined_source_cluster_overlap ?? 0} cross-lane event overlaps`);
  if (run.submitted_intake_ids?.length) metric(target, "Submitted intake IDs", run.submitted_intake_ids.join(", "));
  if (run.error_class) metric(target, "Error", run.error_class + ": " + (run.error_message || "Unknown failure"));
}
function updateWatchdeskStrip(latest, run) {
  const metrics = run?.metrics || {};
  document.querySelector("#desk-watchdesk").textContent = latest?.status || "No runs";
  document.querySelector("#desk-failures").textContent = run ? String(run.source_failure_count ?? 0) : "—";
  document.querySelector("#desk-submitted").textContent = run ? String(run.submitted_count ?? metrics.submitted_to_newsroom ?? 0) : "—";
}
async function loadWatchdeskStatus() {
  const data = await api("/api/admin/watchdesk/status");
  const run = data.last_completed || data.latest;
  watchdeskStatus.textContent = data.latest ? "Latest run: " + data.latest.status + (run?.status === "success" && run.metrics?.would_submit === 0 ? " · zero qualifying submissions" : "") : "No Watchdesk runs recorded yet.";
  watchdeskStatus.classList.toggle("alert", ["failed", "partial"].includes(data.latest?.status) || (data.latest?.source_failure_count || 0) > 0);
  updateWatchdeskStrip(data.latest, run);
  watchdeskLatest.replaceChildren();
  if (run) {
    const summary = el("div", null, "wire-summary");
    [["Completed", date(run.completed_at)], ["Sources", run.metrics?.sources_checked ?? 0], ["Failures", run.source_failure_count ?? 0], ["Leads", run.metrics?.discovery_leads ?? 0], ["Submitted", run.submitted_count ?? 0]].forEach(([label, value]) => {
      const part = el("p"); part.append(el("span", label), el("strong", value)); summary.append(part);
    });
    watchdeskLatest.append(summary);
  } else watchdeskLatest.append(el("p", "No completed scan yet."));
  document.querySelector("#watchdesk-cadence").textContent = data.schedule_configured ? (data.cron_utc === "0 14,23 * * *" ? "14:00 & 23:00 UTC daily" : data.cron_utc) : "Not configured";
  renderWatchdeskRun(run, watchdeskMetrics);
  watchdeskSources.replaceChildren();
  if (run?.source_health?.length) {
    watchdeskSources.append(el("h3", "Source health"));
    run.source_health.forEach((source) => {
      const transport = source.lane === "open_sweep" && source.outcome
        ? " · " + source.outcome + " · " + (source.attempts ?? 0) + " attempt(s) · " + (source.duration_ms ?? 0) + " ms" + (source.http_status ? " · HTTP " + source.http_status : "")
        : "";
      watchdeskSources.append(el("p", (source.lane === "open_sweep" ? "Open Sweep" + (source.lens_id ? " / " + source.lens_id.replaceAll("_", " ") : "") : "Trusted Source") + " · " + source.source_id + ": " + source.status + " · " + source.items_parsed + " parsed" + transport + " · " + date(source.checked_at) + (source.error ? " · " + source.error : "")));
    });
  }
  watchdeskHistory.replaceChildren();
  (data.recent || []).forEach((item) => watchdeskHistory.append(el("p", date(item.started_at) + " · " + item.trigger_type + " · " + (item.dry_run ? "dry" : "live") + " · " + item.status + " · " + item.run_id)));
  if (!data.recent?.length) watchdeskHistory.append(el("p", "No runs recorded."));
}
async function runWatchdeskNow(dryRun) {
  if (!dryRun && !window.confirm("Run Watchdesk now? This may add up to five automated discovery candidates to the Newsroom queue. It cannot publish or make editorial decisions.")) return;
  watchdeskDry.disabled = true; watchdeskLive.disabled = true;
  watchdeskResult.textContent = dryRun ? "Running dry Watchdesk…" : "Running live Watchdesk…";
  try {
    const result = await api("/api/admin/watchdesk/runs", { method: "POST", body: JSON.stringify({ dry_run: dryRun }) });
    watchdeskResult.textContent = result.message || "Run " + result.status + ".";
    await Promise.all([loadWatchdeskStatus(), loadQueue()]);
  } catch (error) {
    watchdeskResult.textContent = "Watchdesk run failed: " + error.message;
    await loadWatchdeskStatus().catch(() => {});
  } finally { watchdeskDry.disabled = false; watchdeskLive.disabled = false; }
}

function money(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "Not yet established";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
}
function researchLedgerSummary(transactions) {
  const supported = (transactions || []).filter((item) => item && item.causation_assessment === "supported" && !item.duplicate_of && typeof item.amount_paid === "number");
  const corrective = supported.filter((item) => item.classification === "corrective_legal");
  if (!corrective.length) return { established: false, gross: null, reimbursements: null, offsets: null, net: null };
  const sum = (items) => items.reduce((total, item) => total + item.amount_paid, 0);
  const gross = sum(corrective);
  const reimbursements = sum(supported.filter((item) => item.classification === "reimbursement"));
  const offsets = sum(supported.filter((item) => item.classification === "ordinary_cost_offset"));
  return { established: true, gross, reimbursements, offsets, net: gross - reimbursements - offsets };
}
function researchDate(value) { return value || "Not recorded"; }
function researchSourceLinks(ids, sources) {
  const links = el("div", null, "research-source-links");
  const lookup = new Map((sources || []).map((item) => [item.id, item]));
  (ids || []).forEach((id) => {
    const source = lookup.get(id);
    if (source?.source_url) links.append(safeLink(source.source_url, id + " · " + source.title));
    else links.append(el("span", id, "research-id"));
  });
  if (!ids?.length) links.append(el("span", "No source linked."));
  return links;
}
function researchMetric(label, value, note) {
  const item = el("div", null, "research-metric");
  item.append(el("span", label), el("strong", value), el("small", note));
  return item;
}
function researchCard(title, rows, emptyText) {
  const list = el("div", null, "research-cards");
  if (!rows?.length) { list.append(el("p", emptyText, "research-empty")); return list; }
  rows.forEach((row) => {
    const card = el("article", null, "research-card");
    card.append(el("h4", title(row)));
    const detail = row.summary || row.notes || row.question || row.text || row.what_changed || row.investigative_purpose;
    if (detail) card.append(el("p", detail));
    const metadata = Object.entries(row).filter(([key, value]) => key !== "id" && key !== "title" && key !== "summary" && key !== "notes" && key !== "question" && key !== "text" && key !== "what_changed" && key !== "investigative_purpose" && value != null && value !== "" && !(Array.isArray(value) && !value.length));
    metadata.forEach(([key, value]) => card.append(el("p", key.replaceAll("_", " ") + ": " + (Array.isArray(value) ? value.join(", ") : String(value)), "research-card-meta")));
    list.append(card);
  });
  return list;
}
function researchTable(title, headings, rows, valueFor, emptyText) {
  const section = el("section", null, "research-subsection");
  section.append(el("h3", title));
  if (!rows?.length) { section.append(el("p", emptyText, "research-empty")); return section; }
  const wrap = el("div", null, "research-table-wrap");
  const table = el("table", null, "research-table");
  const head = el("thead"); const headRow = el("tr");
  headings.forEach((heading) => headRow.append(el("th", heading)));
  head.append(headRow); table.append(head);
  const bodyNode = el("tbody");
  rows.forEach((row) => {
    const tr = el("tr");
    valueFor(row).forEach((value) => {
      const td = el("td");
      if (value instanceof Node) td.append(value); else td.textContent = value == null || value === "" ? "—" : String(value);
      tr.append(td);
    });
    bodyNode.append(tr);
  });
  table.append(bodyNode); wrap.append(table); section.append(wrap); return section;
}
function renderEvidenceRegister(documentData, root) {
  const evidence = [...(documentData.evidence || []), ...(documentData.sources || [])];
  const query = (root.querySelector("#research-evidence-search")?.value || "").trim().toLowerCase();
  const classification = root.querySelector("#research-evidence-filter")?.value || "";
  const rows = evidence.filter((item) => {
    const matchesText = !query || [item.id, item.title, item.issuing_entity, item.source_url, item.notes, item.authenticity_limitations].some((value) => String(value || "").toLowerCase().includes(query));
    return matchesText && (!classification || item.classification === classification);
  });
  const target = root.querySelector("#research-evidence-results");
  target.replaceChildren(researchCard((item) => item.title || item.id, rows, "No evidence documents are registered. Do not treat this as proof that no records exist."));
}
function renderResearchRecord(record) {
  loadedResearchRecord = record;
  researchRecordLoadStarted = true;
  document.querySelector("#research-record-heading").textContent = record.title;
  researchRecordStatus.textContent = "Private record loaded · version " + record.version + " · publication status: " + record.publication_status;
  researchRecordContent.replaceChildren();
  const metadata = el("div", null, "research-meta-grid");
  [["Classification", record.classification], ["Jurisdiction", record.jurisdiction], ["Research initiated", researchDate(record.research_initiated_at)], ["Last material update", researchDate(record.last_material_update_at)], ["Last verified", researchDate(record.last_verified_at)], ["Research status", record.research_status.replaceAll("_", " ")], ["Editorial status", record.editorial_status.replaceAll("_", " ")], ["Responsible editor", record.responsible_editor || "Not assigned"], ["Version", record.version]].forEach(([label, value]) => metadata.append(researchMetric(label, String(value), "")));
  const view = el("article", null, "research-preview");
  view.id = "research-record-preview";
  view.append(el("p", "PRIVATE EDITORIAL PREVIEW · NOT PUBLIC", "research-preview-label"), el("h1", record.title), el("p", record.subtitle, "research-subtitle"));
  const printButton = el("button", "Print private preview"); printButton.type = "button"; printButton.className = "research-print";
  printButton.addEventListener("click", () => { researchRecordContent.querySelectorAll(".research-section").forEach((item) => { item.open = true; }); window.print(); });
  view.append(printButton);
  if (record.document.introduction) view.append(el("p", record.document.introduction, "research-introduction"));
  const toc = el("nav", null, "research-toc");
  toc.setAttribute("aria-label", "Research Record contents");
  toc.append(el("h3", "In this record"));
  const tocList = el("div", null, "research-toc-list");
  record.document.sections.forEach((section, index) => {
    const link = el("a", String(index + 1).padStart(2, "0") + " · " + section.title);
    link.href = "#research-section-" + section.id;
    tocList.append(link);
  });
  toc.append(tocList);
  tocList.addEventListener("click", (event) => {
    const link = event.target.closest("a");
    if (!link) return;
    const target = document.querySelector(link.getAttribute("href"));
    if (target instanceof HTMLDetailsElement) target.open = true;
  });
  const ledger = researchLedgerSummary(record.document.financial_transactions);
  const metrics = el("div", null, "research-at-a-glance");
  metrics.append(researchMetric("Research status", record.research_status.replaceAll("_", " "), "Current editorial record"));
  metrics.append(researchMetric("Documented corrective expenditures", money(ledger.established ? ledger.gross : null), "Source-supported paid transactions only"));
  metrics.append(researchMetric("Evidence entries", String(record.document.evidence.length + record.document.sources.length), "Registered records and source documents"));
  metrics.append(researchMetric("Records requests", String(record.document.requests.length), "Drafted and submitted requests are shown separately"));
  const costs = el("section", null, "research-subsection");
  costs.append(el("h3", "Public Cost Ledger"), el("p", "Financial figures use supported paid transaction amounts, exclude duplicate entries, and show reimbursements and ordinary-cost offsets separately."));
  const costGrid = el("div", null, "research-cost-grid");
  [["Gross corrective expenditure", ledger.established ? money(ledger.gross) : "Not yet established"], ["Documented reimbursements", ledger.established ? money(ledger.reimbursements) : "Not yet established"], ["Supported ordinary-cost offsets", ledger.established ? money(ledger.offsets) : "Not yet established"], ["Documented net incremental cost", ledger.established ? money(ledger.net) : "Not yet established"]].forEach(([label, value]) => costGrid.append(researchMetric(label, value, "")));
  costs.append(costGrid);
  costs.append(researchTable("Transaction detail", ["Vendor / reference", "Date incurred / paid", "Invoiced / paid", "Classification", "Causation", "Source", "Confidence / recovery"], record.document.financial_transactions, (item) => [item.vendor || "Not recorded", [item.date_incurred || "—", item.date_paid || "—"].join(" / "), money(item.amount_invoiced) + " / " + money(item.amount_paid), item.classification, item.causation_assessment, item.source_id || "No source linked", (item.confidence || "—") + " / " + (item.potential_recoverability || "—")], "No transaction-level expenses have been documented."));
  const sectionContent = el("div", null, "research-section-list");
  record.document.sections.forEach((section) => {
    const details = el("details", null, "research-section");
    details.id = "research-section-" + section.id;
    const summary = el("summary");
    summary.append(el("span", section.title), el("small", section.status.replaceAll("_", " ")));
    details.append(summary);
    if (section.body) details.append(el("div", section.body, "research-section-body"));
    else details.append(el("p", "This section has not been populated from reviewed source material.", "research-empty"));
    if (section.source_ids.length) details.append(researchSourceLinks(section.source_ids, record.document.sources));
    sectionContent.append(details);
  });
  const evidenceSection = el("section", null, "research-subsection");
  evidenceSection.id = "research-evidence-library";
  evidenceSection.append(el("h3", "Evidence library"), el("p", "This register stores references and review metadata. Original documents remain in the approved evidence store and require an individual publication decision."));
  const evidenceControls = el("div", null, "research-evidence-controls");
  const searchLabel = el("label", "Search evidence");
  const searchInput = el("input"); searchInput.id = "research-evidence-search"; searchInput.type = "search"; searchInput.autocomplete = "off"; searchLabel.append(searchInput);
  const filterLabel = el("label", "Evidence class");
  const filter = el("select"); filter.id = "research-evidence-filter";
  [["", "All classes"], ["primary_record", "Primary record"], ["secondary_reporting", "Secondary reporting"], ["extracted_text", "Extracted text"], ["analytical_derivative", "Analytical derivative"], ["internal_memo", "Internal memo"]].forEach(([value, label]) => { const option = el("option", label); option.value = value; filter.append(option); });
  filterLabel.append(filter); evidenceControls.append(searchLabel, filterLabel);
  const evidenceResults = el("div"); evidenceResults.id = "research-evidence-results";
  evidenceSection.append(evidenceControls, evidenceResults);
  const chronologySection = researchTable("Chronology", ["Date", "Event", "Evidence status", "Sources"], record.document.chronology, (item) => [item.event_date, item.title, item.evidentiary_classification, (item.source_ids || []).join(", ")], "No chronology entries have been registered.");
  const claimsSection = researchCard((item) => item.text || item.id, record.document.claims, "No consequential claims have been entered.");
  const hypothesesSection = researchCard((item) => item.hypothesis || item.id, record.document.hypotheses, "No hypothesis has been assessed.");
  const authoritiesSection = researchCard((item) => item.name || item.id, record.document.legal_authorities, "No legal authority has been entered.");
  const recoverySection = researchCard((item) => item.name || item.id, record.document.recovery_mechanisms, "No recovery mechanism has been assessed.");
  const requirementsSection = researchCard((item) => item.requirement || item.id, record.document.evidence_requirements, "No evidence requirements have been registered.");
  const requestsSection = researchCard((item) => item.title || item.id, record.document.requests.map((item) => ({ ...item, status: item.submitted_at ? item.response_status || "submitted · status not updated" : "draft · not submitted" })), "No public-records requests have been registered. Drafts are not represented as submitted.");
  const responseSection = researchCard((item) => item.institution || item.id, record.document.responses, "No responses have been requested or received.");
  const updatesSection = researchCard((item) => item.date ? item.date + " · " + (item.what_changed || item.id) : item.what_changed || item.id, record.document.updates, "No material developments have been entered.");
  const library = el("div", null, "research-library");
  library.append(chronologySection);
  const claimsWrap = el("section", null, "research-subsection"); claimsWrap.append(el("h3", "Claims and counterevidence"), claimsSection); library.append(claimsWrap);
  const hypothesesWrap = el("section", null, "research-subsection"); hypothesesWrap.append(el("h3", "Competing explanations"), el("p", "Each explanation records support, contrary evidence, missing records, alternatives, and what would be required to reach a stronger conclusion."), hypothesesSection); library.append(hypothesesWrap);
  const authoritiesWrap = el("section", null, "research-subsection"); authoritiesWrap.append(el("h3", "Legal research library"), authoritiesSection); library.append(authoritiesWrap);
  const recoveryWrap = el("section", null, "research-subsection"); recoveryWrap.append(el("h3", "Financial recovery and accountability mechanisms"), recoverySection); library.append(recoveryWrap);
  const requirementsWrap = el("section", null, "research-subsection"); requirementsWrap.append(el("h3", "Outstanding evidence requirements"), requirementsSection); library.append(requirementsWrap);
  const requestsWrap = el("section", null, "research-subsection"); requestsWrap.append(el("h3", "Public-records request tracker"), requestsSection); library.append(requestsWrap);
  const responsesWrap = el("section", null, "research-subsection"); responsesWrap.append(el("h3", "Institutional responses and right of reply"), el("p", "No contact is made by this workspace. An absent response is never treated as evidence of misconduct."), responseSection); library.append(responsesWrap);
  const updatesWrap = el("section", null, "research-subsection"); updatesWrap.append(el("h3", "Research updates and corrections"), updatesSection); library.append(updatesWrap);
  const editor = document.createElement("details"); editor.className = "research-editor-details";
  editor.append(el("summary", "Edit structured record · save a new revision"));
  editor.append(el("p", "The form edits the private D1 record. Saving creates an immutable version snapshot and audit event. Publication status is fixed as unpublished."));
  const form = document.createElement("form"); form.className = "research-editor-form";
  const metadataFields = el("div", null, "research-editor-fields");
  const addInput = (labelText, name, value, type = "text") => {
    const label = el("label", labelText); const input = document.createElement("input"); input.name = name; input.type = type; input.value = value || ""; label.append(input); metadataFields.append(label);
  };
  const addSelect = (labelText, name, options, value) => {
    const label = el("label", labelText); const select = document.createElement("select"); select.name = name;
    options.forEach(([optionValue, optionLabel]) => { const option = el("option", optionLabel); option.value = optionValue; option.selected = optionValue === value; select.append(option); });
    label.append(select); metadataFields.append(label);
  };
  addInput("Title", "title", record.title); addInput("Subtitle", "subtitle", record.subtitle); addInput("Classification", "classification", record.classification); addInput("Jurisdiction", "jurisdiction", record.jurisdiction);
  addInput("Last material update", "last_material_update_at", record.last_material_update_at, "date"); addInput("Last verified", "last_verified_at", record.last_verified_at, "date"); addInput("Responsible editor", "responsible_editor", record.responsible_editor);
  addSelect("Research status", "research_status", [["in_progress", "In progress"], ["paused", "Paused"], ["complete", "Complete"]], record.research_status);
  addSelect("Editorial status", "editorial_status", [["draft", "Draft"], ["editorial_review_required", "Editorial review required"], ["editorial_review", "Editorial review"], ["legal_review", "Legal review"]], record.editorial_status);
  form.append(metadataFields);
  const introductionLabel = el("label", "Editorial opening");
  const introductionInput = document.createElement("textarea"); introductionInput.name = "introduction"; introductionInput.rows = 5; introductionInput.value = record.document.introduction; introductionLabel.append(introductionInput); form.append(introductionLabel);
  const sectionEditors = el("div", null, "research-section-editors");
  record.document.sections.forEach((section) => {
    const details = document.createElement("details"); details.className = "research-section-edit";
    details.append(el("summary", section.title));
    const statusLabel = el("label", "Section status"); const statusSelect = document.createElement("select"); statusSelect.name = "section-status:" + section.id;
    [["not_started", "Not started"], ["draft", "Draft"], ["reviewed", "Reviewed"], ["complete", "Complete"]].forEach(([value, label]) => { const option = el("option", label); option.value = value; option.selected = section.status === value; statusSelect.append(option); });
    statusLabel.append(statusSelect); details.append(statusLabel);
    const bodyLabel = el("label", "Section notes"); const bodyInput = document.createElement("textarea"); bodyInput.name = "section-body:" + section.id; bodyInput.rows = 7; bodyInput.value = section.body; bodyLabel.append(bodyInput); details.append(bodyLabel);
    sectionEditors.append(details);
  });
  form.append(sectionEditors);
  const advanced = document.createElement("details"); advanced.className = "research-advanced-json";
  advanced.append(el("summary", "Advanced: edit structured source, evidence, request, and ledger data"));
  advanced.append(el("p", "This contains the complete structured record. Evidence IDs, source references, cost fields, and request states are validated by the server when saved."));
  const documentLabel = el("label", "Complete record JSON");
  const documentInput = document.createElement("textarea"); documentInput.name = "document"; documentInput.spellcheck = false; documentInput.autocapitalize = "off"; documentInput.autocomplete = "off"; documentInput.value = JSON.stringify(record.document, null, 2); documentLabel.append(documentInput); advanced.append(documentLabel); form.append(advanced);
  let rawDocumentEdited = false; documentInput.addEventListener("input", () => { rawDocumentEdited = true; });
  const changeLabel = el("label", "Revision note"); const changeInput = document.createElement("textarea"); changeInput.name = "change_note"; changeInput.required = true; changeInput.maxLength = 2000; changeInput.rows = 3; changeLabel.append(changeInput); form.append(changeLabel);
  const save = el("button", "Save new revision"); save.type = "submit"; form.append(save);
  const saveStatus = el("p", null, "research-save-status"); saveStatus.setAttribute("role", "status"); saveStatus.setAttribute("aria-live", "polite"); form.append(saveStatus);
  form.addEventListener("submit", async (event) => {
    event.preventDefault(); save.disabled = true; saveStatus.textContent = "Validating and saving…";
    try {
      const values = new FormData(form);
      const documentValue = rawDocumentEdited ? JSON.parse(values.get("document")) : structuredClone(record.document);
      documentValue.introduction = values.get("introduction");
      documentValue.sections = documentValue.sections.map((section) => ({ ...section, status: values.get("section-status:" + section.id), body: values.get("section-body:" + section.id) }));
      const result = await api("/api/admin/research-records/" + encodeURIComponent(record.slug), { method: "PUT", body: JSON.stringify({ expected_version: record.version, metadata: Object.fromEntries(["title", "subtitle", "classification", "jurisdiction", "last_material_update_at", "last_verified_at", "responsible_editor", "research_status", "editorial_status"].map((key) => [key, values.get(key) || null])), document: documentValue, change_note: values.get("change_note") }) });
      renderResearchRecord(result.record);
    } catch (error) { saveStatus.textContent = error instanceof SyntaxError ? "Structured record JSON is invalid. Correct the JSON and try again." : error.message; save.disabled = false; }
  });
  editor.append(form);
  const history = el("section", null, "research-subsection research-history"); history.append(el("h3", "Version history"), el("p", "Loading revisions…"));
  researchRecordContent.append(metadata, metrics, view, toc, costs, sectionContent, evidenceSection, library, editor, history);
  renderEvidenceRegister(record.document, researchRecordContent);
  researchRecordContent.querySelector("#research-evidence-search").addEventListener("input", () => renderEvidenceRegister(record.document, researchRecordContent));
  researchRecordContent.querySelector("#research-evidence-filter").addEventListener("change", () => renderEvidenceRegister(record.document, researchRecordContent));
  api("/api/admin/research-records/" + encodeURIComponent(record.slug) + "/revisions").then((result) => {
    history.replaceChildren(el("h3", "Version history"));
    history.append(researchTable("Saved versions", ["Revision", "Saved", "Editor", "Change note"], result.revisions, (item) => [item.revision, date(item.created_at), item.created_by, item.change_note], "No saved versions."));
  }).catch((error) => history.append(el("p", "Version history unavailable: " + error.message)));
}
async function loadResearchRecord(slug) {
  researchRecordContent.replaceChildren();
  researchRecordStatus.textContent = slug ? "Loading private record…" : "Loading private record list…";
  try {
    const listing = await api("/api/admin/research-records");
    if (!listing.records.length) {
      researchRecordStatus.textContent = "No private research record has been initialized in this database.";
      const card = el("section", null, "panel research-create-panel");
      card.append(el("h3", "Create an unpublished Research Record"), el("p", "This stores record metadata and an empty section outline. It adds no findings, evidence files, submitted requests, or financial amounts."));
      const form = document.createElement("form"); form.className = "research-create-form";
      const fields = [["Record slug", "slug", "text"], ["Title", "title", "text"], ["Subtitle", "subtitle", "text"], ["Classification", "classification", "text"], ["Jurisdiction", "jurisdiction", "text"], ["Research initiation date", "research_initiated_at", "date"], ["Responsible editor", "responsible_editor", "text"]];
      fields.forEach(([labelText, name, type]) => { const label = el("label", labelText); const input = document.createElement("input"); input.name = name; input.type = type; input.required = name !== "responsible_editor"; if (name === "slug") input.pattern = "[a-z0-9]+(?:-[a-z0-9]+)*"; if (name === "research_initiated_at") input.max = new Date().toISOString().slice(0, 10); label.append(input); form.append(label); });
      const button = el("button", "Create unpublished record outline"); button.type = "submit"; form.append(button);
      const createStatus = el("p", null, "research-save-status"); createStatus.setAttribute("role", "status"); createStatus.setAttribute("aria-live", "polite"); form.append(createStatus);
      form.addEventListener("submit", async (event) => {
        event.preventDefault(); button.disabled = true; createStatus.textContent = "Creating protected record…";
        try {
          const values = Object.fromEntries(new FormData(form));
          const created = await api("/api/admin/research-records", { method: "POST", body: JSON.stringify(values) });
          renderResearchRecord(created.record);
        } catch (createError) { createStatus.textContent = createError.message; button.disabled = false; }
      });
      card.append(form); researchRecordContent.append(card); return;
    }
    const selected = listing.records.find((item) => item.slug === slug) || listing.records[0];
    const result = await api("/api/admin/research-records/" + encodeURIComponent(selected.slug));
    renderResearchRecord(result.record);
    if (listing.records.length > 1) {
      const picker = el("nav", null, "research-record-picker"); picker.setAttribute("aria-label", "Research records");
      listing.records.forEach((item) => { const button = el("button", item.title); button.type = "button"; button.setAttribute("aria-current", item.slug === selected.slug ? "true" : "false"); button.addEventListener("click", () => loadResearchRecord(item.slug)); picker.append(button); });
      researchRecordContent.prepend(picker);
    }
  } catch (error) {
    researchRecordStatus.textContent = "Research Record could not be loaded: " + error.message;
  }
}
function openResearchRecord() {
  show("research-record-view", "#research-record-heading");
  if (!researchRecordLoadStarted) loadResearchRecord();
}

watchdeskDry.addEventListener("click", () => runWatchdeskNow(true));
watchdeskLive.addEventListener("click", () => runWatchdeskNow(false));
discoverySearchForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = discoverySearchForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  const term = document.querySelector("#discovery-search-query").value.trim();
  discoverySearchStatus.textContent = "Searching bounded public metadata…";
  discoverySearchResults.replaceChildren();
  try {
    const result = await api("/api/admin/discovery/search?q=" + encodeURIComponent(term));
    discoverySearchStatus.textContent = result.results.length + " discovery leads. No source has been verified or enrolled for monitoring.";
    result.results.forEach((item) => {
      const card = el("article", null, "source-learning-card");
      card.append(el("strong", item.title), el("p", item.domain + (item.seen_at ? " · " + item.seen_at : "")), safeLink(item.url));
      const add = el("button", "Add URL to Story File");
      add.type = "button";
      add.addEventListener("click", async () => {
        add.disabled = true;
        try {
          const created = await api("/api/admin/intakes", { method: "POST", body: JSON.stringify({ submitted_url: item.url, submitter_note: "Editor selected this public-search discovery lead for ordinary intake. Search metadata is not evidence." }) });
          await loadDetail(created.intake.id, created.duplicate ? "Existing Story File opened; no duplicate intake created." : created.queued ? "Discovery URL saved and analysis queued." : created.message);
        } catch (error) { discoverySearchStatus.textContent = error.message; add.disabled = false; }
      });
      card.append(add); discoverySearchResults.append(card);
    });
  } catch (error) { discoverySearchStatus.textContent = error.message; }
  finally { submit.disabled = false; }
});
document.querySelector("#new-intake").addEventListener("click", () => show("new-view", "#new-heading"));
document.querySelector("#open-research-record").addEventListener("click", (event) => { event.preventDefault(); openResearchRecord(); });
document.querySelector("#open-research-record-mobile").addEventListener("click", openResearchRecord);
document.querySelectorAll(".back").forEach((button) => button.addEventListener("click", () => loadQueue().then(() => document.querySelector("#assignment-heading").focus()).catch((error) => { queueStatus.textContent = error.message; })));
document.querySelector("#queue-search").addEventListener("input", renderQueue);
document.querySelector("#origin-filter").addEventListener("change", renderQueue);
document.querySelector("#status-filter").addEventListener("change", () => loadQueue().catch((error) => { queueStatus.textContent = error.message; }));
document.querySelector("#new-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(event.currentTarget));
  const submit = event.currentTarget.querySelector("button");
  submit.disabled = true;
  try {
    const data = await api("/api/admin/intakes", { method: "POST", body: JSON.stringify(values) });
    await loadDetail(data.intake.id, data.queued ? "Intake saved and analysis queued." : data.message);
  } catch (error) { document.querySelector("#new-status").textContent = error.message; }
  finally { submit.disabled = false; }
});
try {
  const session = await api("/api/admin/session");
  document.querySelector("#actor").textContent = session.actor.email;
  await Promise.all([loadQueue(), loadWatchdeskStatus().catch((error) => { watchdeskStatus.textContent = error.message; }), loadWatchdeskSources().catch((error) => { watchdeskResult.textContent = error.message; })]);
} catch (error) {
  document.querySelector("#actor").textContent = "Authentication required";
  queueStatus.textContent = error.message;
  watchdeskStatus.textContent = "Authentication required";
}
