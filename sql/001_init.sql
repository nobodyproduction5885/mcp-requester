CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL
) STRICT;
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE projects (
  project_id TEXT PRIMARY KEY CHECK(length(project_id) BETWEEN 1 AND 63),
  display_name TEXT NOT NULL CHECK(length(display_name) BETWEEN 1 AND 160),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL
) STRICT;
CREATE TABLE principals (
  principal_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('project','owner','admin')),
  project_id TEXT REFERENCES projects(project_id),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  credential_salt TEXT NOT NULL, credential_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK((kind = 'project' AND project_id IS NOT NULL) OR (kind != 'project' AND project_id IS NULL))
) STRICT;
CREATE TABLE requests (
  request_id TEXT PRIMARY KEY,
  origin_project_id TEXT NOT NULL REFERENCES projects(project_id),
  target_project_id TEXT NOT NULL REFERENCES projects(project_id),
  created_at TEXT NOT NULL,
  CHECK(origin_project_id != target_project_id)
) STRICT;
CREATE INDEX requests_origin ON requests(origin_project_id, request_id);
CREATE INDEX requests_target ON requests(target_project_id, request_id);
CREATE TABLE request_revisions (
  request_id TEXT NOT NULL REFERENCES requests(request_id), revision INTEGER NOT NULL CHECK(revision > 0),
  subject TEXT NOT NULL CHECK(length(subject) BETWEEN 1 AND 160),
  body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 6000),
  urgency TEXT NOT NULL CHECK(urgency IN ('normal','high','blocking')),
  refs_json TEXT NOT NULL CHECK(json_valid(refs_json) AND json_type(refs_json) = 'array' AND json_array_length(refs_json) <= 8),
  recorded_at TEXT NOT NULL, author_principal_id TEXT NOT NULL REFERENCES principals(principal_id),
  acting_project_id TEXT NOT NULL REFERENCES projects(project_id),
  PRIMARY KEY(request_id, revision)
) STRICT;
CREATE TABLE response_revisions (
  request_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision > 0), request_revision INTEGER NOT NULL,
  disposition TEXT NOT NULL CHECK(disposition IN ('needs_info','accepted','answered','alternative','declined')),
  body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 6000),
  refs_json TEXT NOT NULL CHECK(json_valid(refs_json) AND json_type(refs_json) = 'array' AND json_array_length(refs_json) <= 8),
  recorded_at TEXT NOT NULL, author_principal_id TEXT NOT NULL REFERENCES principals(principal_id),
  acting_project_id TEXT NOT NULL REFERENCES projects(project_id),
  PRIMARY KEY(request_id, revision),
  FOREIGN KEY(request_id, request_revision) REFERENCES request_revisions(request_id, revision)
) STRICT;
CREATE TABLE report_revisions (
  request_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision > 0), response_revision INTEGER NOT NULL,
  outcome TEXT NOT NULL CHECK(outcome IN ('helped','partly_helped','did_not_help','not_used','obsolete')),
  body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 6000),
  refs_json TEXT NOT NULL CHECK(json_valid(refs_json) AND json_type(refs_json) = 'array' AND json_array_length(refs_json) <= 8),
  recorded_at TEXT NOT NULL, author_principal_id TEXT NOT NULL REFERENCES principals(principal_id),
  acting_project_id TEXT NOT NULL REFERENCES projects(project_id),
  PRIMARY KEY(request_id, revision),
  FOREIGN KEY(request_id, response_revision) REFERENCES response_revisions(request_id, revision)
) STRICT;
CREATE TABLE change_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects(project_id),
  request_id TEXT NOT NULL REFERENCES requests(request_id),
  kind TEXT NOT NULL CHECK(kind IN ('request','response','report')),
  object_revision INTEGER NOT NULL CHECK(object_revision > 0), recorded_at TEXT NOT NULL,
  UNIQUE(request_id, kind, object_revision)
) STRICT;
CREATE INDEX events_recipient ON change_events(project_id, seq);
CREATE INDEX events_object ON change_events(request_id, kind, object_revision, seq);
CREATE TABLE idempotency_receipts (
  principal_id TEXT NOT NULL REFERENCES principals(principal_id), operation TEXT NOT NULL CHECK(operation IN ('request','respond','report')),
  idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 1 AND 128),
  payload_sha256 TEXT NOT NULL, request_id TEXT NOT NULL REFERENCES requests(request_id),
  result_revision INTEGER NOT NULL, result_json TEXT NOT NULL CHECK(json_valid(result_json)), recorded_at TEXT NOT NULL,
  PRIMARY KEY(principal_id, operation, idempotency_key)
) STRICT;

