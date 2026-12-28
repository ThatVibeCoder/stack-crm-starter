// THE ONE DOOR TO THE DATABASE. Nothing else in the app may read or write it.
//
// openData() takes the email from the checked login, finds that person on the team, and gives
// back functions already locked to their account. No function takes an account from the browser.
//
// Every save sends the version it started from. If someone saved in between, nothing is written.
// The history row and the change go in one batch, so you never get one without the other.
import { readClients } from './csv.js';
import { CLIENT, LEAD, STAGES, TEAMMATE, clean } from './fields.js';
import { Refusal } from './refusal.js';

const ONE = { clients: 'client', leads: 'lead', team: 'teammate' };
const GAP = 1024; // space left between cards, so a card can be dropped in between

export async function openData(db, email) {
  const user = await db.prepare(
    `SELECT team.id, team.name, team.email, team.role, team.account_id, accounts.name AS account_name
     FROM team JOIN accounts ON accounts.id = team.account_id
     WHERE team.email = ? AND team.active = 1`,
  ).bind(email).first();
  return user ? dataFor(db, user) : null;
}

function dataFor(db, user) {
  const account = user.account_id;
  const sql = (query, ...values) => db.prepare(query).bind(...values);
  const all = async (query, ...values) => (await sql(query, ...values).all()).results;
  const now = () => new Date().toISOString();

  function ownerOnly() {
    if (user.role !== 'owner') throw new Refusal(403, 'Only the owner can do that.');
  }

  // ---- pieces every save uses ----

  const find = (table, id) => sql(`SELECT * FROM ${table} WHERE id = ? AND account_id = ?`, id, account).first();

  // Finds a record and checks the screen was up to date. inTrash says where it should be.
  async function findFresh(table, id, version, inTrash = false) {
    if (!Number.isInteger(version)) throw new Refusal(400, 'The app did not say which version it was changing.');
    const row = await find(table, id);
    if (!row || (table !== 'team' && Boolean(row.deleted_at) !== inTrash)) {
      throw new Refusal(row ? 409 : 404, row
        ? `This ${ONE[table]} was ${inTrash ? 'already restored' : 'moved to Trash'} by someone else.`
        : `That ${ONE[table]} isn't here any more.`, { gone: true });
    }
    if (row.version !== version) throw stale(table, row);
    return row;
  }

  const stale = (table, row) => new Refusal(409, `Someone else changed this ${ONE[table]} after you opened it. Nothing was overwritten.`, { current: show(row) });

  // Adds a history row, but only for records matching `where`, so it can't record a save that didn't happen.
  const history = (action, table, where, values, before, after) => sql(
    `INSERT INTO activity (account_id, client_id, actor_id, actor_name, action, record_type, record_id, record_name, before, after, created_at)
     SELECT account_id, ${{ clients: 'id', leads: 'client_id', team: 'NULL' }[table]}, ?, ?, ?, '${ONE[table]}', id, name, ?, ?, ?
     FROM ${table} WHERE ${where}`,
    user.id, user.name, action, before && JSON.stringify(before), after && JSON.stringify(after), now(), ...values,
  );

  // Changes one record if it is still at the version we read. `first` holds statements that must go with it.
  async function change(table, row, changes, action, { log = changes, first = [], only = '1', onlyValues = [] } = {}) {
    const where = `id = ? AND account_id = ? AND version = ? AND ${only}`;
    const values = [row.id, account, row.version, ...onlyValues];
    const keys = Object.keys(changes);
    const statements = [...first];
    if (log) {
      const before = Object.fromEntries(Object.keys(log).map((key) => [key, row[key]]));
      statements.push(history(action, table, where, values, before, log));
    }
    statements.push(sql(
      `UPDATE ${table} SET ${keys.map((key) => `${key} = ?, `).join('')}version = version + 1, updated_at = ? WHERE ${where}`,
      ...Object.values(changes), now(), ...values,
    ));
    const results = await db.batch(statements).catch(explain);
    const latest = await find(table, row.id);
    if (!results.at(-1).meta.changes) {
      if (!latest) throw new Refusal(404, `That ${ONE[table]} isn't here any more.`, { gone: true });
      if (latest.version !== row.version) throw stale(table, latest);
      return null; // the version was fine, so the extra rule in `only` said no
    }
    return show(latest);
  }

  async function add(table, record) {
    const row = { id: crypto.randomUUID(), account_id: account, ...record, created_at: now(), updated_at: now() };
    const keys = Object.keys(row);
    await db.batch([
      sql(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, ...Object.values(row)),
      history('added', table, 'id = ? AND account_id = ?', [row.id, account], null, record),
    ]).catch(explain);
    return show(await find(table, row.id));
  }

  // ---- clients ----

  const listClients = async () => (await all(
    'SELECT * FROM clients WHERE account_id = ? AND deleted_at IS NULL ORDER BY name COLLATE NOCASE, id', account)).map(show);

  async function addClient(input) {
    const record = clean(CLIENT, input);
    if (!record.name) throw new Refusal(400, "Name can't be empty.");
    return add('clients', record);
  }

  async function saveClient(id, { version, changes }) {
    const wanted = clean(CLIENT, changes);
    const row = await findFresh('clients', id, version);
    const changed = different(row, wanted);
    return changed ? change('clients', row, changed, 'changed') : show(row);
  }

  // ---- leads ----

  const listLeads = async () => (await all(
    'SELECT * FROM leads WHERE account_id = ? AND deleted_at IS NULL ORDER BY position, id', account)).map(show);

  // Where a card lands: just above `beforeId`, or at the bottom of the column.
  async function positionIn(stage, beforeId, movingId) {
    const cards = await all(
      'SELECT id, position FROM leads WHERE account_id = ? AND stage = ? AND deleted_at IS NULL AND id <> ? ORDER BY position, id',
      account, stage, movingId);
    const index = cards.findIndex((card) => card.id === beforeId);
    if (index === -1) return (cards.at(-1)?.position ?? 0) + GAP;
    if (index === 0) return cards[0].position - GAP;
    const middle = (cards[index - 1].position + cards[index].position) / 2;
    if (cards[index].position - cards[index - 1].position > 0.001) return middle;
    // No room left between these two. Space the whole column out again, in the same order.
    await sql(
      `UPDATE leads SET position = spaced.place * ${GAP}
       FROM (SELECT id, row_number() OVER (ORDER BY position, id) AS place FROM leads
             WHERE account_id = ? AND stage = ? AND deleted_at IS NULL) AS spaced
       WHERE leads.id = spaced.id AND leads.account_id = ?`, account, stage, account).run();
    return positionIn(stage, beforeId, movingId);
  }

  async function addLead(input) {
    const record = { stage: 'New', ...clean(LEAD, input) };
    if (!record.name) throw new Refusal(400, "Name can't be empty.");
    if (record.stage === 'Won') throw new Refusal(400, 'Add the lead first, then move it to Won. That is what makes the client.');
    record.position = await positionIn(record.stage, null, '');
    const { position, ...lead } = await add('leads', record);
    return { ...lead, position };
  }

  // Saves an edit, a drag, or both. `before_id` is the card it was dropped above, null for the bottom.
  async function saveLead(id, { version, changes = {}, before_id: beforeId }) {
    const wanted = clean(LEAD, changes);
    const row = await findFresh('leads', id, version);
    const changed = different(row, wanted) ?? {};
    const stage = changed.stage ?? row.stage;
    const log = { ...changed };
    if (beforeId !== undefined || changed.stage) changed.position = await positionIn(stage, beforeId, id);
    if (!Object.keys(changed).length) return show(row);

    const first = [];
    let madeClient = null;
    if (changed.stage === 'Won' && !row.client_id) {
      const lead = { ...row, ...changed };
      const match = lead.email && await sql(
        'SELECT id FROM clients WHERE account_id = ? AND email = ? AND deleted_at IS NULL', account, lead.email).first();
      changed.client_id = match ? match.id : crypto.randomUUID();
      log.client_id = changed.client_id;
      if (!match) {
        madeClient = lead.name;
        const stillFresh = 'EXISTS (SELECT 1 FROM leads WHERE id = ? AND account_id = ? AND version = ?)';
        const start = now().slice(0, 10);
        first.push(
          sql(`INSERT INTO clients (id, account_id, name, email, start_date, staff_notes, created_at, updated_at)
               SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${stillFresh}`,
          changed.client_id, account, lead.name, lead.email, start, lead.staff_notes, now(), now(), id, account, version),
          history('added', 'clients', `id = ? AND account_id = ? AND ${stillFresh}`, [changed.client_id, account, id, account, version],
            null, { name: lead.name, email: lead.email, from_lead: lead.name }),
        );
      }
    }
    // Moving a card up or down inside its column saves, but isn't worth a line in the history.
    const saved = await change('leads', row, changed, changed.stage ? 'moved' : 'changed',
      { log: Object.keys(log).length ? log : null, first });
    // Won before, but that client has since gone to Trash. Tell the screen, so it can offer to bring them back.
    const inTrash = changed.stage === 'Won' && row.client_id ? await sql(
      'SELECT id, name, version FROM clients WHERE id = ? AND account_id = ? AND deleted_at IS NOT NULL', row.client_id, account).first() : null;
    return { ...saved, made_client: madeClient, client_in_trash: inTrash };
  }

  // ---- Trash ----

  async function moveToTrash(table, id, { version }) {
    const row = await findFresh(table, id, version);
    return change(table, row, { deleted_at: now(), deleted_by: user.name }, 'moved to Trash', { log: {} });
  }

  async function restore(table, id, { version }) {
    const row = await findFresh(table, id, version, true);
    return change(table, row, { deleted_at: null, deleted_by: null }, 'restored', { log: {} });
  }

  async function listTrash() {
    const [clients, leads] = await db.batch(['clients', 'leads'].map((table) => sql(
      `SELECT * FROM ${table} WHERE account_id = ? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC`, account)));
    const items = [...clients.results.map((row) => ({ type: 'clients', ...show(row) })), ...leads.results.map((row) => ({ type: 'leads', ...show(row) }))];
    return { items: items.sort((a, b) => b.deleted_at.localeCompare(a.deleted_at)), as_of: now() };
  }

  // Deletes for good, and blanks the person's details in the history. Only things already in Trash.
  function eraseStatements(table, rule, values) {
    const type = ONE[table];
    const chosen = `account_id = ? AND deleted_at IS NOT NULL AND ${rule}`;
    const ids = `(SELECT id FROM ${table} WHERE ${chosen})`;
    const chosenValues = [account, ...values];
    const statements = [
      sql(`UPDATE activity SET before = NULL, after = NULL, record_name = '(erased)' WHERE account_id = ? AND record_type = '${type}' AND record_id IN ${ids}`, account, ...chosenValues),
      history('deleted forever', table, chosen, chosenValues, null, null),
      sql(`UPDATE activity SET record_name = '(erased)' WHERE account_id = ? AND record_type = '${type}' AND record_id IN ${ids}`, account, ...chosenValues),
    ];
    if (table === 'clients') {
      statements.push(sql(`UPDATE leads SET client_id = NULL, version = version + 1 WHERE account_id = ? AND client_id IN ${ids}`, account, ...chosenValues));
    }
    statements.push(sql(`DELETE FROM ${table} WHERE ${chosen}`, ...chosenValues));
    return statements;
  }

  async function erase(table, id, { version }) {
    ownerOnly();
    await findFresh(table, id, version, true);
    const results = await db.batch(eraseStatements(table, 'id = ? AND version = ?', [id, version]));
    if (!results.at(-1).meta.changes) throw new Refusal(409, `This ${ONE[table]} was just changed by someone else. Nothing was deleted.`, { gone: true });
    return { erased: 1 };
  }

  // Empties what the owner was looking at. Anything put in Trash after that stays.
  async function emptyTrash({ as_of: asOf }) {
    ownerOnly();
    if (typeof asOf !== 'string' || !/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(asOf)) throw new Refusal(400, 'Open Trash first, then empty it.');
    const forLeads = eraseStatements('leads', 'deleted_at <= ?', [asOf]);
    const forClients = eraseStatements('clients', 'deleted_at <= ?', [asOf]);
    const results = await db.batch([...forLeads, ...forClients]);
    return { erased: results[forLeads.length - 1].meta.changes + results.at(-1).meta.changes };
  }

  // ---- history ----

  async function listHistory({ type = '', id = '', before = '' }) {
    const rows = await all(
      `SELECT id, actor_name, action, record_type, record_id, record_name, before, after, created_at FROM activity
       WHERE account_id = ?1 AND (?2 = '' OR (record_type = ?2 AND record_id = ?3)) AND (?4 = 0 OR id < ?4)
         AND (?5 = 'owner' OR record_type <> 'teammate')
       ORDER BY id DESC LIMIT 51`, account, type, id, Number.parseInt(before, 10) || 0, user.role);
    const items = rows.slice(0, 50).map((row) => ({ ...row, before: JSON.parse(row.before), after: JSON.parse(row.after) }));
    return { items, more: rows.length > 50 };
  }

  // ---- import and export ----

  // Reads the file and decides, row by row, what would happen. The preview and the real import both use this.
  async function planImport({ csv }) {
    ownerOnly();
    const { rows, ignored } = readClients(csv);
    const existing = await all('SELECT name, business, email, deleted_at FROM clients WHERE account_id = ?', account);
    const sameName = (client) => `${client.name}|${client.business ?? ''}`.toLowerCase();
    const live = existing.filter((client) => !client.deleted_at);
    const emails = new Map(live.filter((c) => c.email).map((c) => [c.email, `Already a client: ${c.name}`]));
    const names = new Map(live.map((c) => [sameName(c), `Already a client: ${c.name}`]));
    for (const c of existing) if (c.deleted_at && c.email && !emails.has(c.email)) emails.set(c.email, `In Trash: ${c.name}. Restore it there instead.`);

    for (const item of rows) {
      if (item.problem) { item.result = 'problem'; continue; }
      const { client } = item;
      // No email to compare, so fall back to the same name and business.
      const repeat = client.email ? emails.get(client.email) : names.get(sameName(client));
      item.result = repeat ? 'repeat' : 'new';
      item.problem = repeat;
      if (client.email && !repeat) emails.set(client.email, `Repeats row ${item.row} in this file`);
      if (!repeat) names.set(sameName(client), `Repeats row ${item.row} in this file`);
    }
    const count = (result) => rows.filter((item) => item.result === result).length;
    return { rows, ignored, counts: { new: count('new'), repeat: count('repeat'), problem: count('problem') } };
  }

  async function runImport(input) {
    const plan = await planImport(input);
    if (plan.counts.new !== input.expected) throw new Refusal(409, 'The client list changed since the preview. Nothing was imported. Look at the new preview.');
    if (!plan.counts.new) return { added: 0 };
    const fresh = plan.rows.filter((item) => item.result === 'new').map(({ client }) => ({ id: crypto.randomUUID(), ...client }));
    const columns = Object.keys(CLIENT);
    const time = now();
    // One statement for all rows, so either every client goes in or none do.
    const values = columns.map((key) => `coalesce(value ->> '${key}', '${key === 'status' ? 'Active' : ''}')`);
    await db.batch([
      sql(`INSERT INTO clients (id, account_id, ${columns.join(', ')}, created_at, updated_at)
           SELECT value ->> 'id', ?, ${values.join(', ')}, ?, ? FROM json_each(?)`, account, time, time, JSON.stringify(fresh)),
      sql(`INSERT INTO activity (account_id, client_id, actor_id, actor_name, action, record_type, record_id, record_name, after, created_at)
           SELECT ?, value ->> 'id', ?, ?, 'imported', 'client', value ->> 'id', value ->> 'name', json_remove(value, '$.id'), ? FROM json_each(?)`,
      account, user.id, user.name, time, JSON.stringify(fresh)),
    ]).catch(explain);
    return { added: fresh.length };
  }

  async function exportAll() {
    ownerOnly();
    const tables = ['accounts', 'team', 'clients', 'leads', 'activity'];
    const results = await db.batch([
      ...tables.map((table) => sql(`SELECT * FROM ${table} WHERE ${table === 'accounts' ? 'id' : 'account_id'} = ? ORDER BY id`, account)),
      sql(`INSERT INTO activity (account_id, actor_id, actor_name, action, record_type, record_id, record_name, created_at)
           VALUES (?, ?, ?, 'exported', 'account', ?, 'Everything', ?)`, account, user.id, user.name, account, now()),
    ]);
    return {
      format: 'client-board-export-1',
      exported_at: now(),
      counts: Object.fromEntries(tables.map((table, i) => [table, results[i].results.length])),
      tables: Object.fromEntries(tables.map((table, i) => [table, results[i].results])),
    };
  }

  // ---- team ----

  async function listTeam() {
    ownerOnly();
    return (await all('SELECT * FROM team WHERE account_id = ? ORDER BY active DESC, name COLLATE NOCASE', account)).map(show);
  }

  async function addTeammate(input) {
    ownerOnly();
    const record = clean(TEAMMATE, input);
    for (const field of ['name', 'email', 'role']) if (!record[field]) throw new Refusal(400, 'A teammate needs a name, an email and a role.');
    return add('team', record);
  }

  async function saveTeammate(id, { version, changes }) {
    ownerOnly();
    const wanted = clean(TEAMMATE, changes);
    if ('email' in wanted) throw new Refusal(400, 'To change an email, turn this person off and add them again.');
    const row = await findFresh('team', id, version);
    const changed = different(row, wanted);
    if (!changed) return show(row);
    const after = { ...row, ...changed };
    const saved = await change('team', row, changed, 'changed', {
      only: `(? = 1 OR role <> 'owner' OR active = 0 OR EXISTS
        (SELECT 1 FROM team AS other WHERE other.account_id = team.account_id AND other.id <> team.id AND other.role = 'owner' AND other.active = 1))`,
      onlyValues: [after.role === 'owner' && after.active === 1 ? 1 : 0],
    });
    if (!saved) throw new Refusal(400, 'There has to be at least one owner who can sign in.');
    return saved;
  }

  return {
    me: () => ({ name: user.name, email: user.email, role: user.role, account: user.account_name, stages: STAGES }),
    listClients, addClient, saveClient,
    listLeads, addLead, saveLead,
    listTrash, moveToTrash, restore, erase, emptyTrash,
    listHistory, previewImport: planImport, runImport, exportAll,
    listTeam, addTeammate, saveTeammate,
  };
}

// The account id never goes to the screens, because they never need it.
function show({ account_id: _, ...row }) {
  return row;
}

function different(row, wanted) {
  const changed = Object.entries(wanted).filter(([key, value]) => row[key] !== value);
  return changed.length ? Object.fromEntries(changed) : null;
}

// Turns the database's own "that already exists" error into plain words.
function explain(error) {
  const message = String(error?.message);
  if (message.includes('UNIQUE') && message.includes('clients')) throw new Refusal(409, 'Another client already has that email address.');
  if (message.includes('UNIQUE') && message.includes('team')) throw new Refusal(409, "That email can't be added because it is already in use.");
  throw error;
}
