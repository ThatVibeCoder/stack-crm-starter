// People saving at the same moment, each on their own connection.
//
// `npm test` runs these on this computer's database, which only takes one caller at a time. That proves the rules
// but not the lock. `npm run test:server` runs the same file on a real Postgres server, where they truly overlap.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import { ROOT } from '../scripts/lib.mjs';
import { copyOf, migrate } from '../scripts/migrate.mjs';
import { openData } from '../src/data.js';
import { openDatabase } from '../src/db.js';
import { TABLES } from '../src/fields.js';
import { Refusal } from '../src/refusal.js';
import { newDatabase } from './helpers.mjs';

const server = process.env.TEST_DATABASE_URL;
const PEOPLE = 8;
const ROUNDS = Number(process.env.TRASH_ROUNDS ?? 5);
const race = (name, run) => test(server ? name : `${name} [took turns: test:server must prove it]`, run);

let url, db, stop;
const people = [];
before(async () => {
  if (server) {
    url = server;
    db = openDatabase(url);
    if (await copyOf(db) || (await db.query("SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' LIMIT 1")).rows.length) {
      await db.close();
      throw new Error('That database is not empty. These tests wipe what they use, so give them a new, empty one.');
    }
    stop = async () => {
      await db.query(`DROP TABLE ${TABLES.join(', ')}, this_copy, schema_changes`);
      await db.close();
    };
    await migrate(db, 'practice');
  } else {
    const local = await newDatabase('practice');
    ({ url, db } = local);
    stop = local.close;
  }
  for (let i = 0; i < PEOPLE; i++) people.push(openDatabase(url));
  await Promise.all(people.map((p) => p.query('SELECT 1'))); // everyone is connected before the start
});
// Every test starts with its own people and leads, so one that fails can't make the next ones fail too.
beforeEach(async () => {
  await db.query(`TRUNCATE ${TABLES.join(', ')}`);
  await db.query(readFileSync(`${ROOT}scripts/made-up-data.sql`, 'utf8'));
  await db.query("INSERT INTO team (id, account_id, email, name, role, created_at, updated_at) VALUES ('team-uma', 'acct-demo', 'uma@example.com', 'Uma Two', 'owner', 'x', 'x')");
});
after(async () => { await Promise.all(people.map((p) => p.close())); await stop?.(); });

const as = (i, who = 'olive') => openData(people[i], `${who}@example.com`, 'practice');
const rows = async (text, ...values) => (await db.query(text, values)).rows;
const leadNow = async (id) => (await rows('SELECT * FROM leads WHERE id = $1', id))[0];
// Everyone at once. Anything that isn't a polite refusal is a real fault.
async function together(jobs) {
  const done = await Promise.allSettled(jobs.map((job) => job()));
  for (const { reason } of done) if (reason && !(reason instanceof Refusal)) throw reason;
  return { won: done.filter((d) => d.status === 'fulfilled').map((d) => d.value), refused: done.filter((d) => d.reason).map((d) => d.reason) };
}
const everyone = async (who, job) => { const all = await Promise.all(people.map((_, i) => as(i, who))); return together(all.map((data, i) => () => job(data, i))); };
const newLead = async (extra = {}) => (await as(0)).addLead({ name: 'Racer', ...extra });
const newLeads = async (extra) => { const made = []; for (const _ of people) made.push(await newLead(extra)); return made; };

race('a save that had to wait sees what the first one saved', async () => {
  const lead = await newLead();
  const waiting = await as(1);
  let second;
  await people[0].transaction(async (tx) => {
    await tx.query("SELECT id FROM accounts WHERE id = 'acct-demo' FOR UPDATE");
    second = waiting.saveLead(lead.id, { version: 1, changes: { name: 'Second' } }).then(() => 'saved', (error) => error);
    const early = await Promise.race([second, new Promise((resolve) => setTimeout(resolve, 400, 'still waiting'))]);
    assert.equal(early, 'still waiting');
    await tx.query("UPDATE leads SET name = 'First', version = 2 WHERE id = $1", [lead.id]);
  });
  assert.equal((await second).status, 409);
  assert.equal((await leadNow(lead.id)).name, 'First');
});

race('many saves of one lead: one wins, and one line of history', async () => {
  for (let round = 0; round < 5; round++) {
    const lead = await newLead();
    const { won, refused } = await everyone('olive', (data, i) => data.saveLead(lead.id, { version: 1, changes: { name: `Name ${i}` } }));
    assert.deepEqual([won.length, refused.every((r) => r.status === 409)], [1, true]);
    const lines = await rows("SELECT after FROM activity WHERE record_id = $1 AND action = 'changed'", lead.id);
    assert.deepEqual(lines.map((l) => JSON.parse(l.after).name), [(await leadNow(lead.id)).name], 'no line for a save that lost');
  }
});

race('many moves to Won: one client, never a spare one', async () => {
  for (let round = 0; round < 5; round++) {
    const lead = await newLead({ name: `Winner ${round}` }); // no email, so the database's own email rule can't help
    const { won } = await everyone('sam', (data) => data.saveLead(lead.id, { version: 1, changes: { stage_id: 'stage-won' } }));
    assert.equal(won.length, 1);
    assert.deepEqual(await rows('SELECT id FROM clients WHERE name = $1', lead.name), [{ id: won[0].client_id }]);
  }
});

