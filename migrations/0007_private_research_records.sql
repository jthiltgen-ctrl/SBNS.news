PRAGMA foreign_keys = ON;

CREATE TABLE research_records (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL,
  classification TEXT NOT NULL,
  jurisdiction TEXT NOT NULL,
  research_initiated_at TEXT NOT NULL,
  last_material_update_at TEXT,
  last_verified_at TEXT,
  research_status TEXT NOT NULL CHECK (research_status IN ('in_progress', 'paused', 'complete')),
  editorial_status TEXT NOT NULL CHECK (editorial_status IN ('draft', 'editorial_review_required', 'editorial_review', 'legal_review')),
  publication_status TEXT NOT NULL DEFAULT 'unpublished' CHECK (publication_status = 'unpublished'),
  responsible_editor TEXT,
  version INTEGER NOT NULL CHECK (version >= 1),
  document_json TEXT NOT NULL CHECK (json_valid(document_json) AND json_type(document_json) = 'object'),
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);

CREATE TABLE research_record_revisions (
  id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  metadata_json TEXT NOT NULL CHECK (json_valid(metadata_json) AND json_type(metadata_json) = 'object'),
  document_json TEXT NOT NULL CHECK (json_valid(document_json) AND json_type(document_json) = 'object'),
  change_note TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  UNIQUE (record_id, revision),
  FOREIGN KEY (record_id) REFERENCES research_records(id) ON DELETE RESTRICT
);

CREATE INDEX idx_research_record_revisions_record_revision
  ON research_record_revisions(record_id, revision DESC);

CREATE INDEX idx_research_records_editorial_status
  ON research_records(editorial_status, updated_at DESC);

CREATE TRIGGER research_record_revisions_no_update
  BEFORE UPDATE ON research_record_revisions
  BEGIN SELECT RAISE(ABORT, 'research record revisions are immutable'); END;

CREATE TRIGGER research_record_revisions_no_delete
  BEFORE DELETE ON research_record_revisions
  BEGIN SELECT RAISE(ABORT, 'research record revisions are immutable'); END;

UPDATE sbns_meta SET value = '7' WHERE key = 'schema_version' AND value = '6';
