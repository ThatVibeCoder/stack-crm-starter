-- A database as it was after 0001_start.sql, with people in it. Every later database change is tried on this one.
-- Never edit it to suit a new change: the point is that real databases already look like this.
INSERT INTO accounts (id, name, created_at) VALUES ('acct-demo', 'Made-Up Studio', '2026-01-05T15:00:00.000Z');

INSERT INTO team (id, account_id, email, name, role, active, created_at, updated_at) VALUES
  ('team-olive', 'acct-demo', 'olive@example.com', 'Olive Owner', 'owner', 1, '2026-01-05T15:00:00.000Z', '2026-01-05T15:00:00.000Z'),
  ('team-sam', 'acct-demo', 'sam@example.com', 'Sam Staff', 'member', 1, '2026-01-05T15:00:00.000Z', '2026-01-05T15:00:00.000Z');

INSERT INTO stages (id, account_id, name, kind, color, position) VALUES
  ('stage-new', 'acct-demo', 'New', 'open', 'blue', 1),
  ('stage-talking', 'acct-demo', 'Talking', 'open', 'teal', 2),
  ('stage-proposal', 'acct-demo', 'Proposal', 'open', 'amber', 3),
  ('stage-won', 'acct-demo', 'Won', 'won', 'green', 4),
  ('stage-lost', 'acct-demo', 'Lost', 'lost', 'gray', 5);

INSERT INTO clients (id, account_id, name, business, email, phone, website, service, status, start_date, renewal_date, staff_notes, created_at, updated_at) VALUES
  ('client-1', 'acct-demo', 'Ada Lark', 'Lark & Lens', 'ada@example.com', '555-0101', 'https://larkandlens.example', 'Website care', 'Active', '2026-02-01', '2027-02-01', 'Likes a call before any big change.', '2026-02-01T15:00:00.000Z', '2026-02-01T15:00:00.000Z'),
  ('client-2', 'acct-demo', 'Ben Moss', 'Moss Family Photos', 'ben@example.com', '555-0102', 'https://mossfamily.example', 'Monthly SEO', 'Active', '2026-04-15', '2027-04-15', '', '2026-04-15T15:00:00.000Z', '2026-04-15T15:00:00.000Z'),
  ('client-3', 'acct-demo', 'Cleo Park', 'Parkside Portraits', 'cleo@example.com', '555-0103', '', 'New website', 'Paused', '2026-06-10', '', 'Back in the spring.', '2026-06-10T15:00:00.000Z', '2026-06-10T15:00:00.000Z'),
  ('client-4', 'acct-demo', 'Dev Hart', 'Hart Weddings', 'dev@example.com', '555-0104', 'https://hartweddings.example', 'Monthly SEO', 'Active', '2026-08-01', '2027-01-31', '', '2026-08-01T15:00:00.000Z', '2026-08-01T15:00:00.000Z'),
  ('client-5', 'acct-demo', 'Elle Quinn', 'Quinn Newborn Studio', 'elle@example.com', '', '', 'Website care', 'Past', '2025-03-01', '', 'Finished on good terms.', '2026-01-05T15:00:00.000Z', '2026-09-01T15:00:00.000Z');

INSERT INTO leads (id, account_id, client_id, name, email, source, stage_id, position, value, next_step, next_step_date, staff_notes, created_at, updated_at) VALUES
  ('lead-1', 'acct-demo', NULL, 'Finn Abbott', 'finn@example.com', 'Instagram', 'stage-new', 1024, 1800, 'Reply with two call times', '2027-01-05', '', '2026-12-20T15:00:00.000Z', '2026-12-20T15:00:00.000Z'),
  ('lead-2', 'acct-demo', NULL, 'Gia Romero', 'gia@example.com', 'Referral', 'stage-new', 2048, 3200, '', '', 'Found us through Ada.', '2026-12-21T15:00:00.000Z', '2026-12-21T15:00:00.000Z'),
  ('lead-3', 'acct-demo', NULL, 'Hugo Dale', 'hugo@example.com', 'Website form', 'stage-talking', 1024, 2400, 'Look over the old site', '2027-01-04', '', '2026-12-12T15:00:00.000Z', '2026-12-12T15:00:00.000Z'),
  ('lead-4', 'acct-demo', NULL, 'Ines Fall', 'ines@example.com', 'Workshop', 'stage-talking', 2048, 950, '', '', '', '2026-12-14T15:00:00.000Z', '2026-12-14T15:00:00.000Z'),
  ('lead-5', 'acct-demo', NULL, 'Jo Winters', 'jo@example.com', 'Referral', 'stage-proposal', 1024, 4800, 'Check in on the proposal', '2026-12-30', '', '2026-12-02T15:00:00.000Z', '2026-12-02T15:00:00.000Z'),
  ('lead-6', 'acct-demo', 'client-4', 'Dev Hart', 'dev@example.com', 'Instagram', 'stage-won', 1024, 6000, '', '', '', '2026-07-02T15:00:00.000Z', '2026-08-01T15:00:00.000Z'),
  ('lead-7', 'acct-demo', NULL, 'Kit Sorrel', 'kit@example.com', 'Website form', 'stage-lost', 1024, 1200, '', '', 'Went with a friend. Ask again next year.', '2026-10-02T15:00:00.000Z', '2026-11-01T15:00:00.000Z');

INSERT INTO leads (id, account_id, name, email, stage_id, position, value, staff_notes, created_at, updated_at, deleted_at, deleted_by)
  SELECT 'many-' || n, 'acct-demo', 'Lead ' || n, 'lead' || n || '@example.com', (ARRAY['stage-new', 'stage-talking', 'stage-proposal', 'stage-lost'])[1 + n % 4],
    4096 + n * 1024, n + 0.29, 'Note ' || n, '2026-11-01T15:00:00.000Z', '2026-11-01T15:00:00.000Z',
    CASE WHEN n % 10 = 0 THEN '2026-12-01T15:00:00.000Z' END, CASE WHEN n % 10 = 0 THEN 'Sam Staff' END
  FROM generate_series(1, 500) AS n;
INSERT INTO clients (id, account_id, name, created_at, updated_at, deleted_at, deleted_by) VALUES
  ('client-gone', 'acct-demo', 'Gus Trashed', '2026-11-01T15:00:00.000Z', '2026-12-01T15:00:00.000Z', '2026-12-01T15:00:00.000Z', 'Sam Staff');
INSERT INTO activity (account_id, client_id, actor_id, actor_name, action, record_type, record_id, record_name, before, after, created_at) VALUES
  ('acct-demo', NULL, 'team-sam', 'Sam Staff', 'moved', 'lead', 'lead-3', 'Hugo Dale', '{"stage":"New"}', '{"stage":"Talking"}', '2026-12-12T16:00:00.000Z');
