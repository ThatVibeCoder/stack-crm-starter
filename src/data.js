// THE ONE DOOR TO THE DATA. Nothing else in the app may read or write it.
//
// openData() takes the email from the checked login, finds that person on the team, and gives
// back functions already locked to their account. No function takes an account from the browser.
//
// ONE SAVE AT A TIME for each business. Every save goes through write(), which locks the business's row
// first, so two people saving at the same moment take turns. The second one then sees what the first one
// did. That is what makes the version check, "Won makes one client" and "always one owner" safe.
// The change and its history row are in one transaction, so you never get one without the other.
import { CHANGES } from './changes.js';
import { readClients } from './csv.js';
import { CLIENT, LEAD, STEP, TABLES, TEAMMATE, clean } from './fields.js';
import { fullCopy } from './full-copy.js';
import { Refusal } from './refusal.js';

const ONE = { clients: 'client', leads: 'lead', team: 'teammate' };
const GAP = 1024; // space left between cards, so a card can be dropped in between

// The app's own notes about the database. The only tables a full copy may leave out.
const NOT_COPIED = ['schema_changes', 'this_copy'];
// Stops a full copy that would leave a table out: one nobody added to TABLES, or one that is gone from the database.
// `sql` runs one query and gives back its rows. `coming`: tables that a database change still has to make.
export async function checkTables(sql, coming = []) {
  const found = (await sql('SELECT tablename FROM pg_tables WHERE schemaname = current_schema() ORDER BY tablename')).map((row) => row.tablename);
  const names = (list) => list.map((name) => `"${name}"`).join(', ');
  const left = found.filter((name) => !TABLES.includes(name) && !NOT_COPIED.includes(name));
  if (left.length) throw new Refusal(500, `A full copy would leave out ${names(left)}, so it stopped. Nothing was saved. Ask Claude to add it to OWN_TABLES in src/own-changes.js.`);
  const gone = TABLES.filter((name) => !found.includes(name) && !coming.includes(name));
  if (gone.length) throw new Refusal(500, `This database has no ${names(gone)} table any more, and it should. So a full copy would be missing it, and it stopped. Nothing was saved. Don't change anything else. Your database company may be able to go back to an earlier time.`);
  return found;
}

// Which database changes these rows have had. A full copy says so, so that a field which is missing from it can be told apart from
// one that didn't exist yet.
export const changesHad = async (sql) => (await sql('SELECT name FROM schema_changes ORDER BY name')).map((row) => row.name);

// Every row of every table, for the backup before a database change. A table which that change is about to make (`coming`)
// isn't there yet, so it has no rows. Any other missing table stops it.
export async function everyRow(sql, coming) {
  const found = await checkTables(sql, coming);
  const here = TABLES.filter((name) => found.includes(name));
  await sql(`LOCK TABLE ${here.join(', ')} IN SHARE MODE`); // nobody saves while we copy
  const tables = {};
  for (const name of TABLES) tables[name] = here.includes(name) ? await sql(`SELECT * FROM ${name} ORDER BY id`) : [];
  return tables;
}

// `needed` is only ever another list in the tests.
export async function openData(db, email, copy, { needed = CHANGES } = {}) {
  await checkDatabase(db, email, copy, needed);
  const { rows: [user] } = await db.query(
    `SELECT team.id, team.name, team.email, team.role, team.account_id, accounts.name AS account_name, accounts.color AS account_color
     FROM team JOIN accounts ON accounts.id = team.account_id
     WHERE team.email = $1 AND team.active = 1`, [email]);
  return user ? dataFor(db, user) : null;
}