-- Enforce contiguous, append-only histories even when a future caller makes a mistake.
CREATE TRIGGER request_revision_sequence BEFORE INSERT ON request_revisions
WHEN NEW.revision != COALESCE((SELECT MAX(revision) + 1 FROM request_revisions WHERE request_id = NEW.request_id), 1)
BEGIN SELECT RAISE(ABORT, 'noncontiguous request revision'); END;
CREATE TRIGGER response_revision_sequence BEFORE INSERT ON response_revisions
WHEN NEW.revision != COALESCE((SELECT MAX(revision) + 1 FROM response_revisions WHERE request_id = NEW.request_id), 1)
BEGIN SELECT RAISE(ABORT, 'noncontiguous response revision'); END;
CREATE TRIGGER report_revision_sequence BEFORE INSERT ON report_revisions
WHEN NEW.revision != COALESCE((SELECT MAX(revision) + 1 FROM report_revisions WHERE request_id = NEW.request_id), 1)
BEGIN SELECT RAISE(ABORT, 'noncontiguous report revision'); END;
CREATE TRIGGER request_origin BEFORE INSERT ON request_revisions
WHEN NEW.acting_project_id != (SELECT origin_project_id FROM requests WHERE request_id = NEW.request_id)
BEGIN SELECT RAISE(ABORT, 'incorrect request author'); END;
CREATE TRIGGER response_target BEFORE INSERT ON response_revisions
WHEN NEW.acting_project_id != (SELECT target_project_id FROM requests WHERE request_id = NEW.request_id)
BEGIN SELECT RAISE(ABORT, 'incorrect response author'); END;
CREATE TRIGGER report_origin BEFORE INSERT ON report_revisions
WHEN NEW.acting_project_id != (SELECT origin_project_id FROM requests WHERE request_id = NEW.request_id)
BEGIN SELECT RAISE(ABORT, 'incorrect report author'); END;
CREATE TRIGGER response_current_parent BEFORE INSERT ON response_revisions
WHEN NEW.request_revision != (SELECT MAX(revision) FROM request_revisions WHERE request_id = NEW.request_id)
BEGIN SELECT RAISE(ABORT, 'stale request parent'); END;
CREATE TRIGGER report_current_parent BEFORE INSERT ON report_revisions
WHEN NEW.response_revision != (SELECT MAX(revision) FROM response_revisions WHERE request_id = NEW.request_id)
  OR NOT EXISTS (SELECT 1 FROM response_revisions r WHERE r.request_id = NEW.request_id AND r.revision = NEW.response_revision
    AND r.request_revision = (SELECT MAX(revision) FROM request_revisions WHERE request_id = NEW.request_id)
    AND r.disposition IN ('answered','alternative'))
BEGIN SELECT RAISE(ABORT, 'response not reportable'); END;
CREATE TRIGGER request_immutable BEFORE UPDATE ON requests BEGIN SELECT RAISE(ABORT, 'immutable request'); END;
CREATE TRIGGER request_no_delete BEFORE DELETE ON requests BEGIN SELECT RAISE(ABORT, 'immutable request'); END;
CREATE TRIGGER request_revision_immutable BEFORE UPDATE ON request_revisions BEGIN SELECT RAISE(ABORT, 'immutable revision'); END;
CREATE TRIGGER request_revision_no_delete BEFORE DELETE ON request_revisions BEGIN SELECT RAISE(ABORT, 'immutable revision'); END;
CREATE TRIGGER response_revision_immutable BEFORE UPDATE ON response_revisions BEGIN SELECT RAISE(ABORT, 'immutable revision'); END;
CREATE TRIGGER response_revision_no_delete BEFORE DELETE ON response_revisions BEGIN SELECT RAISE(ABORT, 'immutable revision'); END;
CREATE TRIGGER report_revision_immutable BEFORE UPDATE ON report_revisions BEGIN SELECT RAISE(ABORT, 'immutable revision'); END;
CREATE TRIGGER report_revision_no_delete BEFORE DELETE ON report_revisions BEGIN SELECT RAISE(ABORT, 'immutable revision'); END;
CREATE TRIGGER event_immutable BEFORE UPDATE ON change_events BEGIN SELECT RAISE(ABORT, 'immutable event'); END;
CREATE TRIGGER event_no_delete BEFORE DELETE ON change_events BEGIN SELECT RAISE(ABORT, 'immutable event'); END;
CREATE TRIGGER receipt_immutable BEFORE UPDATE ON idempotency_receipts BEGIN SELECT RAISE(ABORT, 'immutable receipt'); END;
CREATE TRIGGER receipt_no_delete BEFORE DELETE ON idempotency_receipts BEGIN SELECT RAISE(ABORT, 'immutable receipt'); END;
