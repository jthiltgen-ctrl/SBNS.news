export const RESEARCH_SECTIONS = [
  ["overview", "Executive overview"],
  ["chronology", "Investigative chronology"],
  ["road-history", "The road and its history"],
  ["litigation", "The litigation"],
  ["authority-responsibility", "Governmental authority and professional responsibility"],
  ["professional-relationships", "Professional relationships and institutional safeguards"],
  ["public-cost-ledger", "Public Cost Ledger"],
  ["december-developments", "December 21–22 developments"],
  ["systemic-practice", "Isolated incident or systemic practice?"],
  ["administrative-transition", "Administrative transition and institutional continuity"],
  ["recovery-accountability", "Financial recovery and accountability mechanisms"],
  ["legal-library", "Legal research library"],
  ["records-requests", "Public-records request tracker"],
  ["evidence-library", "Evidence library"],
  ["claims-counterevidence", "Claims and counterevidence matrix"],
  ["responses-right-of-reply", "Institutional responses and right of reply"],
  ["updates-corrections", "Research updates and corrections"],
  ["methodology-safeguards", "Methodology, limitations and editorial safeguards"],
].map(([id, title]) => ({ id, title }));

const EMPTY_COLLECTIONS = ["sources", "chronology", "evidence", "claims", "hypotheses", "legal_authorities", "recovery_mechanisms", "evidence_requirements", "financial_transactions", "requests", "responses", "updates"];
const COLLECTION_FIELDS = {
  sources: ["id", "title", "issuing_entity", "document_date", "acquisition_date", "source_url", "classification", "page_references", "authenticity_limitations", "sha256", "related_claim_ids", "publication_eligibility", "exact_legal_proposition", "applicable_version", "factual_limitations", "subsequent_treatment", "relevance", "unresolved_interpretation", "notes"],
  chronology: ["id", "event_date", "date_precision", "title", "summary", "evidentiary_classification", "source_ids", "context"],
  evidence: ["id", "title", "issuing_entity", "document_date", "acquisition_date", "source_url", "classification", "page_references", "authenticity_limitations", "sha256", "related_claim_ids", "publication_eligibility", "notes"],
  claims: ["id", "text", "classification", "supporting_evidence_ids", "contradictory_evidence_ids", "first_classified_at", "revision_history", "notes"],
  hypotheses: ["id", "hypothesis", "supporting_evidence_ids", "contradictory_evidence_ids", "missing_records", "alternative_explanations", "status", "conditions_for_stronger_conclusion"],
  legal_authorities: ["id", "name", "authority_type", "citation", "source_url", "applicable_version", "exact_proposition", "factual_limitations", "subsequent_treatment", "investigative_relevance", "unresolved_interpretation", "status"],
  recovery_mechanisms: ["id", "name", "legal_basis", "eligible_claimant", "standing_and_authority", "potentially_responsible_party", "required_evidence", "immunity_and_coverage_limits", "deadlines", "recoverable_damages", "cost_benefit", "independent_counsel_needed", "evidentiary_status"],
  evidence_requirements: ["id", "requirement", "priority", "reason", "status", "related_claim_ids", "needed_to_resolve"],
  financial_transactions: ["id", "vendor", "invoice_or_claim_number", "date_incurred", "date_paid", "amount_invoiced", "amount_paid", "funding_source", "classification", "causation_assessment", "source_id", "page_reference", "confidence", "potential_recoverability", "duplicate_of"],
  requests: ["id", "title", "custodian", "investigative_purpose", "requested_records", "priority", "draft_status", "submitted_at", "acknowledgment", "fee_estimate", "response_status", "production_dates", "withholding_grounds", "follow_up", "evidence_ids", "outstanding_gaps"],
  responses: ["id", "institution", "question", "status", "request_submitted_at", "response_received_at", "response_summary", "evidence_ids", "notes"],
  updates: ["id", "date", "what_changed", "evidence_ids", "previous_understanding", "revised_understanding", "outstanding_uncertainty", "effect_on_prior_findings", "editorial_significance"],
};
const CLASSIFICATIONS = new Set(["verified_primary", "corroborated_independent", "attributed", "reasonable_inference", "disputed", "unverified", "contradicted"]);
const EVIDENCE_CLASSES = new Set(["primary_record", "secondary_reporting", "extracted_text", "analytical_derivative", "internal_memo"]);
const PUBLICATION_ELIGIBILITY = new Set(["not_assessed", "eligible_after_review", "restricted", "not_eligible"]);
const TRANSACTION_CLASSES = new Set(["corrective_legal", "reimbursement", "ordinary_cost_offset", "ordinary_legal", "other"]);
const CAUSATION_ASSESSMENTS = new Set(["supported", "partially_supported", "unverified", "contradicted"]);

export function initialResearchMetadata(input) {
  return {
    title: input.title,
    subtitle: input.subtitle,
    classification: input.classification,
    jurisdiction: input.jurisdiction,
    research_initiated_at: input.research_initiated_at,
    last_material_update_at: input.last_material_update_at || null,
    last_verified_at: input.last_verified_at || null,
    research_status: "in_progress",
    editorial_status: "editorial_review_required",
    publication_status: "unpublished",
    responsible_editor: input.responsible_editor || null,
  };
}

export function emptyResearchDocument() {
  return {
    schema_version: 1,
    introduction: "",
    sections: RESEARCH_SECTIONS.map((section) => ({ ...section, status: "not_started", body: "", source_ids: [] })),
    sources: [],
    chronology: [],
    evidence: [],
    claims: [],
    hypotheses: [],
    legal_authorities: [],
    recovery_mechanisms: [],
    evidence_requirements: [],
    financial_transactions: [],
    requests: [],
    responses: [],
    updates: [],
  };
}

