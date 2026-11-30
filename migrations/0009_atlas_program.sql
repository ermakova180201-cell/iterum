-- Fictional ATLAS file viewer (requires the published, delivered, read email).
-- Deploy with Wrangler migrations; endpoints also create these tables lazily.
CREATE TABLE IF NOT EXISTS atlas_installs (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  letter_id TEXT NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  installed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id,case_id)
);
CREATE TABLE IF NOT EXISTS atlas_files (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  file_code TEXT NOT NULL,
  title TEXT NOT NULL,
  classification TEXT NOT NULL DEFAULT 'СЛУЖЕБНЫЙ',
  summary TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_published INTEGER NOT NULL DEFAULT 0 CHECK(is_published IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_atlas_files_visibility ON atlas_files(case_id,is_published,sort_order);