// The first question on every request, before anyone's data is read: is this the right database, and does it have every
// change this app needs? If not, or if we can't tell, the app is closed. One that is AHEAD is fine: changes only add, so
// the app from before them still works.
async function checkDatabase(db, email, copy, needed) {
  const { rows: [found] } = await db.query('SELECT (SELECT max(copy) FROM this_copy) AS copy, (SELECT string_agg(name, chr(10)) FROM schema_changes) AS changes').catch((error) => {
    if (error instanceof Refusal) throw error; // not reached, and it already says so plainly
    if (error.code === '42P01') throw new Refusal(503, 'The database for this app is not set up yet.'); // it has no tables
    console.error('Could not check the database:', error.code ?? 'no code');
    throw new Refusal(503, "The app couldn't check its database, so it is closed. Being closed loses nothing. Try again in a minute. If it stays closed, tell the owner.");
  });
  if (found.copy !== copy) throw new Refusal(503, `This is the ${copy} app, but it is connected to a different copy's database. It is closed until that is fixed.`);
  const had = found.changes?.split('\n') ?? [];
  if (needed.every((name) => had.includes(name))) return;
  // Closed either way. This only decides who is shown the fix, and if we can't tell, it isn't shown.
  const { rows: [user] } = await db.query('SELECT role FROM team WHERE email = $1 AND active = 1', [email]).catch(() => ({ rows: [] }));
  if (user?.role !== 'owner') throw new Refusal(503, 'The app is closed for now, because an update isn\'t finished. Being closed loses nothing, but nothing new can be saved yet. Please tell the owner.');
  const fix = copy === 'local' ? 'stop the app with Control and C, then run: npm start' : `open a Terminal window in the app's folder and run this, then refresh this page: npm run ${copy}:db`;
  throw new Refusal(503, `The app is newer than its database, so it is closed until the database catches up. Being closed loses nothing, but nothing new can be saved yet. To fix it, ${fix}`);
}