race('different leads with one email, all Won at once, share one client', async () => {
  const leads = await newLeads({ email: 'twins@example.com' });
  const { won } = await everyone('sam', (data, i) => data.saveLead(leads[i].id, { version: 1, changes: { stage_id: 'stage-won' } }));
  assert.equal(won.length, PEOPLE);
  assert.equal(new Set(won.map((l) => l.client_id)).size, 1);
});

race('two owners demote each other: one is always left', async () => {
  for (let round = 0; round < 10; round++) {
    const version = Object.fromEntries((await rows('SELECT id, version FROM team')).map((p) => [p.id, p.version]));
    const [olive, uma] = [await as(0, 'olive'), await as(1, 'uma')];
    const { won } = await together([
      () => olive.saveTeammate('team-uma', { version: version['team-uma'], changes: { role: 'member' } }),
      () => uma.saveTeammate('team-olive', { version: version['team-olive'], changes: { active: false } }),
    ]);
    assert.equal(won.length, 1);
    assert.equal((await rows("SELECT id FROM team WHERE role = 'owner' AND active = 1")).length, 1);
    await db.query("UPDATE team SET role = 'owner', active = 1 WHERE id IN ('team-uma', 'team-olive')");
  }
});

race('cards dropped into one gap at once each get their own place', async () => {
  const leads = await newLeads();
  const { won } = await everyone('sam', (data, i) => data.saveLead(leads[i].id, { version: 1, changes: { stage_id: 'stage-talking' }, before_id: 'lead-4' }));
  assert.equal(won.length, PEOPLE);
  const places = (await rows("SELECT position FROM leads WHERE stage_id = 'stage-talking'")).map((l) => l.position);
  assert.equal(new Set(places).size, places.length);
});

race('emptying Trash while others restore and throw away: exactly what was shown, still there, goes', async () => {
  for (let round = 0; round < ROUNDS; round++) {
    const leads = await newLeads();
    const all = await Promise.all(people.map((_, i) => as(i, i ? 'sam' : 'olive')));
    for (const lead of leads.slice(0, 4)) await all[0].moveToTrash('leads', lead.id, { version: 1 });
    const seen = await all[0].listTrash();
    // At once: the owner empties it, three people restore something on the list, four throw away something that isn't.
    const { won } = await together([
      () => all[0].emptyTrash(seen).then((answer) => ({ answer })),
      ...[1, 2, 3].map((i) => () => all[i].restore('leads', leads[i].id, { version: 2 }).then(() => ({ restored: leads[i].id }))),
      ...[4, 5, 6, 7].map((i) => () => all[i].moveToTrash('leads', leads[i].id, { version: 1 }).then(() => ({}))),
    ]);
    const { answer } = won.find((one) => one.answer);
    const restored = won.map((one) => one.restored).filter(Boolean);
    assert.deepEqual(answer, { erased: seen.items.length - restored.length, left: restored.length });
    for (const [i, lead] of leads.entries()) {
      assert.equal(Boolean(await leadNow(lead.id)), i > 3 || restored.includes(lead.id), `lead ${i}`);
      const erased = (await rows("SELECT 1 FROM activity WHERE record_id = $1 AND action = 'deleted forever'", lead.id)).length;
      assert.equal(erased, i > 3 || restored.includes(lead.id) ? 0 : 1, `history of lead ${i}`);
    }
  }
});

race('one file imported by several owners at once goes in once', async () => {
  const csv = 'Name,Business\nImport One,A\nImport Two,B'; // no emails, so only the lock can catch it
  const { won } = await everyone('olive', (data) => data.runImport({ csv, expected: 2 }));
  assert.deepEqual(won, [{ added: 2 }]);
  assert.equal((await rows("SELECT id FROM clients WHERE name LIKE 'Import %'")).length, 2);
});

race('one email added by several people at once: one client', async () => {
  const { won, refused } = await everyone('sam', (data) => data.addClient({ name: 'Same', email: 'same@example.com' }));
  assert.deepEqual([won.length, refused.every((r) => /already has that email/.test(r.message))], [1, true]);
});

race('erase and restore at once: one happens, and the history agrees', async () => {
  const lead = await newLead();
  await (await as(0)).moveToTrash('leads', lead.id, { version: 1 });
  const [owner, staff] = [await as(0), await as(1, 'sam')];
  const { won } = await together([() => owner.erase('leads', lead.id, { version: 2 }), () => staff.restore('leads', lead.id, { version: 2 })]);
  assert.equal(won.length, 1);
  const actions = (await rows('SELECT action FROM activity WHERE record_id = $1', lead.id)).map((a) => a.action);
  assert.equal(actions.includes('restored'), Boolean(await leadNow(lead.id)));
  assert.equal(actions.includes('deleted forever'), !(await leadNow(lead.id)));
});

