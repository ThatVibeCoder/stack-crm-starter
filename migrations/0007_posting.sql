ALTER TABLE content_posts ADD COLUMN delivery TEXT NOT NULL DEFAULT '',
  ADD COLUMN restored BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN hand_only BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE content_connections (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  service TEXT NOT NULL DEFAULT '',
  generation TEXT NOT NULL DEFAULT '',
  revision TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  links TEXT NOT NULL DEFAULT '{}',
  challenge TEXT,
  operator_id TEXT,
  expires TEXT,
  site TEXT,
  ready BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (account_id)
);
ALTER TABLE content_connections ENABLE ROW LEVEL SECURITY;

-- The card ID is the primary key. A claim survives a lost reply and a disconnect.
CREATE TABLE content_receipts (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  service TEXT NOT NULL,
  generation TEXT NOT NULL,
  destination TEXT NOT NULL,
  submission TEXT,
  last_check TEXT,
  UNIQUE (account_id, service, submission)
);
ALTER TABLE content_receipts ENABLE ROW LEVEL SECURITY;
