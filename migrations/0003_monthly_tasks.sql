-- Monthly work: the plans a business offers, the months each client has had, and the tasks in them.
-- Staff only, every table here. The rules are in src/months.js, and all saving is in src/data.js.

CREATE TABLE plans (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  name TEXT NOT NULL CHECK (name <> ''),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)), -- off: nobody new can be put on it
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, account_id)
);
CREATE INDEX plans_by_account ON plans (account_id);

CREATE TABLE plan_items (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  plan_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (name <> ''),
  monthly INTEGER NOT NULL CHECK (monthly > 0), -- how many a month
  position INTEGER NOT NULL,
  FOREIGN KEY (plan_id, account_id) REFERENCES plans (id, account_id) ON DELETE CASCADE
);
CREATE INDEX plan_items_by_plan ON plan_items (plan_id);

-- One row for each month of a client's own, counted from their start date. The plan's name is copied in, so changing the
-- plan later can't rewrite what an old month was.
CREATE TABLE months (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  client_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  starts_on TEXT NOT NULL,
  ends_on TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('full', 'part', 'paused', 'not recorded')),
  plan_name TEXT NOT NULL,
  touched INTEGER NOT NULL DEFAULT 0 CHECK (touched IN (0, 1)), -- 1 once anyone ticks, adds or removes a task: then it is never rebuilt
  set_up_on TEXT NOT NULL DEFAULT '', -- the day a client was put on a plan, or came back, partway through this month
  UNIQUE (id, client_id, account_id),
  UNIQUE (client_id, starts_on), -- so two people opening the same month at once can't make two
  FOREIGN KEY (client_id, account_id) REFERENCES clients (id, account_id) ON DELETE CASCADE
);
CREATE INDEX months_by_account ON months (account_id);

CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  client_id TEXT NOT NULL,
  month_id TEXT NOT NULL,
  item TEXT NOT NULL DEFAULT '', -- what the plan calls it, copied. Empty for one somebody added
  name TEXT NOT NULL CHECK (name <> ''),
  position INTEGER NOT NULL,
  done_on TEXT NOT NULL DEFAULT '',
  done_by TEXT NOT NULL DEFAULT '',
  removed INTEGER NOT NULL DEFAULT 0 CHECK (removed IN (0, 1)), -- kept, so it can be put back
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (month_id, client_id, account_id) REFERENCES months (id, client_id, account_id) ON DELETE CASCADE
);
CREATE INDEX tasks_by_month ON tasks (month_id);
CREATE INDEX tasks_by_client ON tasks (client_id);
CREATE INDEX tasks_by_account ON tasks (account_id);

-- Empty means none. The app checks that the plan and the teammate are this business's own before it saves one.
ALTER TABLE clients
  ADD COLUMN plan_id TEXT NOT NULL DEFAULT '',
  ADD COLUMN looked_after_by TEXT NOT NULL DEFAULT '',
  ADD COLUMN end_date TEXT NOT NULL DEFAULT '';

ALTER TABLE plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE plan_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE months ENABLE ROW LEVEL SECURITY;
ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
