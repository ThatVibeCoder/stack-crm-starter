-- What to do next for a client, and by when. The same two as on a lead, and both can be empty.
-- Staff only: never show to a client.
ALTER TABLE clients ADD COLUMN next_step TEXT NOT NULL DEFAULT '';
ALTER TABLE clients ADD COLUMN next_step_date TEXT NOT NULL DEFAULT '';
-- A lead's phone. It goes to the client when the lead is won.
ALTER TABLE leads ADD COLUMN phone TEXT NOT NULL DEFAULT '';