function boundedText(value, max) {
  return value === undefined || value === null || (typeof value === "string" && value.length <= max);
}

function validStringList(value, maxItems = 100) {
  return Array.isArray(value) && value.length <= maxItems && value.every((item) => typeof item === "string" && item.length <= 300);
}

function validateCollection(name, rows) {
  if (!Array.isArray(rows) || rows.length > 500) return `${name} must be an array with at most 500 entries.`;
  const ids = new Set();
  for (const [index, row] of rows.entries()) {
    if (!row || typeof row !== "object" || Array.isArray(row)) return `${name}[${index}] must be an object.`;
    if (typeof row.id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(row.id)) return `${name}[${index}].id is invalid.`;
    if (ids.has(row.id)) return `${name} contains duplicate id ${row.id}.`;
    ids.add(row.id);
    if (Object.keys(row).some((key) => !COLLECTION_FIELDS[name].includes(key))) return `${name}[${index}] contains an unsupported field.`;
    for (const field of COLLECTION_FIELDS[name]) {
      const value = row[field];
      if (Array.isArray(value)) {
        if (!validStringList(value)) return `${name}[${index}].${field} must be a bounded list of text values.`;
      } else if (typeof value === "string") {
        if (value.length > 10_000) return `${name}[${index}].${field} is too long.`;
      } else if (typeof value === "number") {
        if (!Number.isFinite(value) || value < 0) return `${name}[${index}].${field} must be a non-negative number.`;
      } else if (value !== undefined && value !== null) {
        return `${name}[${index}].${field} must be text, a non-negative number, a list, or null.`;
      }
    }
    if (row.source_url && !/^https?:\/\//i.test(row.source_url)) return `${name}[${index}].source_url must be an HTTP or HTTPS URL.`;
    if (row.classification && name === "sources" && !EVIDENCE_CLASSES.has(row.classification)) return `sources[${index}].classification is invalid.`;
    if (row.classification && name === "evidence" && !EVIDENCE_CLASSES.has(row.classification)) return `evidence[${index}].classification is invalid.`;
    if (row.classification && name === "claims" && !CLASSIFICATIONS.has(row.classification)) return `claims[${index}].classification is invalid.`;
    if (row.evidentiary_classification && !CLASSIFICATIONS.has(row.evidentiary_classification)) return `chronology[${index}].evidentiary_classification is invalid.`;
    if (row.publication_eligibility && !PUBLICATION_ELIGIBILITY.has(row.publication_eligibility)) return `${name}[${index}].publication_eligibility is invalid.`;
    if (name === "hypotheses" && row.status && !new Set(["open", "supported", "contradicted", "not_assessed"]).has(row.status)) return `hypotheses[${index}].status is invalid.`;
    if (name === "financial_transactions" && row.classification && !TRANSACTION_CLASSES.has(row.classification)) return `financial_transactions[${index}].classification is invalid.`;
    if (name === "financial_transactions" && row.causation_assessment && !CAUSATION_ASSESSMENTS.has(row.causation_assessment)) return `financial_transactions[${index}].causation_assessment is invalid.`;
  }
  return null;
}

export function validateResearchDocument(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "The research record must be a JSON object.";
  if (value.schema_version !== 1) return "schema_version must be 1.";
  if (!boundedText(value.introduction, 30_000)) return "introduction must be text under 30,000 characters.";
  if (!Array.isArray(value.sections) || value.sections.length !== RESEARCH_SECTIONS.length) return "sections must contain the complete record outline.";
  for (const [index, expected] of RESEARCH_SECTIONS.entries()) {
    const section = value.sections[index];
    if (!section || section.id !== expected.id || section.title !== expected.title) return `sections[${index}] must be ${expected.id} in the defined order.`;
    if (!new Set(["not_started", "draft", "reviewed", "complete"]).has(section.status)) return `sections[${index}].status is invalid.`;
    if (!boundedText(section.body, 120_000) || !validStringList(section.source_ids)) return `sections[${index}] body or source_ids are invalid.`;
  }
  for (const name of EMPTY_COLLECTIONS) {
    const error = validateCollection(name, value[name]);
    if (error) return error;
  }
  const known = new Set(["schema_version", "introduction", "sections", ...EMPTY_COLLECTIONS]);
  if (Object.keys(value).some((key) => !known.has(key))) return "The research record contains an unsupported top-level field.";
  return null;
}

export function ledgerSummary(transactions) {
  const supported = (transactions || []).filter((item) => item && item.causation_assessment === "supported" && !item.duplicate_of && typeof item.amount_paid === "number");
  const corrective = supported.filter((item) => item.classification === "corrective_legal");
  const reimbursements = supported.filter((item) => item.classification === "reimbursement");
  const offsets = supported.filter((item) => item.classification === "ordinary_cost_offset");
  if (!corrective.length) return { established: false, gross: null, reimbursements: null, offsets: null, net: null };
  const sum = (items) => items.reduce((total, item) => total + item.amount_paid, 0);
  const gross = sum(corrective);
  const reimbursementTotal = sum(reimbursements);
  const offsetTotal = sum(offsets);
  return { established: true, gross, reimbursements: reimbursementTotal, offsets: offsetTotal, net: gross - reimbursementTotal - offsetTotal };
}
