// Stages belong to the business. It may rename them, so everything here works by kind and id, never by name.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';
import { startDatabase } from '../scripts/local-database.mjs';
import { checkStages, migrate } from '../scripts/migrate.mjs';
import { startingStages } from '../src/fields.js';
import { seal } from '../src/full-copy.js';
import { OTHER_BUSINESS, openApp } from './helpers.mjs';

let app, owner, staff;
beforeEach(async () => { app = await openApp(); ({ owner, staff } = app); });
afterEach(() => app.close());
const past = async (id) => (await owner.get(`/history?type=lead&id=${id}`)).body.items;
const move = (id, version, stage) => staff.patch(`/leads/${id}`, { version, changes: { stage_id: stage } });

test('the screens get the business and its stages, in order', async () => {
  const { account, stages } = (await staff.get('/me')).body;
  assert.deepEqual(account, { name: 'Made-Up Studio', color: 'blue' });
  assert.deepEqual(stages, [
    { id: 'stage-new', name: 'New', kind: 'open', color: 'blue', position: 1 },
    { id: 'stage-talking', name: 'Talking', kind: 'open', color: 'teal', position: 2 },
    { id: 'stage-proposal', name: 'Proposal', kind: 'open', color: 'amber', position: 3 },
    { id: 'stage-won', name: 'Won', kind: 'won', color: 'green', position: 4 },
    { id: 'stage-lost', name: 'Lost', kind: 'lost', color: 'gray', position: 5 },
  ]);
  assert.deepEqual(startingStages('a').map(({ id, account_id: _, ...stage }) => stage), stages.map(({ id, ...stage }) => stage), 'a new business starts with the same ones');
  const lead = (await staff.get('/leads')).body[0];
  assert.ok(lead.stage_id && !('stage' in lead));
});

test('with every stage renamed and in another order, everything still works', async () => {
  await app.db.query("UPDATE stages SET name = id"); // names can't repeat, not even halfway through a swap
  await app.db.query("UPDATE stages SET name = CASE id WHEN 'stage-won' THEN 'Booked' WHEN 'stage-lost' THEN 'Won' WHEN 'stage-new' THEN 'Lost' ELSE upper(id) END, position = 6 - position");
  const added = (await staff.post('/leads', { name: 'Plain' })).body;
  assert.equal(added.stage_id, 'stage-proposal', 'a new lead goes in the first open stage, not the first stage');
  assert.equal((await move('lead-5', 1, 'stage-lost')).body.made_client, null, 'called Won, but it is the lost one');
  assert.equal((await move('lead-5', 2, 'stage-won')).body.made_client, 'Jo Winters');
  const skip = await staff.post('/leads', { name: 'Skip', stage_id: 'stage-won' });
  assert.deepEqual([skip.status, /move it to Booked/.test(skip.body.error)], [400, true]);
  assert.equal((await staff.post('/leads', { name: 'Old one', stage_id: 'stage-lost' })).status, 200);
});

test('history keeps the name a stage had that day, and never the id', async () => {
  await move('lead-1', 1, 'stage-talking');
  await app.db.query("UPDATE stages SET name = 'Chatting' WHERE id = 'stage-talking'");
  await move('lead-1', 2, 'stage-lost');
  const lines = await past('lead-1');
  assert.deepEqual(lines.map((l) => [l.action, l.before, l.after]), [
    ['moved', { stage: 'Chatting' }, { stage: 'Lost' }], ['moved', { stage: 'New' }, { stage: 'Talking' }]]);
  const { id } = (await staff.post('/leads', { name: 'Fresh', stage_id: 'stage-proposal' })).body;
  assert.equal((await past(id))[0].after.stage, 'Proposal');
  assert.doesNotMatch(JSON.stringify(await past(id)), /stage_id|stage-/);
});

test('a stage that is not there, or belongs to another business, is refused', async () => {
  await app.db.query(OTHER_BUSINESS);
  for (const bad of ['nope', 'other-new', 'New', '', null, 5]) {
    assert.equal((await move('lead-1', 1, bad)).status, 400, String(bad));
    assert.equal((await staff.post('/leads', { name: 'A', stage_id: bad })).status, 400, String(bad));
  }
  assert.equal((await staff.post('/leads', { name: 'A', stage: 'New' })).status, 400, 'the old way is refused, not ignored');
  assert.equal((await owner.get('/leads')).body.find((l) => l.id === 'lead-1').version, 1);
  await assert.rejects(app.db.query("UPDATE leads SET stage_id = 'other-new' WHERE id = 'lead-1'"), /foreign key/, 'the database refuses it too');
});

test('the database keeps the stage rules', async () => {
  const add = (name, kind, color = 'blue') => app.db.query('INSERT INTO stages VALUES ($1, $2, $3, $4, $5, 9)', [crypto.randomUUID(), 'acct-demo', name, kind, color]);
  await assert.rejects(add('tALKING', 'open'), /stages_one_name/);
  await assert.rejects(add('Won again', 'won'), /stages_one_won_one_lost/);
  await assert.rejects(add('Lost again', 'lost'), /stages_one_won_one_lost/);
  await assert.rejects(add('Odd', 'maybe'), /check constraint/);
  await assert.rejects(add('Odd', 'open', '#ff0000'), /check constraint/);
  await assert.rejects(add('', 'open'), /check constraint/);
  await add('No-show', 'open', 'pink');

  await staff.post('/leads/lead-5/trash', { version: 1 }); // the only lead in Proposal
  await assert.rejects(app.db.query("DELETE FROM stages WHERE id = 'stage-proposal'"), /foreign key/, 'a lead in Trash still counts');
  await owner.post('/leads/lead-5/erase', { version: 2 });
  await app.db.query("DELETE FROM stages WHERE id = 'stage-proposal'");
  await checkStages(app.db);
});

test('a business can never be left without a won, a lost or an open stage', async () => {
  const empty = await startDatabase();
  try {
    await migrate(empty.db, 'practice');
    await empty.db.query("INSERT INTO accounts (id, name, created_at) VALUES ('a', 'A', 'x')");
    const all = startingStages('a');
    for (const kinds of [[], ['won', 'lost'], ['open', 'won'], ['open', 'lost']]) {
      for (const { id, name, kind, color, position } of all.filter((s) => kinds.includes(s.kind))) await empty.db.query('INSERT INTO stages VALUES ($1, $2, $3, $4, $5, $6)', [id, 'a', name, kind, color, position]);
      await assert.rejects(migrate(empty.db, 'practice'), /exactly one won stage/, `only ${kinds}`);
      await empty.db.query('DELETE FROM stages');
    }
  } finally { await empty.close(); }
});

test('the restore check refuses a copy whose stages are broken, in plain words', async () => {
  const copy = (await owner.post('/export', {})).body;
  assert.equal(copy.format, 'client-board-export-3');
  assert.equal(copy.counts.stages, 5);
  const folder = mkdtempSync(join(tmpdir(), 'client-board-'));
  try {
    copy.tables.stages = copy.tables.stages.filter((stage) => stage.id !== 'stage-lost');
    copy.tables.leads = copy.tables.leads.filter((lead) => lead.stage_id !== 'stage-lost');
    copy.counts.stages--;
    copy.counts.leads--;
    writeFileSync(join(folder, 'copy.json'), JSON.stringify(await seal(copy)));
    const run = spawnSync(process.execPath, ['scripts/restore-check.mjs', join(folder, 'copy.json')], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CLIENT_BOARD_BACKUPS: folder } });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /exactly one lost stage/);
    assert.doesNotMatch(run.stderr, /\n\s+at /);
  } finally { rmSync(folder, { recursive: true }); }
});