function dataFor(db, user) {
  const account = user.account_id;
  const asker = (source) => async (text, ...values) => (await source.query(text, values)).rows;
  const read = asker(db);

  function ownerOnly(role = user.role) {
    if (role !== 'owner') throw new Refusal(403, 'Only the owner can do that.');
  }

  // Every save. `work` gets sql(), and the time on the database's clock.
  async function write(work, { owner = false } = {}) {
    if (owner) ownerOnly();
    return db.transaction(async (tx) => {
      const sql = asker(tx);
      await sql('SELECT id FROM accounts WHERE id = $1 FOR UPDATE', account);
      // We may have waited for someone else's save. It may have been the one that turned this person off.
      const [me] = await sql(`SELECT role, active, to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS now
        FROM team WHERE id = $1 AND account_id = $2`, user.id, account);
      if (!me?.active) throw new Refusal(403, 'You were just taken off this team. Nothing was saved.');
      if (owner) ownerOnly(me.role);
      return work(sql, me.now);
    }).catch(explain);
  }

  // ---- pieces every save uses. They only work inside write(). ----

  // Finds a record and checks the screen was up to date. inTrash says where it should be.
  async function findFresh(sql, table, id, version, inTrash = false) {
    if (!Number.isInteger(version)) throw new Refusal(400, 'The app did not say which version it was changing.');
    const [row] = await sql(`SELECT * FROM ${table} WHERE id = $1 AND account_id = $2`, id, account);
    if (!row || (table !== 'team' && Boolean(row.deleted_at) !== inTrash)) {
      throw new Refusal(row ? 409 : 404, row
        ? `This ${ONE[table]} was ${inTrash ? 'already restored' : 'moved to Trash'} by someone else.`
        : `That ${ONE[table]} isn't here any more.`, { gone: true });
    }
    if (row.version !== version) {
      throw new Refusal(409, `Someone else changed this ${ONE[table]} after you opened it. Nothing was overwritten.`, { current: show(row) });
    }
    return row;
  }

  // Adds rows, all or none. They travel as one JSON value, so a thousand rows is still one question.
  function insert(sql, table, rows) {
    const columns = Object.keys(rows[0]).join(', ');
    return sql(`INSERT INTO ${table} (${columns}) SELECT ${columns} FROM json_populate_recordset(CAST(NULL AS ${table}), $1) RETURNING *`, JSON.stringify(rows));
  }

  // One line of history for each record. `record_name` is the name before the change.
  const history = (sql, now, action, table, rows, before = null, after = null) => insert(sql, 'activity', rows.map((row) => ({
    account_id: account, client_id: { clients: row.id, leads: row.client_id }[table] ?? null, actor_id: user.id, actor_name: user.name,
    action, record_type: ONE[table], record_id: row.id, record_name: row.name,
    before: before && JSON.stringify(before), after: after && JSON.stringify(after), created_at: now,
  })));

  // Changes one record that findFresh() gave us. `log` is what the history shows, null for no line at all.
  async function change(sql, now, table, row, changes, action, log = changes) {
    if (log) await history(sql, now, action, table, [row], Object.fromEntries(Object.keys(log).map((key) => [key, row[key]])), log);
    const set = Object.keys(changes).map((key, i) => `${key} = $${i + 5}, `).join('');
    const [latest] = await sql(
      `UPDATE ${table} SET ${set}version = version + 1, updated_at = $4 WHERE id = $1 AND account_id = $2 AND version = $3 RETURNING *`,
      row.id, account, row.version, now, ...Object.values(changes));
    if (!latest) throw new Error(`A ${ONE[table]} changed during a save, which the lock should make impossible.`);
    return show(latest);
  }

  async function add(sql, now, table, record, log = record) {
    const [row] = await insert(sql, table, [{ id: crypto.randomUUID(), account_id: account, ...record, created_at: now, updated_at: now }]);
    await history(sql, now, 'added', table, [row], null, log);
    return show(row);
  }

  // ---- clients ----

  // COLLATE "C" is plain letter order. Without it, each database company sorts names its own way.
  const listClients = async () => (await read(
    'SELECT * FROM clients WHERE account_id = $1 AND deleted_at IS NULL ORDER BY lower(name COLLATE "C"), id', account)).map(show);

  async function addClient(input) {
    const record = clean(CLIENT, input);
    if (!record.name) throw new Refusal(400, "Name can't be empty.");
    return write((sql, now) => add(sql, now, 'clients', record));
  }

  async function saveClient(id, { version, changes }) {
    const wanted = clean(CLIENT, changes);
    return write(async (sql, now) => {
      const row = await findFresh(sql, 'clients', id, version);
      const changed = different(row, wanted);
      return changed ? change(sql, now, 'clients', row, changed, 'changed') : show(row);
    });
  }

  // ---- stages ----
  // Ask about a stage's `kind`. Its name belongs to the owner, who may change it.

  const listStages = (source) => source('SELECT id, name, kind, color, position FROM stages WHERE account_id = $1 ORDER BY position, id', account);

  async function findStage(sql, id) {
    const [stage] = await sql('SELECT id, name, kind FROM stages WHERE id = $1 AND account_id = $2', id, account);
    if (!stage) throw new Refusal(400, "That stage isn't here any more. Refresh the page and pick another.");
    return stage;
  }

  // ---- leads ----

  const listLeads = async () => (await read(
    'SELECT * FROM leads WHERE account_id = $1 AND deleted_at IS NULL ORDER BY position, id', account)).map(show);

  // Where a card lands: just above `beforeId`, or at the bottom of the column.
  async function positionIn(sql, stageId, beforeId, movingId) {
    const cards = await sql(
      'SELECT id, position FROM leads WHERE account_id = $1 AND stage_id = $2 AND deleted_at IS NULL AND id <> $3 ORDER BY position, id',
      account, stageId, movingId);
    const index = cards.findIndex((card) => card.id === beforeId);
    if (index === -1) return (cards.at(-1)?.position ?? 0) + GAP;
    if (index === 0) return cards[0].position - GAP;
    const middle = (cards[index - 1].position + cards[index].position) / 2;
    if (cards[index].position - cards[index - 1].position > 0.001) return middle;
    // No room left between these two. Space the whole column out again, in the same order.
    await sql(
      `UPDATE leads SET position = spaced.place * ${GAP}
       FROM (SELECT id, row_number() OVER (ORDER BY position, id) AS place FROM leads
             WHERE account_id = $1 AND stage_id = $2 AND deleted_at IS NULL) AS spaced
       WHERE leads.id = spaced.id AND leads.account_id = $1`, account, stageId);
    return positionIn(sql, stageId, beforeId, movingId);
  }

  async function addLead(input) {
    const record = clean(LEAD, input);
    if (!record.name) throw new Refusal(400, "Name can't be empty.");
    return write(async (sql, now) => {
      const stage = record.stage_id ? await findStage(sql, record.stage_id) : (await listStages(sql)).find(({ kind }) => kind === 'open');
      if (stage.kind === 'won') throw new Refusal(400, `Add the lead first, then move it to ${stage.name}. That is what makes the client.`);
      const { stage_id: _, ...typed } = record;
      return add(sql, now, 'leads', { ...typed, stage_id: stage.id, position: await positionIn(sql, stage.id, null, '') }, { ...typed, stage: stage.name });
    });
  }

  // Saves an edit, a drag, or both. `before_id` is the card it was dropped above, null for the bottom.
  async function saveLead(id, { version, changes = {}, before_id: beforeId }) {
    const wanted = clean(LEAD, changes);
    return write(async (sql, now) => {
      const row = await findFresh(sql, 'leads', id, version);
      const changed = different(row, wanted) ?? {};
      const { stage_id: stageId, ...log } = changed;
      const from = await findStage(sql, row.stage_id);
      const to = stageId && await findStage(sql, stageId);
      if (to) log.stage = to.name; // the history keeps the name as it is today, not the id
      if (beforeId !== undefined || to) changed.position = await positionIn(sql, stageId ?? row.stage_id, beforeId, id);
      if (!Object.keys(changed).length) return show(row);

      // The lead's phone goes to the client only if they have none.
      const givePhone = (client, { phone }) => phone && client && !client.phone && change(sql, now, 'clients', client, { phone }, 'changed');
      let madeClient = null;
      let inTrash = null;
      if (to?.kind === 'won' && row.client_id) {
        // Won before, but that client may have gone to Trash since. Tell the screen, so it can offer to bring them back.
        [inTrash = null] = await sql('SELECT id, name, version FROM clients WHERE id = $1 AND account_id = $2 AND deleted_at IS NOT NULL', row.client_id, account);
        if (!inTrash) await givePhone((await sql('SELECT * FROM clients WHERE id = $1 AND account_id = $2', row.client_id, account))[0], { ...row, ...changed });
      } else if (to?.kind === 'won') {
        const lead = { ...row, ...changed };
        let [client] = lead.email ? await sql('SELECT * FROM clients WHERE account_id = $1 AND email = $2 AND deleted_at IS NULL', account, lead.email) : [];
        if (!client) {
          madeClient = lead.name;
          [client] = await insert(sql, 'clients', [{ id: crypto.randomUUID(), account_id: account, name: lead.name, email: lead.email, phone: lead.phone,
            start_date: now.slice(0, 10), staff_notes: lead.staff_notes, created_at: now, updated_at: now }]);
          await history(sql, now, 'added', 'clients', [client], null, { name: lead.name, email: lead.email, ...(lead.phone && { phone: lead.phone }), from_lead: lead.name });
        }
        await givePhone(client, lead);
        changed.client_id = client.id;
        log.client_id = client.id;
      }
      // Moving a card up or down inside its column saves, but isn't worth a line in the history.
      const saved = await change(sql, now, 'leads', { ...row, stage: from.name }, changed, to ? 'moved' : 'changed', Object.keys(log).length ? log : null);
      return { ...saved, made_client: madeClient, client_in_trash: inTrash };
    });
  }

  // ---- next steps ----

  // The step is done. It gets its own line in the history, so it doesn't look like someone took it away. The next one can be
  // planned in the same save. A date with no words is a step too.
  function finishStep(table, id, { version, ...planned }) {
    const next = { next_step: '', next_step_date: '', ...clean(STEP, planned) };
    return write(async (sql, now) => {
      const row = await findFresh(sql, table, id, version);
      if (!row.next_step && !row.next_step_date) throw new Refusal(400, `This ${ONE[table]} has no next step to finish.`);
      return change(sql, now, table, row, next, 'finished');
    });
  }

  // ---- Trash ----

  const moveToTrash = (table, id, { version }) => write(async (sql, now) => {
    const row = await findFresh(sql, table, id, version);
    return change(sql, now, table, row, { deleted_at: now, deleted_by: user.name }, 'moved to Trash', {});
  });

  const restore = (table, id, { version }) => write(async (sql, now) => {
    const row = await findFresh(sql, table, id, version, true);
    return change(sql, now, table, row, { deleted_at: null, deleted_by: null }, 'restored', {});
  });

  async function listTrash() {
    const inTrash = async (type) => (await read(`SELECT * FROM ${type} WHERE account_id = $1 AND deleted_at IS NOT NULL ORDER BY id`, account)).map((row) => ({ type, ...show(row) }));
    const items = [...await inTrash('clients'), ...await inTrash('leads')];
    // Deleting one of these forever also deletes the rows that point at it in a table the owner added, if that table says so.
    const links = await read(`SELECT DISTINCT target.relname AS name FROM pg_constraint link JOIN pg_class target ON target.oid = link.confrelid
      WHERE link.contype = 'f' AND link.confdeltype = 'c' AND link.connamespace = to_regnamespace(current_schema()::text)`);
    return { items: items.sort((a, b) => b.deleted_at.localeCompare(a.deleted_at)), takesAlong: links.map((row) => row.name).filter((name) => ['clients', 'leads'].includes(name)) };
  }

  // Deletes for good, and blanks each person's details in the history. Returns how many.
  async function eraseRows(sql, now, table, rows) {
    if (!rows.length) return 0;
    const ids = rows.map((row) => row.id);
    await sql("UPDATE activity SET before = NULL, after = NULL, record_name = '(erased)' WHERE account_id = $1 AND record_type = $2 AND record_id = ANY ($3)", account, ONE[table], ids);
    await history(sql, now, 'deleted forever', table, rows.map((row) => ({ ...row, name: '(erased)' })));
    if (table === 'clients') await sql('UPDATE leads SET client_id = NULL, version = version + 1 WHERE account_id = $1 AND client_id = ANY ($2)', account, ids);
    await sql(`DELETE FROM ${table} WHERE account_id = $1 AND deleted_at IS NOT NULL AND id = ANY ($2)`, account, ids);
    return rows.length;
  }

  const erase = (table, id, { version }) => write(async (sql, now) => (
    { erased: await eraseRows(sql, now, table, [await findFresh(sql, table, id, version, true)]) }
  ), { owner: true });

  // Erases exactly what the owner was shown: each item's type, id and version. Never "everything older than this time":
  // two people's saves can finish in a different order than they started, so a time can take something nobody saw.
  // Anything restored or changed since then has a new version, so it stays, and `left` says how many did.
  const emptyTrash = ({ items }) => write(async (sql, now) => {
    const fine = Array.isArray(items) && items.every((item) => ['leads', 'clients'].includes(item?.type) && typeof item.id === 'string' && !item.id.includes('\0') && Number.isInteger(item.version) && Math.abs(item.version) < 2 ** 31);
    if (!fine) throw new Refusal(400, 'Open Trash first, then empty it.');
    let erased = 0;
    let left = 0;
    for (const table of ['leads', 'clients']) {
      const shown = new Map(items.filter((item) => item.type === table).map((item) => [item.id, item.version]));
      const rows = await sql(`SELECT * FROM ${table} WHERE account_id = $1 AND id = ANY ($2) ORDER BY id`, account, [...shown.keys()]);
      const same = rows.filter((row) => row.deleted_at && row.version === shown.get(row.id));
      erased += await eraseRows(sql, now, table, same);
      left += rows.length - same.length;
    }
    return { erased, left };
  }, { owner: true });

  // ---- history ----

  async function listHistory({ type = '', id = '', before = '' }) {
    const start = Number.parseInt(before, 10);
    const rows = await read(
      `SELECT id, actor_name, action, record_type, record_id, record_name, before, after, created_at FROM activity
       WHERE account_id = $1 AND ($2 = '' OR (record_type = $2 AND record_id = $3)) AND (CAST($4 AS BIGINT) = 0 OR id < CAST($4 AS BIGINT))
         AND ($5 = 'owner' OR record_type <> 'teammate')
       ORDER BY id DESC LIMIT 51`, account, type.replaceAll('\0', ''), id.replaceAll('\0', ''), Number.isSafeInteger(start) ? start : 0, user.role);
    const items = rows.slice(0, 50).map((row) => ({ ...row, before: JSON.parse(row.before), after: JSON.parse(row.after) }));
    return { items, more: rows.length > 50 };
  }

  // ---- import and export ----

  // Reads the file and decides, row by row, what would happen. The preview and the real import both use this.
  async function planImport(sql, { csv }) {
    const { rows, ignored } = readClients(csv);
    const existing = await sql('SELECT name, business, email, deleted_at FROM clients WHERE account_id = $1', account);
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

  async function previewImport(input) {
    ownerOnly();
    return planImport(read, input);
  }

  const runImport = (input) => write(async (sql, now) => {
    const plan = await planImport(sql, input);
    if (plan.counts.new !== input.expected) throw new Refusal(409, 'The client list changed since the preview. Nothing was imported. Look at the new preview.');
    if (!plan.counts.new) return { added: 0 };
    const blank = Object.fromEntries(Object.keys(CLIENT).map((key) => [key, key === 'status' ? 'Active' : '']));
    const fresh = plan.rows.filter((item) => item.result === 'new').map(({ client }) => ({ id: crypto.randomUUID(), client }));
    await insert(sql, 'clients', fresh.map(({ id, client }) => ({ id, account_id: account, ...blank, ...client, created_at: now, updated_at: now })));
    await insert(sql, 'activity', fresh.map(({ id, client }) => ({
      account_id: account, client_id: id, actor_id: user.id, actor_name: user.name, action: 'imported', record_type: 'client',
      record_id: id, record_name: client.name, after: JSON.stringify(client), created_at: now,
    })));
    return { added: fresh.length };
  }, { owner: true });

  const exportAll = () => write(async (sql, now) => {
    await checkTables(sql);
    const tables = {};
    for (const table of TABLES) {
      tables[table] = await sql(`SELECT * FROM ${table} WHERE ${table === 'accounts' ? 'id' : 'account_id'} = $1 ORDER BY id`, account);
    }
    await insert(sql, 'activity', [{ account_id: account, actor_id: user.id, actor_name: user.name, action: 'exported',
      record_type: 'account', record_id: account, record_name: 'Everything', created_at: now }]);
    return fullCopy(tables, await changesHad(sql), now);
  }, { owner: true });

  // ---- team ----

  async function listTeam() {
    ownerOnly();
    return (await read('SELECT * FROM team WHERE account_id = $1 ORDER BY active DESC, lower(name COLLATE "C"), id', account)).map(show);
  }

  async function addTeammate(input) {
    ownerOnly();
    const record = clean(TEAMMATE, input);
    for (const field of ['name', 'email', 'role']) if (!record[field]) throw new Refusal(400, 'A teammate needs a name, an email and a role.');
    return write((sql, now) => add(sql, now, 'team', record), { owner: true });
  }

  async function saveTeammate(id, { version, changes }) {
    ownerOnly();
    const wanted = clean(TEAMMATE, changes);
    if ('email' in wanted) throw new Refusal(400, 'To change an email, turn this person off and add them again.');
    return write(async (sql, now) => {
      const row = await findFresh(sql, 'team', id, version);
      const changed = different(row, wanted);
      if (!changed) return show(row);
      const saved = await change(sql, now, 'team', row, changed, 'changed');
      const [{ owners }] = await sql("SELECT count(*) AS owners FROM team WHERE account_id = $1 AND role = 'owner' AND active = 1", account);
      if (!owners) throw new Refusal(400, 'There has to be at least one owner who can sign in.'); // and nothing above is kept
      return saved;
    }, { owner: true });
  }

  return {
    me: async () => ({
      name: user.name, email: user.email, role: user.role,
      account: { name: user.account_name, color: user.account_color }, stages: await listStages(read),
    }),
    listClients, addClient, saveClient,
    listLeads, addLead, saveLead,
    finishStep, listTrash, moveToTrash, restore, erase, emptyTrash,
    listHistory, previewImport, runImport, exportAll,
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
  if (error.constraint === 'clients_one_email') throw new Refusal(409, 'Another client already has that email address.');
  if (error.constraint === 'team_one_email') throw new Refusal(409, "That email can't be added because it is already in use.");
  throw error;
}
