import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { OTHER_BUSINESS, openApp } from './helpers.mjs';

let app, owner, staff;
beforeEach(async () => { app = await openApp(); ({ owner, staff } = app); });
afterEach(() => app.close());

const lead = async (id) => (await owner.get('/leads')).body.find((l) => l.id === id);
const client = async (id) => (await owner.get('/clients')).body.find((c) => c.id === id);
const column = async (stage) => (await owner.get('/leads')).body.filter((l) => l.stage_id === stage).map((l) => l.id);
const past = async (type, id) => (await owner.get(`/history?type=${type}&id=${id}`)).body.items;

test('clients: add, edit, and refuse bad values', async () => {
  const added = await staff.post('/clients', { name: ' New Person ', email: 'NEW@Example.com', website: 'new.example' });
  assert.equal(added.status, 200);
  assert.deepEqual([added.body.name, added.body.email, added.body.website, added.body.account_id], ['New Person', 'new@example.com', 'https://new.example', undefined]);
  for (const bad of [{ name: '' }, { email: 'a@b.co' }, { name: 'A', email: 'nope' }, { name: 'A', status: 'Weird' }, { name: 'A', start_date: '2027-02-30' }, { name: 'A', website: 'javascript:alert(1)' }, { name: 'x'.repeat(121) }, { name: 5 }]) {
    assert.equal((await staff.post('/clients', bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await staff.post('/clients', { name: 'Again', email: 'new@example.com' })).status, 409);
});

test('an old screen cannot overwrite a newer change', async () => {
  assert.equal((await owner.patch('/clients/client-1', { version: 1, changes: { status: 'Paused' } })).status, 200);
  const late = await staff.patch('/clients/client-1', { version: 1, changes: { status: 'Past' } });
  assert.equal(late.status, 409);
  assert.equal(late.body.current.status, 'Paused');
  assert.equal((await client('client-1')).status, 'Paused');
  assert.equal((await staff.post('/clients/client-1/trash', { version: 1 })).status, 409);
  assert.equal((await staff.patch('/clients/client-1', { changes: { status: 'Past' } })).status, 400, 'the version is required');
});

test('twenty saves at the same moment: exactly one wins and one line of history is kept', async () => {
  const all = await Promise.all(Array.from({ length: 20 }, (_, i) => owner.patch('/leads/lead-1', { version: 1, changes: { name: `Name ${i}` } })));
  assert.equal(all.filter((r) => r.status === 200).length, 1);
  assert.equal(all.filter((r) => r.status === 409).length, 19);
  assert.equal((await past('lead', 'lead-1')).length, 1);
});

test('dragging saves the stage and the exact place', async () => {
  const moved = await staff.patch('/leads/lead-1', { version: 1, changes: { stage_id: 'stage-talking' }, before_id: 'lead-4' });
  assert.equal(moved.status, 200);
  assert.deepEqual(await column('stage-talking'), ['lead-3', 'lead-1', 'lead-4']);
  await staff.patch('/leads/lead-1', { version: 2, changes: {}, before_id: 'lead-3' });
  assert.deepEqual(await column('stage-talking'), ['lead-1', 'lead-3', 'lead-4']);
  await staff.patch('/leads/lead-1', { version: 3, changes: {}, before_id: null });
  assert.deepEqual(await column('stage-talking'), ['lead-3', 'lead-4', 'lead-1']);
  assert.equal((await staff.patch('/leads/lead-1', { version: 2, changes: { stage_id: 'stage-lost' }, before_id: null })).status, 409);
  assert.equal((await past('lead', 'lead-1')).length, 1, 'only the stage change is history');
});

test('hundreds of drops into the same gap keep the order right', async () => {
  let versions = { 'lead-1': 1, 'lead-2': 1 };
  await owner.patch('/leads/lead-1', { version: 1, changes: { stage_id: 'stage-talking' }, before_id: 'lead-4' });
  await owner.patch('/leads/lead-2', { version: 1, changes: { stage_id: 'stage-talking' }, before_id: 'lead-4' });
  versions = { 'lead-1': 2, 'lead-2': 2 };
  for (let i = 0; i < 120; i++) {
    const [mover, other] = i % 2 ? ['lead-2', 'lead-1'] : ['lead-1', 'lead-2'];
    const { status, body } = await owner.patch(`/leads/${mover}`, { version: versions[mover], changes: {}, before_id: i % 4 < 2 ? 'lead-4' : other });
    assert.equal(status, 200);
    versions[mover] = body.version;
    const order = await column('stage-talking');
    assert.equal(order.indexOf(mover) + 1, order.indexOf(i % 4 < 2 ? 'lead-4' : other), `drop ${i}: ${order}`);
  }
  assert.equal((await column('stage-talking'))[0], 'lead-3');
});

test('Won makes one client, once', async () => {
  const won = await staff.patch('/leads/lead-5', { version: 1, changes: { stage_id: 'stage-won' } });
  assert.equal(won.body.made_client, 'Jo Winters');
  assert.equal((await client(won.body.client_id)).email, 'jo@example.com');
  await staff.patch('/leads/lead-5', { version: 2, changes: { stage_id: 'stage-talking' } });
  const again = await staff.patch('/leads/lead-5', { version: 3, changes: { stage_id: 'stage-won' } });
  assert.equal(again.body.made_client, null);
  assert.equal((await owner.get('/clients')).body.filter((c) => c.email === 'jo@example.com').length, 1);

  await staff.patch('/leads/lead-3', { version: 1, changes: { email: 'ada@example.com' } });
  const known = await staff.patch('/leads/lead-3', { version: 2, changes: { stage_id: 'stage-won' } });
  assert.equal(known.body.client_id, 'client-1', 'an existing client with that email is used');

  const race = await Promise.all(Array.from({ length: 8 }, () => owner.patch('/leads/lead-1', { version: 1, changes: { stage_id: 'stage-won' } })));
  assert.equal(race.filter((r) => r.status === 200).length, 1);
  assert.equal((await owner.get('/clients')).body.filter((c) => c.email === 'finn@example.com').length, 1);
  assert.equal((await owner.post('/leads', { name: 'Skip', stage_id: 'stage-won' })).status, 400);
});

test('two wins wait for a choice, then restore the same client once and keep the original setup tasks', async () => {
  const win = (who, id, restore_client) => who.patch('/leads/' + id, {
    version: 1, changes: { stage_id: 'stage-won', email: 'JO@example.com' }, restore_client,
  });
  const { client_id: id } = (await win(owner, 'lead-5')).body;
  const tasks = async () => (await staff.get('/to_dos')).body.items.map((task) => task.id);
  const first = await tasks();
  assert.ok(first.length);
  await owner.post('/clients/' + id + '/trash', { version: 1 });
  const both = (answer) => Promise.all([win(owner, 'lead-1', answer), win(staff, 'lead-2', answer)]);
  const asked = await both();
  for (const { status, body } of asked) {
    assert.equal(status, 409);
    assert.match(body.error, /Jo Winters.*in Trash/);
    assert.deepEqual(body.client_in_trash, { id, version: 2 });
  }
  assert.equal((await lead('lead-1')).version, 1);
  assert.equal(await client(id), undefined);
  assert.deepEqual(await past('lead', 'lead-2'), []);
  assert.equal((await win(staff, 'lead-2', { id, version: 1 })).status, 409);
  for (const { status, body } of await both(asked[0].body.client_in_trash)) {
    assert.deepEqual([status, body.client_id, body.made_client], [200, id, null]);
  }
  assert.equal((await client(id)).email, 'jo@example.com');
  assert.deepEqual((await past('client', id)).map((line) => line.action), ['restored', 'moved to Trash', 'added']);
  assert.deepEqual(await tasks(), first);
});

test('a win cannot restore a different client or create one from a stale answer', async () => {
  await app.db.query(OTHER_BUSINESS);
  const other = await app.as('zed@example.com');
  await other.post('/clients/other-client/trash', { version: 1 });
  const changes = { stage_id: 'stage-won', email: 'other@example.com' };
  const answer = { version: 1, changes, restore_client: { id: 'other-client', version: 2 } };
  assert.equal((await app.raw('/api/leads/lead-1', { method: 'PATCH', headers: { 'x-client-board': '1' }, body: JSON.stringify(answer) })).status, 401);
  assert.equal((await staff.patch('/leads/lead-1', answer)).status, 409);
  assert.equal((await owner.patch('/leads/other-lead', answer)).status, 404);
  const saved = (await staff.patch('/leads/lead-1', { version: 1, changes })).body;
  assert.equal(saved.made_client, 'Finn Abbott');
  assert.ok((await other.get('/trash')).body.items.some((item) => item.id === 'other-client'));
  await owner.post('/clients/' + saved.client_id + '/trash', { version: 1 });
  await owner.post('/clients/' + saved.client_id + '/erase', { version: 2 });
  assert.equal((await owner.patch('/leads/lead-2', { ...answer, restore_client: { id: saved.client_id, version: 2 } })).status, 409);
  assert.equal((await lead('lead-2')).version, 1);
});

test('delete goes to Trash with who and when, and comes back whole', async () => {
  const original = await client('client-1');
  await staff.post('/clients/client-1/trash', { version: 1 });
  assert.equal(await client('client-1'), undefined);
  const [item] = (await owner.get('/trash')).body.items;
  assert.deepEqual([item.id, item.deleted_by, item.staff_notes], ['client-1', 'Sam Staff', original.staff_notes]);
  assert.ok(Date.now() - Date.parse(item.deleted_at) < 60_000);
  assert.equal((await staff.patch('/clients/client-1', { version: 2, changes: { name: 'Ghost' } })).status, 409, 'no editing in Trash');
  await staff.post('/clients/client-1/restore', { version: 2 });
  const { version: _v, updated_at: _u, ...back } = await client('client-1');
  const { version: _v2, updated_at: _u2, ...was } = original;
  assert.deepEqual(back, was);
  assert.deepEqual((await past('client', 'client-1')).map((h) => [h.action, h.actor_name]), [['restored', 'Sam Staff'], ['moved to Trash', 'Sam Staff']]);
});

test('restoring over a client with the same email is refused in plain words', async () => {
  await owner.post('/clients/client-1/trash', { version: 1 });
  await owner.post('/clients', { name: 'Newer Ada', email: 'ada@example.com' });
  const back = await owner.post('/clients/client-1/restore', { version: 2 });
  assert.equal(back.status, 409);
  assert.match(back.body.error, /already has that email/);
});

test('only what is in Trash can be erased, and the history forgets the details', async () => {
  assert.equal((await owner.post('/clients/client-4/erase', { version: 1 })).status, 409);
  await owner.patch('/clients/client-4', { version: 1, changes: { staff_notes: 'secret note' } });
  await owner.post('/clients/client-4/trash', { version: 2 });
  assert.equal((await owner.post('/clients/client-4/erase', { version: 3 })).status, 200);
  const items = await past('client', 'client-4');
  assert.deepEqual(items.map((h) => h.action), ['deleted forever', 'moved to Trash', 'changed']);
  assert.doesNotMatch(JSON.stringify(items), /secret|Dev Hart/);
  assert.equal((await lead('lead-6')).client_id, null, 'the lead stays, without the link');
});

test('emptying Trash leaves alone anything added after you looked', async () => {
  await owner.post('/clients/client-1/trash', { version: 1 });
  await owner.post('/leads/lead-1/trash', { version: 1 });
  const { items } = (await owner.get('/trash')).body;
  await staff.post('/clients/client-2/trash', { version: 1 });
  assert.equal((await owner.post('/trash/empty', { items })).body.erased, 2);
  assert.deepEqual((await owner.get('/trash')).body.items.map((i) => i.id), ['client-2']);
});

test('history shows who, what, before and after, from two people', async () => {
  await owner.patch('/clients/client-1', { version: 1, changes: { status: 'Paused' } });
  await staff.patch('/clients/client-1', { version: 2, changes: { status: 'Past' } });
  const lines = (await past('client', 'client-1')).map((h) => [h.actor_name, h.before.status, h.after.status]);
  assert.deepEqual(lines, [['Sam Staff', 'Paused', 'Past'], ['Olive Owner', 'Active', 'Paused']]);
  for (let i = 0; i < 55; i++) await owner.post('/leads', { name: `L${i}` });
  const first = (await owner.get('/history')).body;
  assert.deepEqual([first.items.length, first.more], [50, true]);
  const second = (await owner.get(`/history?before=${first.items.at(-1).id}`)).body;
  assert.deepEqual([second.items.length, second.more], [7, false]);
});

test('import: preview saves nothing, and importing twice adds nobody twice', async () => {
  const csv = `\uFEFFFull Name,E-mail,Start Date,Notes,Shoe size\r\n${Array.from({ length: 10 }, (_, i) => `Person ${i},P${i}@example.com,1/${i + 1}/2027,"Line one\nsaid ""hi"", twice",9`).join('\r\n')}\r\n`;
  const preview = (await owner.post('/import/preview', { csv })).body;
  assert.deepEqual([preview.counts, preview.ignored], [{ new: 10, repeat: 0, problem: 0 }, ['Shoe size']]);
  assert.equal((await owner.get('/clients')).body.length, 5, 'preview saved nothing');
  assert.equal((await owner.post('/import', { csv, expected: 10 })).body.added, 10);
  assert.deepEqual((await owner.post('/import/preview', { csv })).body.counts, { new: 0, repeat: 10, problem: 0 });
  assert.equal((await owner.post('/import', { csv, expected: 10 })).status, 409);
  const people = (await owner.get('/clients')).body.filter((c) => c.name.startsWith('Person'));
  assert.equal(people.length, 10);
  assert.deepEqual([people[0].start_date, people[0].staff_notes, people[0].status], ['2027-01-01', 'Line one\nsaid "hi", twice', 'Active']);
  assert.equal((await past('client', people[0].id))[0].action, 'imported');
});

test('import: repeats in the file, in Trash and without an email are all caught', async () => {
  await owner.post('/clients/client-2/trash', { version: 1 });
  const csv = 'First Name,Last Name,Email,Business,Status\nA,One,same@example.com,,active\nB,Two,SAME@example.com,,\nBen,Moss,ben@example.com,,\nNo,Email,,Shop,\nNo,Email,,Shop,\nC,Bad,not-an-email,,\n,,x@example.com,,\nD,Odd,d@example.com,,Sleeping';
  const { rows } = (await owner.post('/import/preview', { csv })).body;
  assert.deepEqual(rows.map((r) => r.result), ['new', 'repeat', 'repeat', 'new', 'repeat', 'problem', 'problem', 'problem']);
  assert.match(rows[2].problem, /In Trash/);
  const race = await Promise.all([1, 2, 3].map(() => owner.post('/import', { csv, expected: 2 })));
  assert.equal(race.filter((r) => r.status === 200).length, 1);
  for (const bad of ['', 'Email\na@example.com', 'Name,"open\nA', 'Name,Client\nA,B']) assert.equal((await owner.post('/import/preview', { csv: bad })).status, 400, bad);
});

test('back to Won with the client in Trash says so, and makes no second client', async () => {
  const won = (await owner.patch('/leads/lead-5', { version: 1, changes: { stage_id: 'stage-won' } })).body;
  assert.equal(won.client_in_trash, null);
  await owner.post(`/clients/${won.client_id}/trash`, { version: 1 });
  await owner.patch('/leads/lead-5', { version: 2, changes: { stage_id: 'stage-talking' } });
  const again = (await owner.patch('/leads/lead-5', { version: 3, changes: { stage_id: 'stage-won' } })).body;
  assert.deepEqual([again.made_client, again.client_in_trash], [null, { id: won.client_id, name: 'Jo Winters', version: 2 }]);
  assert.equal((await owner.post(`/clients/${won.client_id}/restore`, { version: 2 })).status, 200);
});

test('import refuses text that is already damaged', async () => {
  assert.equal((await owner.post('/import/preview', { csv: 'Name\nRen\ufffde' })).status, 400);
});

test('a client has a next step too: added, edited with the version check, in the history, and back from Trash', async () => {
  const added = (await staff.post('/clients', { name: 'Step Client', next_step: ' Send the plan ', next_step_date: '2027-03-01' })).body;
  assert.deepEqual([added.next_step, added.next_step_date], ['Send the plan', '2027-03-01']);
  assert.deepEqual([(await client('client-1')).next_step, (await client('client-1')).next_step_date], ['', ''], 'everyone from before has none');
  assert.equal((await staff.patch(`/clients/${added.id}`, { version: 1, changes: { next_step_date: '2027-02-30' } })).status, 400);
  assert.equal((await staff.patch(`/clients/${added.id}`, { version: 1, changes: { next_step: 'Call' } })).body.version, 2);
  const late = await owner.patch(`/clients/${added.id}`, { version: 1, changes: { next_step: 'Late' } });
  assert.deepEqual([late.status, late.body.current.next_step], [409, 'Call']);
  const [line] = await past('client', added.id);
  assert.deepEqual([line.action, line.before, line.after], ['changed', { next_step: 'Send the plan' }, { next_step: 'Call' }]);
  await staff.post(`/clients/${added.id}/trash`, { version: 2 });
  const back = (await staff.post(`/clients/${added.id}/restore`, { version: 3 })).body;
  assert.deepEqual([back.next_step, back.next_step_date], ['Call', '2027-03-01']);
});

test('finishing a step, on a lead and on a client: its own line in the history, and the next one in the same save', async () => {
  for (const [table, type, id] of [['leads', 'lead', 'lead-1'], ['clients', 'client', 'client-1']]) {
    const finish = (body, who = staff) => who.post(`/${table}/${id}/finish-step`, body);
    const [step, blank] = [{ next_step: 'Call', next_step_date: '2027-03-01' }, { next_step: '', next_step_date: '' }];
    let { version } = (await staff.patch(`/${table}/${id}`, { version: 1, changes: step })).body;

    const planned = await finish({ version, next_step: 'Send it', next_step_date: '2027-04-01' });
    assert.equal(planned.status, 200, JSON.stringify(planned.body));
    assert.deepEqual([planned.body.id, planned.body.next_step, planned.body.next_step_date, planned.body.version, planned.body.account_id], [id, 'Send it', '2027-04-01', version + 1, undefined]);
    let [line] = await past(type, id);
    assert.deepEqual([line.action, line.actor_name, line.before, line.after], ['finished', 'Sam Staff', step, { next_step: 'Send it', next_step_date: '2027-04-01' }]);

    // An old screen gets the record as it is now, so it can tell a moved card from a changed step.
    const lines = (await past(type, id)).length;
    const old = await finish({ version }, owner);
    assert.deepEqual([old.status, old.body.current.id, old.body.current.next_step, old.body.current.version], [409, id, 'Send it', version + 1]);
    assert.equal((await finish({})).status, 400, 'the version is required');
    for (const bad of [{ next_step_date: 'soon' }, { next_step: 5 }, { name: 'Sneaky' }, { stage_id: 'stage-won' }]) assert.equal((await finish({ version: version + 1, ...bad })).status, 400, JSON.stringify(bad));
    assert.equal((await past(type, id)).length, lines, 'refusing leaves no line');

    // Only a date, no words: that is a step too. Planning nothing leaves none.
    ({ version } = (await staff.patch(`/${table}/${id}`, { version: version + 1, changes: { next_step: '' } })).body);
    const done = await finish({ version });
    assert.deepEqual([done.status, done.body.next_step, done.body.next_step_date], [200, '', '']);
    [line] = await past(type, id);
    assert.deepEqual([line.action, line.before, line.after], ['finished', { next_step: '', next_step_date: '2027-04-01' }, blank]);
    const none = await finish({ version: version + 1 });
    assert.deepEqual([none.status, /no next step to finish/.test(none.body.error)], [400, true]);

    // Taking one away by hand is still an ordinary edit.
    ({ version } = (await staff.patch(`/${table}/${id}`, { version: version + 1, changes: step })).body);
    await staff.patch(`/${table}/${id}`, { version, changes: blank });
    assert.equal((await past(type, id))[0].action, 'changed');
  }
});

test('two people finish the same step at the same moment: it counts once', async () => {
  await staff.patch('/leads/lead-1', { version: 1, changes: { next_step: 'Call' } });
  const both = await Promise.all([owner, staff].map((who) => who.post('/leads/lead-1/finish-step', { version: 2 })));
  assert.deepEqual(both.map((one) => one.status).sort(), [200, 409]);
  assert.equal((await past('lead', 'lead-1')).filter((line) => line.action === 'finished').length, 1);
});

test('delete forever leaves no word of a finished or planned step anywhere', async () => {
  for (const [table, id] of [['leads', 'lead-1'], ['clients', 'client-5']]) {
    await staff.patch(`/${table}/${id}`, { version: 1, changes: { next_step: 'Secret first' } });
    await staff.post(`/${table}/${id}/finish-step`, { version: 2, next_step: 'Secret second' });
    assert.match(JSON.stringify((await app.db.query('SELECT * FROM activity')).rows), /Secret first.*Secret second/, 'it is there to begin with');
    await staff.post(`/${table}/${id}/trash`, { version: 3 });
    assert.equal((await owner.post(`/${table}/${id}/erase`, { version: 4 })).status, 200);
    for (const place of ['activity', 'leads', 'clients']) assert.doesNotMatch(JSON.stringify((await app.db.query(`SELECT * FROM ${place}`)).rows), /Secret/, `${table} ${place}`);
  }
});

test('import: the next step is optional, and an older spreadsheet without it still comes in', async () => {
  const csv = 'Name,Next step,Next step date\nWith Step,Call them,3/1/2027\nBad Date,Call,soon';
  const preview = (await owner.post('/import/preview', { csv })).body;
  assert.deepEqual([preview.counts, preview.ignored], [{ new: 1, repeat: 0, problem: 1 }, []]);
  assert.equal((await owner.post('/import', { csv, expected: 1 })).body.added, 1);
  assert.equal((await owner.post('/import', { csv: 'Name,Email\nNo Step,nostep@example.com', expected: 1 })).body.added, 1);
  const found = Object.fromEntries((await owner.get('/clients')).body.map((one) => [one.name, [one.next_step, one.next_step_date]]));
  assert.deepEqual([found['With Step'], found['No Step']], [['Call them', '2027-03-01'], ['', '']]);
});

test('a lead can have a phone, and winning them carries it to the client, never over one the client already has', async () => {
  const win = async (fields) => {
    const { id } = (await staff.post('/leads', { name: 'Phone Lead', ...fields })).body;
    const won = await staff.patch(`/leads/${id}`, { version: 1, changes: { stage_id: 'stage-won' } });
    assert.equal(won.status, 200, JSON.stringify(won.body));
    return { lead: won.body, client: await client(won.body.client_id) };
  };
  assert.equal((await staff.post('/leads', { name: 'Too long', phone: '5'.repeat(41) })).status, 400);
  assert.equal((await lead('lead-1')).phone, '', 'everyone from before has none');

  const fresh = await win({ email: 'phone@example.com', phone: ' 555-0301 ' });
  assert.deepEqual([fresh.lead.phone, fresh.client.phone], ['555-0301', '555-0301']);

  // The same person again, with another number: the client's own stays, and the client isn't touched at all.
  const again = await win({ email: 'phone@example.com', phone: '555-0302' });
  assert.deepEqual([again.client.id, again.client.phone, again.client.version], [fresh.client.id, '555-0301', 1]);

  // A client who has no phone gets it, as an edit people can see, and an old screen then has to look again.
  const bare = (await staff.post('/clients', { name: 'Bare', email: 'bare@example.com' })).body;
  await win({ email: 'bare@example.com', phone: '555-0303' });
  assert.deepEqual([(await client(bare.id)).phone, (await client(bare.id)).version], ['555-0303', 2]);
  const [line] = await past('client', bare.id);
  assert.deepEqual([line.action, line.before, line.after], ['changed', { phone: '' }, { phone: '555-0303' }]);
  assert.equal((await staff.patch(`/clients/${bare.id}`, { version: 1, changes: { phone: '1' } })).status, 409);

  // Won before, brought back, given a phone, and won again.
  const { lead: first, client: theirs } = await win({ email: 'later@example.com' });
  assert.equal(theirs.phone, '');
  const back = (await staff.patch(`/leads/${first.id}`, { version: first.version, changes: { stage_id: 'stage-talking', phone: '555-0304' } })).body;
  await staff.patch(`/leads/${first.id}`, { version: back.version, changes: { stage_id: 'stage-won' } });
  assert.equal((await client(theirs.id)).phone, '555-0304');

  // Won, with that client in Trash: nothing in Trash changes.
  const { lead: gone, client: trashed } = await win({ email: 'gone@example.com' });
  await staff.post(`/clients/${trashed.id}/trash`, { version: 1 });
  const reopened = (await staff.patch(`/leads/${gone.id}`, { version: gone.version, changes: { stage_id: 'stage-talking', phone: '555-0305' } })).body;
  assert.equal((await staff.patch(`/leads/${gone.id}`, { version: reopened.version, changes: { stage_id: 'stage-won' } })).body.client_in_trash.id, trashed.id);
  assert.equal((await owner.get('/trash')).body.items.find((one) => one.id === trashed.id).phone, '');
});

test('one add per request, even with a lost reply, and a separate add for the same name', async () => {
  const request = crypto.randomUUID();
  for (const path of ['/leads', '/clients', '/to_dos']) {
    const input = { name: 'Repeat', request };
    const first = await staff.post(path, input);
    assert.equal(first.status, 200, path);
    assert.deepEqual(await staff.post(path, input), first);
    assert.equal((await staff.post(path, { ...input, name: 'Changed' })).status, 409);
    assert.equal((await staff.post(path, { ...input, request: 'bad' })).status, 400);
    assert.equal((await staff.post(path, { ...input, id: 'chosen' })).status, 400);
    assert.equal((await owner.post(path, input)).status, 200);
    assert.equal((await staff.post(path, { ...input, request: crypto.randomUUID() })).status, 200);
    const { body } = await staff.get(path);
    assert.equal((body.items ?? body).filter(row => row.name === input.name).length, 3);
    const trashed = await staff.post(`${path}/${first.body.id}/trash`, { version: 1 });
    assert.equal(trashed.status, 200);
    assert.equal((await staff.post(path, input)).status, 409);
    assert.equal((await owner.post(`${path}/${first.body.id}/erase`, { version: trashed.body.version })).status, 200);
    assert.equal((await staff.post(path, input)).status, 409);
  }
});
