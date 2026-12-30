CREATE TABLE content_brands (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  name TEXT NOT NULL,
  zone TEXT NOT NULL,
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (id, account_id)
);
ALTER TABLE content_brands ENABLE ROW LEVEL SECURITY;

CREATE TABLE content_profiles (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  brand_id TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('tiktok','instagram','x','threads','youtube','linkedin')),
  handle TEXT NOT NULL,
  display_name TEXT NOT NULL,
  weekly TEXT NOT NULL DEFAULT '[]',
  rule_version INTEGER NOT NULL DEFAULT 1,
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (id, account_id),
  UNIQUE (account_id, platform, handle),
  FOREIGN KEY (brand_id, account_id) REFERENCES content_brands (id, account_id) ON DELETE CASCADE
);
ALTER TABLE content_profiles ENABLE ROW LEVEL SECURITY;

CREATE TABLE content_files (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  brand_id TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes > 0),
  checksum TEXT NOT NULL,
  uploader_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (brand_id, account_id) REFERENCES content_brands (id, account_id) ON DELETE CASCADE
);
ALTER TABLE content_files ENABLE ROW LEVEL SECURITY;

CREATE TABLE content_posts (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  profile_id TEXT NOT NULL,
  batch TEXT NOT NULL,
  request_id TEXT,
  author_id TEXT NOT NULL,
  agent TEXT,
  caption TEXT NOT NULL DEFAULT '',
  media TEXT NOT NULL DEFAULT '[]',
  options TEXT NOT NULL DEFAULT '{}',
  proposed_at TEXT,
  time_source TEXT,
  rule_version INTEGER,
  submitted_at TEXT,
  state TEXT NOT NULL CHECK (state IN ('draft','review','rejected','scheduled','posted')),
  reason TEXT NOT NULL DEFAULT '',
  approver_id TEXT,
  approved_at TEXT,
  slot_at TEXT,
  posted_at TEXT,
  live_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (account_id, request_id),
  UNIQUE (account_id, batch, profile_id),
  CHECK ((state = 'scheduled') = (slot_at IS NOT NULL)),
  UNIQUE (account_id, profile_id, slot_at),
  FOREIGN KEY (profile_id, account_id) REFERENCES content_profiles (id, account_id) ON DELETE CASCADE
);
ALTER TABLE content_posts ENABLE ROW LEVEL SECURITY;
