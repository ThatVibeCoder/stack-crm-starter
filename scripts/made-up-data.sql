-- Made-up people for your own computer and the automatic tests. Nobody here is real.
INSERT INTO accounts (id, name, created_at) VALUES ('acct-demo', 'Made-Up Studio', '2026-01-05T15:00:00.000Z');

INSERT INTO team (id, account_id, email, name, role, active, created_at, updated_at) VALUES
  ('team-olive', 'acct-demo', 'olive@example.com', 'Olive Owner', 'owner', 1, '2026-01-05T15:00:00.000Z', '2026-01-05T15:00:00.000Z'),
  ('team-sam', 'acct-demo', 'sam@example.com', 'Sam Staff', 'member', 1, '2026-01-05T15:00:00.000Z', '2026-01-05T15:00:00.000Z');

INSERT INTO clients (id, account_id, name, business, email, phone, website, service, status, start_date, renewal_date, staff_notes, created_at, updated_at) VALUES
  ('client-1', 'acct-demo', 'Ada Lark', 'Lark & Lens', 'ada@example.com', '555-0101', 'https://larkandlens.example', 'Website care', 'Active', '2026-02-01', '2027-02-01', 'Likes a call before any big change.', '2026-02-01T15:00:00.000Z', '2026-02-01T15:00:00.000Z'),
  ('client-2', 'acct-demo', 'Ben Moss', 'Moss Family Photos', 'ben@example.com', '555-0102', 'https://mossfamily.example', 'Monthly SEO', 'Active', '2026-04-15', '2027-04-15', '', '2026-04-15T15:00:00.000Z', '2026-04-15T15:00:00.000Z'),
  ('client-3', 'acct-demo', 'Cleo Park', 'Parkside Portraits', 'cleo@example.com', '555-0103', '', 'New website', 'Paused', '2026-06-10', '', 'Back in the spring.', '2026-06-10T15:00:00.000Z', '2026-06-10T15:00:00.000Z'),
  ('client-4', 'acct-demo', 'Dev Hart', 'Hart Weddings', 'dev@example.com', '555-0104', 'https://hartweddings.example', 'Monthly SEO', 'Active', '2026-08-01', '2027-01-31', '', '2026-08-01T15:00:00.000Z', '2026-08-01T15:00:00.000Z'),
  ('client-5', 'acct-demo', 'Elle Quinn', 'Quinn Newborn Studio', 'elle@example.com', '', '', 'Website care', 'Past', '2025-03-01', '', 'Finished on good terms.', '2026-01-05T15:00:00.000Z', '2026-09-01T15:00:00.000Z');

INSERT INTO leads (id, account_id, client_id, name, email, source, stage, position, value, next_step, next_step_date, staff_notes, created_at, updated_at) VALUES
  ('lead-1', 'acct-demo', NULL, 'Finn Abbott', 'finn@example.com', 'Instagram', 'New', 1024, 1800, 'Reply with two call times', '2027-01-05', '', '2026-12-20T15:00:00.000Z', '2026-12-20T15:00:00.000Z'),
  ('lead-2', 'acct-demo', NULL, 'Gia Romero', 'gia@example.com', 'Referral', 'New', 2048, 3200, '', '', 'Found us through Ada.', '2026-12-21T15:00:00.000Z', '2026-12-21T15:00:00.000Z'),
  ('lead-3', 'acct-demo', NULL, 'Hugo Dale', 'hugo@example.com', 'Website form', 'Talking', 1024, 2400, 'Look over the old site', '2027-01-04', '', '2026-12-12T15:00:00.000Z', '2026-12-12T15:00:00.000Z'),
  ('lead-4', 'acct-demo', NULL, 'Ines Fall', 'ines@example.com', 'Workshop', 'Talking', 2048, 950, '', '', '', '2026-12-14T15:00:00.000Z', '2026-12-14T15:00:00.000Z'),
  ('lead-5', 'acct-demo', NULL, 'Jo Winters', 'jo@example.com', 'Referral', 'Proposal', 1024, 4800, 'Check in on the proposal', '2026-12-30', '', '2026-12-02T15:00:00.000Z', '2026-12-02T15:00:00.000Z'),
  ('lead-6', 'acct-demo', 'client-4', 'Dev Hart', 'dev@example.com', 'Instagram', 'Won', 1024, 6000, '', '', '', '2026-07-02T15:00:00.000Z', '2026-08-01T15:00:00.000Z'),
  ('lead-7', 'acct-demo', NULL, 'Kit Sorrel', 'kit@example.com', 'Website form', 'Lost', 1024, 1200, '', '', 'Went with a friend. Ask again next year.', '2026-10-02T15:00:00.000Z', '2026-11-01T15:00:00.000Z');