race('everyone opening the same months at once makes each one once, with its tasks', async () => {
  const { id } = await (await as(0)).addPlan({ name: 'Growth', items: [{ name: 'Blog', monthly: 3 }] });
  await db.query('UPDATE clients SET plan_id = $1', [id]); // as if nobody had looked since each one started
  const { won, refused } = await everyone('sam', (data) => data.openMonths());
  assert.equal(refused.length, 0);
  const months = await rows('SELECT client_id, starts_on, kind FROM months');
  assert.equal(new Set(months.map((month) => month.client_id + month.starts_on)).size, months.length);
  assert.equal(won.reduce((sum, { opened }) => sum + opened, 0), months.length, 'one person opened them all');
  assert.equal((await rows('SELECT id FROM tasks')).length, 3 * months.filter((month) => month.kind === 'full').length);
});

race('a tick and a change of plan at the same moment: the tick is never lost', async () => {
  const items = [{ name: 'Blog', monthly: 3 }];
  const today = new Date().toISOString().slice(0, 10);
  for (let round = 0; round < ROUNDS; round++) {
    const owner = await as(0);
    const plan = await owner.addPlan({ name: `Plan ${round}`, items });
    const client = await owner.addClient({ name: `Client ${round}`, plan_id: plan.id, start_date: today }); // begins today, so it can still be made again
    const [task] = await rows('SELECT id FROM tasks WHERE client_id = $1 ORDER BY position', client.id);
    const sam = await as(1, 'sam');
    const { won } = await together([
      () => sam.saveTask(task.id, { version: 1, changes: { done: true } }).then(() => 'ticked'),
      () => owner.savePlan(plan.id, { version: 1, changes: { items: [{ name: 'Blog', monthly: 5 }] } }).then(() => 'changed')]);
    const now = await rows('SELECT done_on FROM tasks WHERE client_id = $1', client.id);
    // Either the tick came first and the month stayed, or the plan did and the tick was refused. Never "saved" and then gone.
    assert.deepEqual([now.length, now.filter((one) => one.done_on).length], won.includes('ticked') ? [3, 1] : [5, 0]);
  }
});

race('one content batch and one approval or move per version, even with eight windows', async()=>{
  const owner=await as(0);
  const b=await owner.saveBrand(null,{name:'Fold Lab',zone:'UTC'});
  const p=await owner.saveProfile(null,{brand_id:b.id,platform:'threads',handle:'paperfolds'});
  const input={batch:crypto.randomUUID(),brand:b.id,platform:p.platform,choices:[{profile:p.id}],caption:'Our next print',intent:'review'};
  const saved=await everyone('sam',data=>data.createPosts(input));
  assert.equal(saved.won.length,PEOPLE);
  assert.equal(new Set(saved.won.map(cards=>cards[0].id)).size,1);
  const id=saved.won[0][0].id;
  const decision=(version,time)=>({version,brandVersion:b.version,profileVersion:p.version,
    when:{day:'2090-01-08',time,offset:'UTC+00:00',utc:'2090-01-08T'+time+':00.000Z',source:'custom'}});
  for (const [version,action,time] of [[1,'hand','09:00'],[2,'move','10:00']]) {
    const result=await everyone('olive',data=>data.postAction(id,action,decision(version,time)));
    assert.equal(result.won.length,1);
    assert.equal(result.refused.filter(err=>err.status===409).length,PEOPLE-1);
  }
  const more=await everyone('sam',data=>data.createPosts({...input,batch:crypto.randomUUID()}));
  const taken=await everyone('olive',(data,i)=>data.postAction(more.won[i][0].id,'hand',decision(1,'11:00')));
  assert.equal(taken.won.length,1);
  assert.equal((await owner.busyTimes()).length,2);
});

race('eight automatic approvals share one claim, including a crash before dispatch', async () => {
  const owner = await as(0);
  const brand = await owner.saveBrand(null,{ name:'Folds', zone:'UTC' });
  const p = await owner.saveProfile(null,{ brand_id:brand.id, platform:'x', handle:'folds' });
  const [card] = await owner.createPosts({ brand:brand.id, platform:'x', choices:[{profile:p.id}],
    caption:'Paper', intent:'review', batch:crypto.randomUUID() });
  let c = await owner.configurePosting('', 'connect');
  c = await owner.configurePosting(c.revision, 'link', { ...p, profile:p.id, destination:'demo' });
  c = await owner.configurePosting(c.revision, 'on');
  const when = { day:'2090-01-05', time:'13:00', offset:'UTC+00:00', source:'custom', utc:'2090-01-05T13:00:00.000Z' };
  const approval = { version:1, profileVersion:1, brandVersion:1, revision:c.revision, when, confirmed:true };
  const result = await everyone('olive', data => data.claimDelivery(card.id, approval, 'demo'));
  assert.equal(result.won.length,1);
  assert.equal((await rows('SELECT * FROM content_receipts')).length,1);
  const fresh = await as(1);
  assert.equal((await fresh.getContent(card.id)).delivery,'checking');
  await assert.rejects(fresh.claimDelivery(card.id,approval,'demo'), /Check this one/);
  await assert.rejects(fresh.postAction(card.id,'release',{ version:2 }), /locked/);
});
