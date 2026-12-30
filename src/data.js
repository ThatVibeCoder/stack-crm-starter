// THE ONE DOOR TO THE DATA. Nothing else in the app may read or write it.
//
// openData() takes the email from the checked login, finds that person on the team, and gives
// back functions already locked to their account. No function takes an account from the browser.
//
// ONE SAVE AT A TIME for each business. Every save goes through write(), which locks the business's row
// first, so two people saving at the same moment take turns. The second one then sees what the first one
// did. That is what makes the version check, "Won makes one client" and "always one owner" safe.
// The change and its history row are in one transaction, so you never get one without the other.
import { PLATFORMS, validatePost, validateZone, validateWeekly, isOpening, instants, local } from '../public/content-rules.js';
import { CHANGES } from './changes.js';
import { readClients } from './csv.js';
import { AGENT_STEP, BUSINESS, CLIENT, EXECUTION_FINISH, EXECUTION_START, LEAD, MEETING, PLAN, STAGE, STEP, TABLES, TASK, TEAMMATE, TO_DO, clean, stageWords, taskLines, taskNames } from './fields.js';
import { fullCopy } from './full-copy.js';
import { dueMonths, inOrder, summary, tasksFrom, todayFor } from './months.js';
import { Refusal } from './refusal.js';

const STAFF_HISTORY = "record_type NOT IN ('teammate', 'setup', 'content-setting') AND action <> 'exported'";
const UNFINISHED = "finished_at IS NULL AND created_at::timestamptz <= now() - interval '24 hours'";
const ONE = { executions: 'execution', content_connections: 'content-setting', content_brands: 'content-setting', content_profiles: 'content-setting', content_posts: 'content-post', accounts: 'business', setup: 'setup', meetings: 'meeting', clients: 'client', leads: 'lead', team: 'teammate', plans: 'plan', stages: 'stage', tasks: 'task', to_dos: 'to-do' }; // tasks: a month's work. to_dos: the task list
const called = (table) => (table === 'to_dos' ? 'task' : ONE[table]); // in a message to a person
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

// `today` is the date where this person is: see todayFor() in months.js. `needed` is only ever another list in the tests.
export async function openData(db, email, copy, { needed = CHANGES, today = todayFor() } = {}) {
  await checkDatabase(db, email, copy, needed);
  const { rows: [user] } = await db.query(
    `SELECT team.id, team.name, team.email, team.role, team.account_id, accounts.name AS account_name, accounts.color AS account_color
     FROM team JOIN accounts ON accounts.id = team.account_id
     WHERE team.email = $1 AND team.active = 1`, [email]);
  return user ? dataFor(db, user, today, copy) : null;
}

// A backup can predate an accepted submission. Never treat its Review cards
// as permission to send again. The restore transaction retires all old links.
export const RETIRE_POSTING = `UPDATE content_connections SET enabled=false, ready=false, links='{}', generation='',
  revision='', challenge=NULL, expires=NULL, operator_id=NULL, site=NULL;
UPDATE content_posts SET restored=true WHERE state <> 'posted';`;

// Also covers an older SQL file generated before this safeguard existed.
export const afterRestore = tx => tx.query(RETIRE_POSTING);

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

function dataFor(db, user, today, copy) {
  const account = user.account_id;
  const asker = (source) => async (text, ...values) => (await source.query(text, values)).rows;
  const read = asker(db);

  function ownerOnly(role = user.role) {
    if (role !== 'owner') throw new Refusal(403, 'Only the owner can do that.');
  }

  // Every save. `work` gets sql(), and the time on the database's clock.
  async function write(work, { owner = false, member = false } = {}) {
    if (owner) ownerOnly();
    return db.transaction(async (tx) => {
      const sql = asker(tx);
      await sql('SELECT id FROM accounts WHERE id = $1 FOR UPDATE', account);
      // We may have waited for someone else's save. It may have been the one that turned this person off.
      const [me] = await sql(`SELECT role, active, to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS now
        FROM team WHERE id = $1 AND account_id = $2`, user.id, account);
      if (!me?.active) throw new Refusal(403, 'You were just taken off this team. Nothing was saved.');
      if (owner) ownerOnly(me.role);
      if (member && me.role !== 'member') throw new Refusal(403, 'Only local staff can file an agent draft.');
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
        ? `This ${called(table)} was ${inTrash ? 'already restored' : 'moved to Trash'} by someone else.`
        : `That ${called(table)} isn't here any more.`, { gone: true });
    }
    if (table === 'meetings' && !inTrash) await checkParent(sql, row);
    if (row.version !== version) {
      throw new Refusal(409, `Someone else changed this ${called(table)} after you opened it. Nothing was overwritten.`, { current: show(row) });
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
    account_id: account, client_id: { clients: row.id, leads: row.client_id, tasks: row.client_id, to_dos: row.client_id, meetings: row.client_id }[table] ?? null, actor_id: user.id, actor_name: user.name,
    action, record_type: ONE[table], record_id: row.id, record_name: row.name ?? row.title,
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

  const uuid = (s) => typeof s === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s);

  // The form keeps its request number until it hears back. Scope it to this login and table so
  // it can never pick an existing id. Check under the same lock as the insert, including after erasure.
  async function writeAdd(table, request, record, create) {
    if (request === undefined) return write(create);
    if (!uuid(request)) throw new Refusal(400, 'Invalid request number.');
    const bytes = new TextEncoder().encode(JSON.stringify([account, user.id, table, request]));
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const id = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
    return write(async (sql, now) => {
      const [saved] = await sql(`SELECT r.* FROM activity a LEFT JOIN ${table} r ON r.account_id = a.account_id AND r.id = a.record_id
        WHERE a.account_id = $1 AND a.record_type = $2 AND a.record_id = $3 AND a.action = 'added'`, account, ONE[table], id);
      if (!saved) return create(sql, now, id);
      if (!saved.id || saved.deleted_at || different(saved, record)) throw new Refusal(409, 'That was already added and has changed. Check the list before adding another.');
      return show(saved);
    });
  }

  async function add(sql, now, table, record, log = record, action = 'added', id = crypto.randomUUID()) {
    const [row] = await insert(sql, table, [{ id, account_id: account, ...record, created_at: now, updated_at: now }]);
    await history(sql, now, action, table, [row], null, log);
    return show(row);
  }

  // ---- clients ----

  // COLLATE "C" is plain letter order. Without it, each database company sorts names its own way.
  const listClients = async () => (await read(
    'SELECT * FROM clients WHERE account_id = $1 AND deleted_at IS NULL ORDER BY lower(name COLLATE "C"), id', account)).map(show);

  async function addClient({ request, ...input }) {
    const record = clean(CLIENT, input);
    if (!record.name) throw new Refusal(400, "Name can't be empty.");
    return writeAdd('clients', request, record, async (sql, now, id) => {
      const { log } = await checkClient(sql, {}, record);
      const saved = await add(sql, now, 'clients', record, log, 'added', id);
      await settleMonths(sql, now, saved, { status: saved.status });
      return saved;
    });
  }

  async function saveClient(id, { version, changes }) {
    const wanted = clean(CLIENT, changes);
    return write(async (sql, now) => {
      const row = await findFresh(sql, 'clients', id, version);
      const changed = different(row, wanted);
      if (!changed) return show(row);
      const { log, was } = await checkClient(sql, row, changed);
      await openDue(sql, now, [row]); // before the change, so it can't alter a month that has already begun
      const saved = await change(sql, now, 'clients', { ...row, ...was }, changed, 'changed', log);
      await settleMonths(sql, now, saved, row);
      return saved;
    });
  }

  // Checks a client's plan, teammate and dates. Gives back what the history shows: names as they are today, not ids.
  async function checkClient(sql, row, changed) {
    const { plan_id: planId, looked_after_by: personId, ...log } = changed;
    const was = {};
    const nameOf = async (table, id) => (id ? (await sql(`SELECT name, active FROM ${table} WHERE id = $1 AND account_id = $2`, id, account))[0] : undefined);
    if (planId !== undefined) {
      const plan = await nameOf('plans', planId);
      if (planId && !plan?.active) throw new Refusal(400, "That plan isn't offered any more. Pick another.");
      log.plan = plan?.name ?? '';
      was.plan = (await nameOf('plans', row.plan_id))?.name ?? '';
    }
    if (personId !== undefined) {
      const person = await nameOf('team', personId);
      if (personId && !person?.active) throw new Refusal(400, "That person isn't on the team any more. Pick another.");
      log.looked_after = person?.name ?? '';
      was.looked_after = (await nameOf('team', row.looked_after_by))?.name ?? '';
    }
    const { start_date: start, end_date: end } = { ...row, ...changed };
    if (start && end && end < start) throw new Refusal(400, 'The end date is before the start date.');
    return { log, was };
  }

  // ---- monthly work ----
  // Nothing runs on a timer. A month is made the first time anyone opens the page after it begins, or just before a change
  // to the client or the plan. The rules are in months.js.

  const itemsOf = (sql, planIds) => sql('SELECT plan_id, name, monthly FROM plan_items WHERE account_id = $1 AND plan_id = ANY ($2) ORDER BY position', account, planIds);

  // Clients who have a month to open, each with those months.
  async function findDue(sql, clients) {
    const lasts = await sql('SELECT client_id, max(ends_on COLLATE "C") AS ends_on FROM months WHERE account_id = $1 AND client_id = ANY ($2) GROUP BY client_id', account, clients.map((client) => client.id));
    const last = new Map(lasts.map((month) => [month.client_id, month]));
    return clients.map((client) => ({ client, due: dueMonths(client, last.get(client.id), today) })).filter(({ due }) => due.length);
  }

  async function makeMonths(sql, now, found) {
    if (!found.length) return;
    const planIds = found.map(({ client }) => client.plan_id);
    const names = new Map((await sql('SELECT id, name FROM plans WHERE account_id = $1 AND id = ANY ($2)', account, planIds)).map((plan) => [plan.id, plan.name]));
    const months = found.flatMap(({ client, due }) => due.map((month) => (
      { id: crypto.randomUUID(), account_id: account, client_id: client.id, ...month, plan_name: names.get(client.plan_id) })));
    await insert(sql, 'months', months);
    const planOf = new Map(found.map(({ client }) => [client.id, client.plan_id]));
    await fillMonths(sql, now, months.filter(({ kind }) => kind === 'full' || kind === 'part'), planOf);
  }

  // Copies the plan's tasks in, so changing the plan later can't touch them.
  async function fillMonths(sql, now, months, planOf) {
    if (!months.length) return;
    const items = await itemsOf(sql, [...planOf.values()]);
    const tasks = months.flatMap((month) => tasksFrom(items.filter((item) => item.plan_id === planOf.get(month.client_id))).map((task, i) => (
      { id: crypto.randomUUID(), account_id: account, client_id: month.client_id, month_id: month.id, ...task, position: i + 1, created_at: now, updated_at: now })));
    if (tasks.length) await insert(sql, 'tasks', tasks);
  }

  const openDue = async (sql, now, clients) => makeMonths(sql, now, await findDue(sql, clients));

  // After a client was added, changed or restored, or their plan was. `before` is how the client was.
  // A month that has begun stays as it is. Two can still be made again, and only if nobody has touched them: one that begins
  // today or later, and one made today for a client who was just set up, so a wrong plan or start date can be put right.
  async function settleMonths(sql, now, client, before, { cameBack = false, planChanged = false } = {}) {
    const had = await sql('SELECT * FROM months WHERE account_id = $1 AND client_id = $2 ORDER BY starts_on COLLATE "C"', account, client.id);
    const matters = planChanged || cameBack || ['plan_id', 'status', 'start_date'].some((key) => before[key] !== client[key]);
    // Active again from a day still to come: the paused month they are in goes, so nothing is owed until then.
    const startsLater = client.status === 'Active' && client.start_date > today;
    const again = matters ? had.filter((month) => !month.touched && (month.starts_on >= today || month.set_up_on === today
      || (startsLater && month.kind === 'paused' && month.ends_on >= today))) : [];
    if (again.length) {
      const ids = again.map((month) => month.id);
      await sql('DELETE FROM tasks WHERE account_id = $1 AND month_id = ANY ($2)', account, ids);
      await sql('DELETE FROM months WHERE account_id = $1 AND id = ANY ($2)', account, ids);
    }
    const left = had.filter((month) => !again.includes(month));
    // Paused, brought back or in Trash partway, so it can't be held to a whole month's work. For someone back from Trash that
    // counts from the day they went in. Any month still running then, or later, is only a part one.
    const since = cameBack ? before.deleted_at.slice(0, 10) : before.status !== client.status && today;
    if (since) await sql(`UPDATE months SET kind = 'part' WHERE account_id = $1 AND client_id = $2 AND kind = 'full' AND ends_on COLLATE "C" >= $3`, account, client.id, since);
    // The end date had passed and now it is gone or different: the month it cut short was only a part one.
    if (before.end_date && before.end_date < today && before.end_date !== client.end_date) {
      await sql(`UPDATE months SET kind = 'part' WHERE account_id = $1 AND client_id = $2 AND kind = 'full' AND starts_on COLLATE "C" <= $3 AND ends_on COLLATE "C" > $3`, account, client.id, before.end_date);
    }
    const month = left.find(({ starts_on: start, ends_on: end }) => start <= today && today <= end);
    if (!month) {
      const gap = before.status === 'Past' ? 'paused' : 'not recorded'; // nothing was missed while they weren't a client
      return makeMonths(sql, now, [{ client, due: dueMonths(client, left.at(-1), today, { entering: true, gap }) }].filter(({ due }) => due.length));
    }
    if (month.kind === 'paused' && client.status === 'Active' && client.plan_id) {
      const [plan] = await sql('SELECT name FROM plans WHERE id = $1 AND account_id = $2', client.plan_id, account);
      await sql("UPDATE months SET kind = 'part', plan_name = $3 WHERE id = $1 AND account_id = $2", month.id, account, plan.name);
      await fillMonths(sql, now, [month], new Map([[client.id, client.plan_id]]));
    }
    return undefined;
  }

  const monthlyClients = (sql) => sql("SELECT * FROM clients WHERE account_id = $1 AND deleted_at IS NULL AND status <> 'Past' ORDER BY id", account);

  // Looks first without the lock, because most of the time there is nothing to open. Then looks again inside it.
  async function openMonths() {
    if (!(await findDue(read, await monthlyClients(read))).length) return { opened: 0 };
    return write(async (sql, now) => {
      const found = await findDue(sql, await monthlyClients(sql));
      await makeMonths(sql, now, found);
      return { opened: found.reduce((sum, { due }) => sum + due.length, 0) };
    });
  }

  // One question, so a save halfway through can't leave a month here without its tasks.
  async function listMonths() {
    const all = (query) => `(SELECT coalesce(json_agg(one), '[]') FROM (${query}) AS one)`;
    const theirs = "SELECT id FROM clients WHERE account_id = $1 AND deleted_at IS NULL AND status <> 'Past'";
    const [lists] = await read(`SELECT
      ${all(`SELECT * FROM clients WHERE account_id = $1 AND id IN (${theirs})`)} AS clients,
      ${all('SELECT id, name FROM plans WHERE account_id = $1')} AS plans,
      ${all('SELECT plan_id, name, monthly FROM plan_items WHERE account_id = $1')} AS items,
      ${all('SELECT id, name, active FROM team WHERE account_id = $1')} AS team,
      ${all(`SELECT * FROM months WHERE account_id = $1 AND client_id IN (${theirs})`)} AS months,
      ${all(`SELECT tasks.id, tasks.client_id, tasks.month_id, tasks.item, tasks.name, tasks.position, tasks.done_on, tasks.done_by, tasks.version FROM tasks
        JOIN months ON months.id = tasks.month_id WHERE tasks.account_id = $1 AND tasks.client_id IN (${theirs}) AND tasks.removed = 0
        AND (tasks.done_on = '' OR months.ends_on COLLATE "C" >= $2) ORDER BY tasks.position, tasks.id`)} AS tasks`, account, today);
    const found = Object.fromEntries(Object.entries(lists).map(([name, rows]) => [name, JSON.parse(rows)])); // db.js leaves JSON as text
    const nameOf = (rows, id) => rows.find((row) => row.id === id)?.name ?? '';
    const byClient = (rows) => Map.groupBy(rows, (row) => row.client_id);
    const months = byClient(found.months);
    const tasks = byClient(found.tasks);
    const lastOf = (client) => (months.get(client.id) ?? []).reduce((last, month) => (last && last.ends_on > month.ends_on ? last : month), undefined);
    const due = new Map(found.clients.map((client) => [client.id, dueMonths(client, lastOf(client), today)]));
    // Dashboard counts work before This month opens it. Run the same rules in memory,
    // keeping the preview separate so nobody can try to tick a task that hasn't been saved yet.
    function work(client) {
      const had = months.get(client.id) ?? [];
      const list = tasks.get(client.id) ?? [];
      const actual = summary(client, had, list, today);
      const next = due.get(client.id).at(-1);
      if (!next || !['full', 'part'].includes(next.kind)) return actual;
      const planned = tasksFrom(found.items.filter((item) => item.plan_id === client.plan_id));
      const { state, month } = summary(client, [...had, { ...next, id: null }],
        [...list, ...planned.map((task) => ({ ...task, month_id: null }))], today);
      if (!month) return actual; // the client's end date has passed
      const { kind, owed, done, days_left } = month;
      return { ...actual, preview: { state, month: { kind, owed, done, days_left } } };
    }
    return {
      today,
      to_open: found.clients.reduce((sum, client) => sum + due.get(client.id).length, 0),
      clients: inOrder(found.clients.map((client) => ({
        id: client.id, name: client.name, business: client.business, status: client.status, start_date: client.start_date, end_date: client.end_date,
        plan: nameOf(found.plans, client.plan_id), looked_after_by: nameOf(found.team, client.looked_after_by), is_mine: client.looked_after_by === user.id,
        needs_someone: found.team.some((one) => one.id === client.looked_after_by && !one.active), // turned off under Team
        ...work(client),
      }))),
    };
  }

  // The client a month or a task belongs to. In Trash, nothing about them can change.
  async function clientOf(sql, clientId) {
    const [client] = await sql('SELECT id, name, end_date FROM clients WHERE id = $1 AND account_id = $2 AND deleted_at IS NULL', clientId, account);
    if (!client) throw new Refusal(409, 'This client was moved to Trash by someone else.', { gone: true });
    return client;
  }
  const touch = (sql, monthId) => sql('UPDATE months SET touched = 1 WHERE id = $1 AND account_id = $2', monthId, account);

  async function addTasks(monthId, input) {
    const names = taskNames(input.names);
    // Each pasted list has an id of its own, and its tasks' ids start with it. So if the answer got lost and the same list
    // comes again, only what isn't here yet is added.
    const { paste = crypto.randomUUID() } = input;
    if (typeof paste !== 'string' || !/^[\w-]{16,40}$/.test(paste)) throw new Refusal(400, 'The app sent something it should not have.');
    return write(async (sql, now) => {
      const [month] = await sql('SELECT * FROM months WHERE id = $1 AND account_id = $2', monthId, account);
      if (!month) throw new Refusal(404, 'That month was just made again, because the plan or the client changed. Refresh the page.', { gone: true });
      const client = await clientOf(sql, month.client_id);
      if (month.kind === 'paused' || month.kind === 'not recorded') throw new Refusal(400, `Nothing is owed for this month, because it is ${month.kind}.`);
      if (month.ends_on < today) throw new Refusal(400, 'That month is over. Add it to the month they are in now.');
      if (client.end_date && client.end_date < today) throw new Refusal(400, `${client.name}'s last day has passed, so a new task wouldn't show. If they are staying, change their end date first.`);
      const [{ count, last }] = await sql('SELECT CAST(count(*) AS INTEGER) AS count, max(position) AS last FROM tasks WHERE month_id = $1 AND account_id = $2', month.id, account);
      const sent = await sql('SELECT name, removed FROM tasks WHERE month_id = $1 AND account_id = $2 AND starts_with(id, $3)', month.id, account, `${paste}-`);
      const here = sent.filter((task) => !task.removed).map((task) => task.name); // one taken off since then can be added again
      const fresh = names.filter((name) => { const at = here.indexOf(name); if (at >= 0) here.splice(at, 1); return at < 0; });
      if (!fresh.length) return { added: names.length };
      if (count + fresh.length > 500) throw new Refusal(400, 'A month can hold 500 tasks at most.');
      const rows = await insert(sql, 'tasks', fresh.map((name, i) => (
        { id: `${paste}-${sent.length + i + 1}`, account_id: account, client_id: client.id, month_id: month.id, name, position: (last ?? 0) + i + 1, created_at: now, updated_at: now })));
      await touch(sql, month.id);
      await history(sql, now, 'added', 'tasks', rows.map((row) => ({ ...row, name: `${row.name} for ${client.name}` })));
      return { added: names.length };
    });
  }

  // Ticks a task off, or takes it off the list. `false` undoes either one.
  async function saveTask(id, { version, changes }) {
    const wanted = clean(TASK, changes);
    if (Object.keys(wanted).length !== 1) throw new Refusal(400, 'Change one thing about a task at a time.');
    return write(async (sql, now) => {
      const row = await findFresh(sql, 'tasks', id, version);
      const client = await clientOf(sql, row.client_id);
      if ('done' in wanted && row.removed) throw new Refusal(409, 'This task was removed by someone else.', { gone: true });
      const [changed, action] = 'removed' in wanted
        ? [wanted.removed !== row.removed && { removed: wanted.removed }, wanted.removed ? 'removed' : 'put back']
        : [wanted.done !== Number(Boolean(row.done_on)) && (wanted.done ? { done_on: today, done_by: user.name } : { done_on: '', done_by: '' }), wanted.done ? 'finished' : 'reopened'];
      if (!changed) return show(row);
      await touch(sql, row.month_id);
      await history(sql, now, action, 'tasks', [{ ...row, name: `${row.name} for ${client.name}` }]);
      return change(sql, now, 'tasks', row, changed, action, null);
    });
  }

  // ---- new client setup ----

  const setup = async (sql) => {
    const [row] = await sql('SELECT setup_steps AS steps, setup_version AS version FROM accounts WHERE id = $1', account);
    return { ...row, steps: row.steps ?? 'Send a welcome email\nBook a kickoff call\nAsk for files and access' };
  };
  async function getSetup() {
    ownerOnly();
    return setup(read);
  }
  const saveSetup = ({ version, steps }) => write(async (sql, now) => {
    const was = await setup(sql);
    if (version !== was.version) throw new Refusal(409, 'Someone changed the setup steps. Open them again before saving.');
    const next = taskLines(steps);
    if (next === was.steps) return was;
    await sql('UPDATE accounts SET setup_steps = $2, setup_version = setup_version + 1 WHERE id = $1', account, next);
    await history(sql, now, 'changed', 'setup', [{ id: account, name: 'steps for new clients' }], { steps: was.steps }, { steps: next });
    return { version: version + 1, steps: next };
  }, { owner: true });

  // Only called in the transaction that creates the client. Linking an existing client never runs setup again.
  async function startSetup(sql, now, client) {
    const { steps } = await setup(sql);
    if (!steps) return;
    const tasks = await insert(sql, 'to_dos', steps.split('\n').map((name, i) => ({
      id: crypto.randomUUID(), account_id: account, client_id: client.id, name, setup_position: i + 1, created_at: now, updated_at: now,
    })));
    await history(sql, now, 'added', 'to_dos', tasks);
  }

  // ---- the task list ----
  // Everyone on the team sees and changes every one, as with clients and leads. "My tasks" is the ones with your name on them.

  // The open ones, and the last 50 done. One about someone in Trash waits there with them.
  async function listToDos() {
    const items = await read(`SELECT to_dos.*, team.name AS person, clients.name AS client, leads.name AS lead,
        row_number() OVER (PARTITION BY to_dos.status = 'Done' ORDER BY to_dos.updated_at DESC, to_dos.id) AS place
      FROM to_dos LEFT JOIN team ON team.id = to_dos.person_id AND team.account_id = to_dos.account_id
        LEFT JOIN clients ON clients.id = to_dos.client_id LEFT JOIN leads ON leads.id = to_dos.lead_id
      WHERE to_dos.account_id = $1 AND to_dos.deleted_at IS NULL AND clients.deleted_at IS NULL AND leads.deleted_at IS NULL
      ORDER BY to_dos.created_at, to_dos.setup_position, to_dos.id`, account);
    return { my_id: user.id, items: items.filter((row) => row.status !== 'Done' || row.place <= 50).map(({ place: _, ...row }) => ({ ...show(row), is_mine: row.person_id === user.id })) };
  }

  const personName = async (sql, id) => (id ? (await sql('SELECT name, active FROM team WHERE id = $1 AND account_id = $2', id, account))[0] : undefined);
  // Checks who has it and who it is about. Gives back what the history shows. It never names the client or lead, because deleting
  // them forever blanks only their own lines.
  async function checkToDo(sql, row, changed) {
    const { person_id: personId, client_id: _, lead_id: __, ...log } = changed;
    const was = {};
    if (personId !== undefined) {
      const person = await personName(sql, personId);
      if (personId && !person?.active) throw new Refusal(400, "That person isn't on the team any more. Pick another.");
      log.person = person?.name ?? '';
      was.person = (await personName(sql, row.person_id))?.name ?? '';
    }
    const now = { ...row, ...changed };
    if (now.client_id && now.lead_id) throw new Refusal(400, 'A task can be for a client or a lead, not both.');
    if (row.meeting_id && ('client_id' in changed || 'lead_id' in changed)) throw new Refusal(400, 'This task belongs to the person on the meeting.');
    await checkParent(sql, now);
    if ('client_id' in changed || 'lead_id' in changed) {
      const kind = (one) => (one.client_id ? 'a client' : one.lead_id ? 'a lead' : '');
      [was.linked_to, log.linked_to] = [kind(row), kind(now)];
    }
    return { log, was };
  }
  async function checkParent(sql, row) {
    for (const [table, id] of [['clients', row.client_id], ['leads', row.lead_id]]) {
      if (id && !(await sql(`SELECT 1 FROM ${table} WHERE id = $1 AND account_id = $2 AND deleted_at IS NULL`, id, account)).length) throw new Refusal(409, `That ${ONE[table]} isn't here any more. They may be in Trash.`);
    }
  }
  // Null in the database when there is none, because it points at a real row.
  const linksOf = (wanted) => ({ ...wanted, ...('client_id' in wanted && { client_id: wanted.client_id || null }), ...('lead_id' in wanted && { lead_id: wanted.lead_id || null }) });
  const ended = (by) => ({ done_on: today, done_by: by });

  // What the status becomes after a person's change. `picked` is Open, On hold, Done or nothing.
  function statusAfter(row, picked, personId = row.person_id) {
    if (picked && picked !== 'Open') return picked;
    const moved = personId !== row.person_id;
    if (!picked && (['On hold', 'Done'].includes(row.status) || (row.status === 'Agent on it' && !moved) || (row.status === 'Needs a person' && personId))) return row.status;
    return personId ? 'To do' : 'New';
  }
  function withStatus(row, { status: picked, ...wanted }) {
    const status = statusAfter(row, picked, wanted.person_id);
    return { ...wanted, status, agent: status === 'Agent on it' ? row.agent : '', question: status === 'Needs a person' ? row.question : '',
      ...(status !== 'Done' ? { done_on: '', done_by: '' } : row.status !== 'Done' && ended(user.name)) };
  }

  async function addToDo({ request, ...input }) {
    const wanted = linksOf(clean(TO_DO, input));
    if (!wanted.name) throw new Refusal(400, "What needs doing can't be empty.");
    const record = withStatus({ person_id: '' }, wanted);
    // A retry the next day must keep the original completion date and byline.
    return writeAdd('to_dos', request, { ...wanted, status: record.status }, (sql, now, id) => newToDo(sql, now, record, { id }));
  }

  async function newToDo(sql, now, record, { id, ...source }) {
    const { log } = await checkToDo(sql, {}, record);
    return add(sql, now, 'to_dos', { ...record, ...source }, log, 'added', id);
  }

  async function saveToDo(id, { version, changes }) {
    const wanted = linksOf(clean(TO_DO, changes));
    return write(async (sql, now) => {
      const row = await findFresh(sql, 'to_dos', id, version);
      const changed = different(row, withStatus(row, wanted));
      if (!changed) return show(row);
      const { log, was } = await checkToDo(sql, row, changed);
      const action = changed.status === 'Done' ? 'finished' : row.status === 'Done' && changed.status ? 'reopened' : 'changed';
      return change(sql, now, 'to_dos', { ...row, ...was }, changed, action, log);
    });
  }

  // What an agent does with a task: takes it, leaves a note, finishes it, or hands it to a person with a question. The lock in
  // write() means two agents can't take the same one. Only the agent that has it can do the rest.
  async function agentStep(id, input) {
    const { step, agent, note = '', person_id: personId = '' } = clean(AGENT_STEP, input);
    if (!step || !agent) throw new Refusal(400, 'Say what to do, and the agent\'s name.');
    if (step !== 'take' && !note) throw new Refusal(400, step === 'hand over' ? 'Say what you need from them.' : 'Say what you did.');
    return write(async (sql, now) => {
      const [row] = await sql('SELECT * FROM to_dos WHERE id = $1 AND account_id = $2 AND deleted_at IS NULL', id, account);
      if (!row) throw new Refusal(404, "That task isn't here any more.", { gone: true });
      await checkToDo(sql, row, {}); // whoever it is about may have gone to Trash
      if (step === 'take' && row.status !== 'New') throw new Refusal(409, row.agent ? `${row.agent} already has that task.` : `An agent can only take a task that is New. This one is: ${row.status}.`);
      if (step !== 'take' && (row.status !== 'Agent on it' || row.agent !== agent)) throw new Refusal(409, `${agent} doesn't have that task right now, so nothing was changed.`);
      const person = step === 'hand over' ? await personName(sql, personId) : undefined;
      if (step === 'hand over' && !person?.active) throw new Refusal(400, 'Say who it goes to: someone on the team now.');
      const line = note && `${today} ${agent}: ${person ? `for ${person.name}: ` : ''}${note}`;
      // Not held to the limit for typed notes, or full notes would leave the agent stuck with the task.
      const notes = line ? { staff_notes: [row.staff_notes, line].filter(Boolean).join('\n') } : {};
      const [changed, action] = {
        take: [{ status: 'Agent on it', agent }, `had ${agent} take`],
        note: [notes, `had ${agent} add a note to`],
        finish: [{ ...notes, status: 'Done', agent: '', ...ended(agent) }, `had ${agent} finish`],
        'hand over': [{ ...notes, status: 'Needs a person', agent: '', person_id: personId, question: note }, `had ${agent} hand ${person?.name}`],
      }[step];
      return change(sql, now, 'to_dos', row, changed, action, { status: changed.status ?? row.status, ...notes });
    });
  }

  // ---- meetings ----

  // A client's page includes calls with their leads, as it does for the task list.
  async function listMeetings({ client_id = '', lead_id = '' } = {}) {
    const rows = await read(`SELECT m.*, c.name AS client, l.name AS lead,
        (SELECT coalesce(json_agg(json_build_object('promise', t.promise, 'trashed', t.deleted_at IS NOT NULL) ORDER BY t.id), '[]') FROM to_dos t
          WHERE t.account_id = m.account_id AND t.meeting_id = m.id) AS tasked
      FROM meetings m
      LEFT JOIN clients c ON c.id = m.client_id AND c.account_id = m.account_id
      LEFT JOIN leads l ON l.id = m.lead_id AND l.account_id = m.account_id
      WHERE m.account_id = $1 AND m.deleted_at IS NULL AND c.deleted_at IS NULL AND l.deleted_at IS NULL
        AND ($2 = '' OR m.client_id = $2 OR l.client_id = $2) AND ($3 = '' OR m.lead_id = $3)
      ORDER BY m.meeting_date COLLATE "C" DESC, m.created_at DESC, m.id`, account, client_id.replaceAll('\0', ''), lead_id.replaceAll('\0', ''));
    return rows.map((row) => ({ ...show(row), tasked: JSON.parse(row.tasked) })); // db.js leaves JSON as text
  }

  async function addMeeting(input) {
    const { agent, ...record } = linksOf(clean({ ...MEETING, client_id: TO_DO.client_id, lead_id: TO_DO.lead_id, agent: AGENT_STEP.agent }, input));
    if (!record.title || !record.meeting_date) throw new Refusal(400, 'A meeting needs a title and date.');
    if (Boolean(record.client_id) === Boolean(record.lead_id)) throw new Refusal(400, 'Pick one client or lead.');
    return write(async (sql, now) => {
      await checkParent(sql, record);
      // Keep the action and title in History, never the notes or guest list.
      return add(sql, now, 'meetings', record, null, agent ? `had ${agent} add` : 'added');
    });
  }

  async function saveMeeting(id, { version, changes }) {
    const wanted = clean(MEETING, changes);
    if (wanted.meeting_date === '') throw new Refusal(400, 'A meeting needs a date.');
    return write(async (sql, now) => {
      const row = await findFresh(sql, 'meetings', id, version);
      const changed = different(row, wanted);
      if (changed && 'promises' in changed) {
        const linked = await sql('SELECT promise FROM to_dos WHERE account_id = $1 AND meeting_id = $2', account, id);
        const names = changed.promises.split('\n');
        if (linked.some((task) => !names.includes(task.promise))) throw new Refusal(409, 'Keep promises that already have a task. You can change the task on the task list.');
      }
      return changed ? change(sql, now, 'meetings', row, changed, 'changed', {}) : show(row);
    });
  }

  // Resolve the promise from the saved meeting, never from a task or person sent by the browser.
  const promiseTask = (id, { version, index }) => write(async (sql, now) => {
    const row = await findFresh(sql, 'meetings', id, version);
    const name = Number.isInteger(index) && row.promises.split('\n')[index];
    if (!name) throw new Refusal(400, 'Choose a promise from this meeting.');
    const [had] = await sql('SELECT * FROM to_dos WHERE account_id = $1 AND meeting_id = $2 AND promise = $3', account, id, name);
    if (had?.deleted_at) throw new Refusal(409, 'That task is in Trash. Restore it there.');
    if (had) return show(had);
    return newToDo(sql, now, withStatus({ person_id: '' }, { name, client_id: row.client_id, lead_id: row.lead_id }), { meeting_id: id, promise: name });
  });

  // ---- plans ----

  async function listPlans() {
    const [plans, items] = await Promise.all([
      read('SELECT * FROM plans WHERE account_id = $1 ORDER BY active DESC, lower(name COLLATE "C"), id', account),
      read('SELECT plan_id, name, monthly FROM plan_items WHERE account_id = $1 ORDER BY position', account)]);
    return plans.map((plan) => ({ ...show(plan), items: items.filter((item) => item.plan_id === plan.id).map(({ name, monthly }) => ({ name, monthly })) }));
  }

  const inWords = (items) => items.map(({ name, monthly }) => `${name} ${monthly}`).join(', ');
  // A name can have a comma and a number in it, so two different lists can read the same in words.
  const sameItems = (one, other) => one.length === other.length && one.every(({ name, monthly }, i) => name === other[i].name && monthly === other[i].monthly);
  const addItems = (sql, planId, items) => insert(sql, 'plan_items', items.map((item, i) => ({ id: crypto.randomUUID(), account_id: account, plan_id: planId, ...item, position: i + 1 })));
  async function nameIsFree(sql, name, id = '') {
    const [same] = await sql('SELECT id FROM plans WHERE account_id = $1 AND lower(name) = lower($2) AND id <> $3', account, name, id);
    if (same) throw new Refusal(409, 'Another plan already has that name.');
  }

  async function addPlan(input) {
    ownerOnly();
    const { items, ...record } = clean(PLAN, input);
    if (!record.name || !items) throw new Refusal(400, 'A plan needs a name and what it owes each month.');
    return write(async (sql, now) => {
      await nameIsFree(sql, record.name);
      const saved = await add(sql, now, 'plans', record, { ...record, work: inWords(items) });
      await addItems(sql, saved.id, items);
      return { ...saved, items };
    }, { owner: true });
  }

  // Counts from each client's next month. The month they are in has its own copy.
  async function savePlan(id, { version, changes }) {
    ownerOnly();
    const { items, ...wanted } = clean(PLAN, changes);
    return write(async (sql, now) => {
      const row = await findFresh(sql, 'plans', id, version);
      const had = (await itemsOf(sql, [id])).map(({ name, monthly }) => ({ name, monthly }));
      const changed = different(row, wanted) ?? {};
      const newWork = items && !sameItems(items, had);
      if (!Object.keys(changed).length && !newWork) return { ...show(row), items: had };
      if (changed.name) await nameIsFree(sql, changed.name, id);
      const clients = await sql('SELECT * FROM clients WHERE account_id = $1 AND plan_id = $2 AND deleted_at IS NULL ORDER BY id', account, id);
      await openDue(sql, now, clients); // with the plan as it was
      const saved = await change(sql, now, 'plans', { ...row, work: inWords(had) }, changed, 'changed', { ...changed, ...(newWork && { work: inWords(items) }) });
      if (newWork) {
        await sql('DELETE FROM plan_items WHERE plan_id = $1 AND account_id = $2', id, account);
        await addItems(sql, id, items);
      }
      if (newWork || changed.name) for (const client of clients) await settleMonths(sql, now, client, client, { planChanged: true });
      return { ...saved, items: items ?? had };
    }, { owner: true });
  }

  // Only names. Everyone on the team may see who looks after a client, but not each other's emails.
  const listPeople = () => read('SELECT id, name FROM team WHERE account_id = $1 AND active = 1 ORDER BY lower(name COLLATE "C"), id', account);

  // ---- stages ----
  // Ask about a stage's `kind`. Its name belongs to the owner, who may change it.

  const listStages = (source) => source('SELECT id, name, kind, color, position FROM stages WHERE account_id = $1 ORDER BY position, id', account);

  async function findStage(sql, id) {
    const [stage] = await sql('SELECT id, name, kind FROM stages WHERE id = $1 AND account_id = $2', id, account);
    if (!stage) throw new Refusal(400, "That stage isn't here any more. Pick another.");
    return stage;
  }

  // The owner's changes to the list. A stage has no version number, so each change says what the screen showed (the name, or
  // the order), and is refused if someone else has changed that since.
  async function stageAsSeen(sql, id, was) {
    const stages = await listStages(sql);
    const stage = stages.find((one) => one.id === id);
    if (!stage) throw new Refusal(404, "That stage isn't here any more.", { gone: true });
    if (was !== undefined && stage.name !== was) throw new Refusal(409, 'Someone else renamed this stage after you opened it. Nothing was changed.', { current: stage });
    return { stage, stages };
  }
  function stageName(stages, input, id = '') {
    const { name } = clean(STAGE, input);
    if (!name) throw new Refusal(400, "Stage name can't be empty.");
    const same = stages.some((stage) => stage.id !== id && stageWords(stage.name).toLowerCase() === name.toLowerCase());
    if (same) throw new Refusal(409, 'Another stage already has that name.');
    return name;
  }
  // Numbers them again in this order, with Won and Lost after every open one.
  const placeStages = (sql, stages) => sql('UPDATE stages SET position = array_position(CAST($2 AS TEXT[]), id) WHERE account_id = $1',
    account, ['open', 'won', 'lost'].flatMap((kind) => stages.filter((one) => one.kind === kind).map((one) => one.id)));

  // A color no other open stage has, while there is one. Green and gray stay with Won and Lost.
  function nextColor(stages) {
    const used = (color) => stages.filter((one) => one.color === color).length;
    return ['purple', 'pink', 'red', 'blue', 'teal', 'amber'].sort((a, b) => used(a) - used(b))[0];
  }

  const addStage = (input) => write(async (sql, now) => {
    const stages = await listStages(sql);
    const name = stageName(stages, input);
    const [stage] = await insert(sql, 'stages', [{ id: crypto.randomUUID(), account_id: account, name, kind: 'open', color: nextColor(stages), position: 0 }]);
    await placeStages(sql, [...stages, stage]);
    await history(sql, now, 'added', 'stages', [stage], null, { name });
    return listStages(sql);
  }, { owner: true });

  const renameStage = (id, { was, ...input }) => write(async (sql, now) => {
    const { stage, stages } = await stageAsSeen(sql, id, String(was));
    const name = stageName(stages, input, id);
    if (name === stage.name) return listStages(sql);
    await sql('UPDATE stages SET name = $3 WHERE id = $1 AND account_id = $2', id, account, name);
    await history(sql, now, 'changed', 'stages', [stage], { name: stage.name }, { name });
    return listStages(sql);
  }, { owner: true });

  // One place up or down among the open stages. `order` is the open stages as the screen showed them.
  const moveStage = (id, { up, order }) => write(async (sql, now) => {
    const { stage, stages } = await stageAsSeen(sql, id);
    if (stage.kind !== 'open') throw new Refusal(400, 'Won and Lost always stay last.');
    const open = stages.filter((one) => one.kind === 'open');
    if (String(order) !== String(open.map((one) => one.id))) throw new Refusal(409, 'Someone else changed the stages after this page loaded. Nothing was moved.');
    const from = open.findIndex((one) => one.id === id);
    const to = from + (up === true ? -1 : 1);
    if (typeof up !== 'boolean' || !open[to]) throw new Refusal(400, "That stage can't move any further.");
    [open[from], open[to]] = [open[to], open[from]];
    await placeStages(sql, [...open, ...stages.filter((one) => one.kind !== 'open')]);
    await history(sql, now, up ? 'moved up' : 'moved down', 'stages', [stage]);
    return listStages(sql);
  }, { owner: true });

  const removeStage = (id, { was }) => write(async (sql, now) => {
    const { stage, stages } = await stageAsSeen(sql, id, String(was));
    if (stage.kind !== 'open') throw new Refusal(400, "Won and Lost can't be removed. You can rename them.");
    if (stages.filter((one) => one.kind === 'open').length === 1) throw new Refusal(400, 'There has to be at least one stage besides Won and Lost. Add another one first.');
    const [{ all, trashed }] = await sql('SELECT CAST(count(*) AS INTEGER) AS all, CAST(count(deleted_at) AS INTEGER) AS trashed FROM leads WHERE account_id = $1 AND stage_id = $2', account, id);
    if (all) {
      const count = `${all} ${all === 1 ? 'lead is' : 'leads are'} still in ${stage.name}${trashed ? `, ${trashed} of them in Trash` : ''}.`;
      throw new Refusal(409, `${count} Move ${all === 1 ? 'it' : 'them'} to another stage first.${trashed ? ' For one in Trash, restore it and move it, or delete it forever.' : ''}`);
    }
    await sql('DELETE FROM stages WHERE id = $1 AND account_id = $2', id, account);
    await history(sql, now, 'removed', 'stages', [stage]);
    return listStages(sql);
  }, { owner: true });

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

  async function addLead({ request, ...input }) {
    const record = clean(LEAD, input);
    if (!record.name) throw new Refusal(400, "Name can't be empty.");
    return writeAdd('leads', request, record, async (sql, now, id) => {
      const stage = record.stage_id ? await findStage(sql, record.stage_id) : (await listStages(sql)).find(({ kind }) => kind === 'open');
      if (stage.kind === 'won') throw new Refusal(400, `Add the lead first, then move it to ${stage.name}. That is what makes the client.`);
      const { stage_id: _, ...typed } = record;
      return add(sql, now, 'leads', { ...typed, stage_id: stage.id, position: await positionIn(sql, stage.id, null, '') }, { ...typed, stage: stage.name }, 'added', id);
    });
  }

  // Saves an edit, a drag, or both. `before_id` is the card it was dropped above, null for the bottom.
  async function saveLead(id, { version, changes = {}, before_id: beforeId, restore_client: restoreClient }) {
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
        // A current client comes first. Otherwise offer the most recent match in Trash.
        let [client] = lead.email ? await sql(`SELECT * FROM clients WHERE account_id = $1 AND email = $2
          ORDER BY deleted_at DESC NULLS FIRST, id LIMIT 1`, account, lead.email) : [];
        if (restoreClient && (!client || client.id !== restoreClient.id)) {
          throw new Refusal(409, 'That client no longer matches this lead. Check the email and try again.');
        }
        if (client?.deleted_at) {
          if (restoreClient?.version !== client.version) {
            throw new Refusal(409, `${client.name} has this email and is in Trash. Bring them back and link this lead?`,
              { client_in_trash: { id: client.id, version: client.version } });
          }
          client = await restoreRow(sql, now, 'clients', client);
        }
        if (!client) {
          madeClient = lead.name;
          [client] = await insert(sql, 'clients', [{ id: crypto.randomUUID(), account_id: account, name: lead.name, email: lead.email, phone: lead.phone,
            start_date: now.slice(0, 10), staff_notes: lead.staff_notes, created_at: now, updated_at: now }]);
          await history(sql, now, 'added', 'clients', [client], null, { name: lead.name, email: lead.email, ...(lead.phone && { phone: lead.phone }), from_lead: lead.name });
          await startSetup(sql, now, client);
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
    if (table === 'clients') await openDue(sql, now, [row]);
    return change(sql, now, table, row, { deleted_at: now, deleted_by: user.name }, 'moved to Trash', {});
  });

  const restore = (table, id, { version }) => write(async (sql, now) =>
    restoreRow(sql, now, table, await findFresh(sql, table, id, version, true)));

  async function restoreRow(sql, now, table, row) {
    if (table === 'meetings') await checkParent(sql, row);
    if (table === 'to_dos') await checkToDo(sql, row, {}); // restore who it is about first, or it wouldn't show
    const saved = await change(sql, now, table, row, { deleted_at: null, deleted_by: null }, 'restored', {});
    // Put back the same day, it was most likely a slip, so their month carries on as if nothing happened.
    if (table === 'clients' && row.deleted_at.slice(0, 10) !== now.slice(0, 10)) await settleMonths(sql, now, saved, row, { cameBack: true });
    return saved;
  }

  async function listTrash() {
    const inTrash = async (type) => (await read(`SELECT * FROM ${type} WHERE account_id = $1 AND deleted_at IS NOT NULL ORDER BY id`, account)).map((row) => ({ type, ...show(row) }));
    // How many open tasks on the task list would go along with each client or lead.
    const counts = await read(`SELECT coalesce(client_id, lead_id) AS id, CAST(count(*) AS INTEGER) AS open FROM to_dos
      WHERE account_id = $1 AND deleted_at IS NULL AND status <> 'Done' AND (client_id IS NOT NULL OR lead_id IS NOT NULL) GROUP BY 1`, account);
    const openTasks = new Map(counts.map(({ id, open }) => [id, open]));
    const people = [...await inTrash('clients'), ...await inTrash('leads')].map((item) => ({ ...item, open_tasks: openTasks.get(item.id) ?? 0 }));
    const meetings = await read(`SELECT id, title AS name, deleted_at, deleted_by, version FROM meetings
      WHERE account_id = $1 AND deleted_at IS NOT NULL ORDER BY id`, account);
    const items = [...people, ...await inTrash('to_dos'), ...meetings.map((row) => ({ type: 'meetings', ...row }))];
    // Deleting one of these forever also deletes the rows that point at it in a table the owner added, if that table says so.
    const links = await read(`SELECT DISTINCT target.relname AS name FROM pg_constraint link JOIN pg_class target ON target.oid = link.confrelid JOIN pg_class source ON source.oid = link.conrelid
      WHERE starts_with(source.relname, 'own_') AND link.contype = 'f' AND link.confdeltype = 'c' AND link.connamespace = to_regnamespace(current_schema()::text)`);
    return { items: items.sort((a, b) => b.deleted_at.localeCompare(a.deleted_at)), takesAlong: links.map((row) => row.name).filter((name) => ['clients', 'leads', 'meetings'].includes(name)) };
  }

  // Deletes for good, and blanks each person's details in the history. Returns how many.
  async function eraseRows(sql, now, table, rows) {
    if (!rows.length) return 0;
    const ids = rows.map((row) => row.id);
    await sql("UPDATE activity SET before = NULL, after = NULL, record_name = '(erased)' WHERE account_id = $1 AND record_type = $2 AND record_id = ANY ($3)", account, ONE[table], ids);
    await history(sql, now, 'deleted forever', table, rows.map((row) => ({ ...row, name: '(erased)' })));
    // A task can outlive its meeting. Erasing the client or lead takes both along, so blank both in History.
    if (table === 'meetings') {
      await sql(`UPDATE to_dos SET meeting_id = NULL, promise = NULL, version = version + 1, updated_at = $3
        WHERE account_id = $1 AND meeting_id = ANY ($2)`, account, ids, now);
    }
    if (table === 'clients' || table === 'leads') {
      await sql(`UPDATE activity SET before = NULL, after = NULL, record_name = '(erased)' WHERE account_id = $1 AND record_type = 'meeting'
        AND record_id IN (SELECT id FROM meetings WHERE account_id = $1 AND ${ONE[table]}_id = ANY ($2))`, account, ids);
      await sql(`UPDATE activity SET before = NULL, after = NULL, record_name = '(erased)' WHERE account_id = $1 AND record_type = 'to-do'
        AND (client_id = ANY ($2) OR record_id IN (SELECT id FROM to_dos WHERE account_id = $1 AND ${ONE[table]}_id = ANY ($2)))`, account, ids);
    }
    if (table === 'clients') {
      await sql("UPDATE activity SET before = NULL, after = NULL, record_name = '(erased)' WHERE account_id = $1 AND record_type = 'task' AND client_id = ANY ($2)", account, ids);
      for (const theirs of ['tasks', 'months']) await sql(`DELETE FROM ${theirs} WHERE account_id = $1 AND client_id = ANY ($2)`, account, ids);
    }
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
    const fine = Array.isArray(items) && items.every((item) => ['to_dos', 'meetings', 'leads', 'clients'].includes(item?.type) && typeof item.id === 'string' && !item.id.includes('\0') && Number.isInteger(item.version) && Math.abs(item.version) < 2 ** 31);
    if (!fine) throw new Refusal(400, 'Open Trash first, then empty it.');
    let erased = 0;
    let left = 0;
    for (const table of ['to_dos', 'meetings', 'leads', 'clients']) { // tasks first: they go along with the person they are about
      const shown = new Map(items.filter((item) => item.type === table).map((item) => [item.id, item.version]));
      if (!shown.size) continue;
      const rows = await sql(`SELECT * FROM ${table} WHERE account_id = $1 AND id = ANY ($2) ORDER BY id`, account, [...shown.keys()]);
      // If a task or meeting in Trash changed since the owner looked, keep its parent with it.
      const kept = [];
      if (table === 'clients' || table === 'leads') for (const child of ['to_dos', 'meetings']) {
        const pending = await sql(`SELECT ${ONE[table]}_id AS id FROM ${child} WHERE account_id = $1 AND deleted_at IS NOT NULL AND ${ONE[table]}_id = ANY ($2)`, account, [...shown.keys()]);
        kept.push(...pending.map((item) => item.id));
      }
      const same = rows.filter((row) => row.deleted_at && row.version === shown.get(row.id) && !kept.includes(row.id));
      erased += await eraseRows(sql, now, table, same);
      left += rows.length - same.length;
    }
    return { erased, left };
  }, { owner: true });

  // ---- Executions. The database sets both times. A late finish can still come in. ----
  const listExecutions = () => read(
    `SELECT id, automation, name, team, created_at AS started_at, finished_at, staff_notes AS note, url,
      CASE WHEN ${UNFINISHED} THEN 'No finish reported' ELSE result END AS result
     FROM executions WHERE account_id = $1 ORDER BY created_at DESC, id DESC`, account);

  const execution = async (sql, run) => (await sql('SELECT * FROM executions WHERE account_id = $1 AND run_id = $2', account, run))[0];

  const startExecution = input => write(async (sql, now) => {
    const { run_id, automation = '', name, team } = clean(EXECUTION_START, input);
    if (!run_id || !name || !team) throw new Refusal(400, 'Send a run ID, name and team.');
    const old = await execution(sql, run_id);
    if (old) {
      if (different(old, { automation, name, team })) throw new Refusal(409, 'That run ID already belongs to another job.');
      return { id: old.id }; // A repeated start must never reopen a finished run.
    }
    const row = await add(sql, now, 'executions', { run_id, automation, name, team }, { result: 'Running' }, 'started');
    return { id: row.id };
  });

  const finishExecution = input => write(async (sql, now) => {
    const { run_id, result, note, url } = clean(EXECUTION_FINISH, input);
    if (!run_id || !result) throw new Refusal(400, 'Send the run ID and result.');
    const row = await execution(sql, run_id);
    if (!row) throw new Refusal(404, 'Report the start of this run first.');
    const update = { result, staff_notes: note ?? row.staff_notes, url: url ?? row.url, finished_at: row.finished_at ?? now };
    if (different(row, update)) {
      await change(sql, now, 'executions', row, update, row.finished_at ? 'updated' : 'finished', { result });
    }
    return { id: row.id };
  });

  // ---- history ----

  async function listHistory({ type = '', id = '', before = '' }) {
    const start = Number.parseInt(before, 10);
    const rows = await read(
      `SELECT id, actor_name, action, record_type, record_id, record_name, before, after, created_at,
         CASE WHEN record_type = 'content-post' THEN (
           SELECT b.zone FROM content_posts p
           JOIN content_profiles s ON s.id = p.profile_id
           JOIN content_brands b ON b.id = s.brand_id
           WHERE p.account_id = $1 AND p.id = activity.record_id
         ) END AS post_zone
       FROM activity
       WHERE account_id = $1 AND ($2 = '' OR (record_type = $2 AND record_id = $3)) AND (CAST($4 AS BIGINT) = 0 OR id < CAST($4 AS BIGINT))
         AND ($5 = 'owner' OR (${STAFF_HISTORY}))
       ORDER BY id DESC LIMIT 51`, account, type.replaceAll('\0', ''), id.replaceAll('\0', ''), Number.isSafeInteger(start) ? start : 0, user.role);
    const items = rows.slice(0, 50).map((row) => ({ ...row, before: JSON.parse(row.before), after: JSON.parse(row.after) }));
    return { items, more: rows.length > 50 };
  }

  // ---- Content. A profile is one social account. Each gets its own approval and time. ----
  const missing = () => { throw new Refusal(404, 'That item is unavailable. Open Content again.'); };
  const invalid = (message) => { throw new Refusal(400, message); };
  const conflict = (message) => { throw new Refusal(409, message); };
  function only(input, names) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !names.includes(k))) invalid('Check the fields and try again.');
  }
  function words(value, label, max = 80) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > max || /[\p{Cc}]/u.test(value) || !value.isWellFormed()) invalid(`Enter ${label} in 1 to ${max} characters on one line.`);
    return value.trim().normalize();
  }
  function rule(f) {
    try { return f(); } catch (error) { invalid(error.message); }
  }
  const profileRow = row => ({ ...show(row), weekly: JSON.parse(row.weekly) });
  const card = row => ({ ...show(row), media: JSON.parse(row.media), options: JSON.parse(row.options) });
  async function item(sql, table, id, active = false) {
    if (!uuid(id)) missing();
    const [row] = await sql(`SELECT * FROM ${table} WHERE account_id = $1 AND id = $2`, account, id);
    if (!row) missing();
    if (active && row.archived) conflict('This brand or account is archived. Restore it in Settings first.');
    return row;
  }
  async function contentSetup(available = () => false) {
    const brands = (await read('SELECT * FROM content_brands WHERE account_id = $1 ORDER BY archived, lower(name), id', account)).map(show);
    const profiles = (await read('SELECT * FROM content_profiles WHERE account_id = $1 ORDER BY archived, handle, id', account)).map(profileRow);
    const files = await read('SELECT id, brand_id, mime, bytes, checksum FROM content_files WHERE account_id = $1 ORDER BY created_at', account);
    const c = await connection(read);
    const automation = { enabled:c.enabled && available(c), linked:Object.keys(c.links), revision:c.revision };
    return { brands, profiles, files, automation, now: new Date().toISOString(), bytes: files.reduce((n, f) => n + f.bytes, 0) };
  }

  // Settings have no updated_at. Compare versions after acquiring the same lock as posts.
  async function setting(sql, now, table, old, fields, name) {
    const columns = Object.keys(fields);
    const [row] = old ? await sql(`UPDATE ${table} SET ${columns.map((k,i) => k + ' = $' + (i+3)).join(', ')}, version = version + 1
      WHERE account_id = $1 AND id = $2 RETURNING *`, account, old.id, ...Object.values(fields))
      : await insert(sql, table, [{ id: crypto.randomUUID(), account_id: account, ...fields }]);
    await history(sql, now, old ? 'changed' : 'added', table, [{ id: row.id, name }],
      old && Object.fromEntries(columns.map(k => [k, old[k]])), fields);
    return table === 'content_profiles' ? profileRow(row) : show(row);
  }
  async function archiveCheck(sql, id, archived) {
    if (typeof archived !== 'boolean') invalid('Choose Archive or Restore.');
    if (archived && (await sql(`SELECT 1 FROM content_posts p JOIN content_profiles s ON s.id = p.profile_id
      WHERE p.account_id = $1 AND (s.brand_id = $2 OR s.id = $2) AND p.state = 'scheduled' LIMIT 1`, account, id)).length)
      conflict('This still has scheduled posts. Check automatic bookings at the service. For hand posts, mark them posted or return them to Review first.');
    return archived;
  }
  const saveBrand = (id, body) => write(async (sql, now) => {
    only(body, id ? ['version','name','zone','archived','confirmZone'] : ['name','zone']);
    const old = id ? await findFresh(sql, 'content_brands', id, body.version) : null;
    const name = words(body.name ?? old?.name, 'a brand name');
    const zone = rule(() => validateZone(body.zone ?? old?.zone));
    if (old && zone !== old.zone && body.confirmZone !== true) conflict('Check the new local times and confirm the time zone.');
    if ((await sql('SELECT 1 FROM content_brands WHERE account_id = $1 AND lower(name) = lower($2) AND id <> $3', account, name, id || '')).length)
      conflict('That brand already exists. Check archived brands too.');
    const archived = await archiveCheck(sql, id, body.archived ?? old?.archived ?? false);
    return setting(sql, now, 'content_brands', old, { name, zone, archived }, name);
  }, { owner: true });

  const saveProfile = (id, body) => write(async (sql, now) => {
    only(body, id ? ['version','display_name','archived'] : ['brand_id','platform','handle','display_name']);
    const old = id ? await findFresh(sql, 'content_profiles', id, body.version) : null;
    const brand_id = old?.brand_id ?? body.brand_id;
    await item(sql, 'content_brands', brand_id, true);
    const platform = old?.platform ?? body.platform;
    if (typeof platform !== 'string' || !Object.hasOwn(PLATFORMS, platform)) invalid('Choose a platform.');
    const handle = old?.handle ?? words(body.handle, 'a handle', 101).replace(/^@/, '').toLowerCase();
    if (!handle || handle.length > 100 || /[\s@/]/u.test(handle)) invalid('Use a handle without spaces, up to 100 characters.');
    const display = body.display_name ?? old?.display_name ?? '';
    // Only shorten the fallback. Leave whole characters at the input's 80-unit limit.
    const fallback = handle.slice(0, 80).replace(/\p{Cs}$/u, '');
    const display_name = words(typeof display === 'string' && !display.trim() ? fallback : display, 'a display name');
    const archived = await archiveCheck(sql, id, body.archived ?? old?.archived ?? false);
    return setting(sql, now, 'content_profiles', old, { brand_id, platform, handle, display_name, archived }, '@' + handle);
  }, { owner: true });

  const saveTimes = (id, body) => write(async (sql, now) => {
    only(body, ['version','weekly']);
    const p = await findFresh(sql, 'content_profiles', id, body.version);
    if (p.archived) conflict('Restore this account first.');
    await item(sql, 'content_brands', p.brand_id, true);
    const weekly = JSON.stringify(rule(() => validateWeekly(body.weekly)));
    return setting(sql, now, 'content_profiles', p, { weekly, rule_version: p.rule_version + Number(p.weekly !== weekly) }, '@' + p.handle);
  }, { owner: true });

  const getFile = id => item(read, 'content_files', id);
  async function checkStorage(sql, brand, bytes) {
    await item(sql, 'content_brands', brand, true);
    const [total] = await sql('SELECT coalesce(sum(bytes),0) AS used FROM content_files WHERE account_id = $1', account);
    if (Number(total.used) + bytes > 4_000_000_000) throw new Refusal(413, 'This business has reached 4 GB. Save a text draft and check file storage.');
  }
  const prepareFile = (brand_id, bytes) => write(async sql => {
    await checkStorage(sql, brand_id, bytes);
    return { id: crypto.randomUUID(), account_id: account, brand_id };
  });
  const registerFile = ({ id, brand_id, bytes, mime, checksum }) => write(async (sql, now) => {
    await checkStorage(sql, brand_id, bytes);
    const [file] = await insert(sql, 'content_files', [{ id, account_id: account, brand_id, bytes, mime, checksum, uploader_id: user.id, created_at: now }]);
    return show(file);
  });

  const batchRows = (sql, batch) => sql('SELECT * FROM content_posts WHERE account_id = $1 AND batch = $2 ORDER BY id', account, batch);
  async function findBatch(batch, sql = read) {
    if (!uuid(batch)) invalid('Use a request ID in UUID format.');
    const rows = await batchRows(sql, batch);
    if (rows.some(r => r.author_id !== user.id)) conflict('Use a new request ID.');
    return rows.map(card);
  }
  async function getContent(id) {
    const row = await item(read, 'content_posts', id);
    return { ...card(row), siblings: (await batchRows(read, row.batch)).map(({id,profile_id}) => ({id,profile_id})) };
  }
  async function listContent({ platform, brand, profile } = {}) {
    if (typeof platform !== 'string' || !Object.hasOwn(PLATFORMS, platform)) invalid('Choose a platform.');
    const rows = await read(`SELECT p.* FROM content_posts p JOIN content_profiles s ON p.profile_id = s.id
      WHERE p.account_id = $1 AND s.platform = $2 AND ($3 = '' OR s.brand_id = $3) AND ($4 = '' OR s.id = $4)
      ORDER BY p.submitted_at, p.id`, account, platform, brand || '', profile || '');
    return rows.map(card);
  }
  async function busyTimes() {
    return read('SELECT profile_id, slot_at FROM content_posts WHERE account_id = $1 AND slot_at IS NOT NULL', account);
  }

  // Even an explicit choice must round-trip: no silent move across a clock change.
  async function timing(sql, now, p, brand, when, reserve = false, except = '', undo = false) {
    if (when == null && !reserve) return { proposed_at: null, time_source: null, rule_version: null };
    only(when, ['day','time','offset','utc','source','ruleVersion']);
    const { day, time, offset, utc, source, ruleVersion } = when;
    const possible = rule(() => instants(day, time, brand.zone));
    if (!possible.includes(utc) || local(utc, brand.zone).offset !== offset || !['custom','weekly'].includes(source))
      invalid('Choose an exact time in this brand’s time zone. Check the UTC offset.');
    if (utc <= now) {
      // Undo can put a missed post back exactly where this owner just moved it from.
      if (!undo) conflict('That time has passed. Choose a future time.');
      const [last] = await sql(`SELECT actor_id, action, before FROM activity
        WHERE account_id = $1 AND record_type = 'content-post' AND record_id = $2 ORDER BY id DESC LIMIT 1`, account, except);
      if (last?.actor_id !== user.id || last.action !== 'moved' || JSON.parse(last.before)?.slot_at !== utc)
        conflict('This move can no longer be undone. Check the calendar.');
    }
    if (source === 'weekly' && (ruleVersion !== p.rule_version || !isOpening(JSON.parse(p.weekly), brand.zone, now, [], utc)))
      conflict('Posting times changed. Choose an opening again.');
    if ((await sql('SELECT 1 FROM content_posts WHERE account_id = $1 AND profile_id = $2 AND slot_at = $3 AND id <> $4', account, p.id, utc, except)).length)
      conflict('That time is taken. Choose another opening.');
    return { proposed_at: utc, time_source: source, rule_version: source === 'weekly' ? ruleVersion : null };
  }
  async function draftFields(sql, p, input, now) {
    if (!['draft','review'].includes(input.intent)) invalid('Choose Save draft or Send to Review.');
    const files = await sql('SELECT id, bytes, mime FROM content_files WHERE account_id = $1 AND brand_id = $2', account, p.brand_id);
    const review = input.intent === 'review';
    const { caption, media, options } = rule(() => validatePost(p.platform, input, files, review));
    return { caption, media: JSON.stringify(media), options: JSON.stringify(options), state: input.intent, submitted_at: review ? now : null };
  }
  const createPosts = (input, intake = false) => write(async (sql, now) => {
    if (intake && (copy !== 'local' || user.role !== 'member')) throw new Refusal(403, 'Draft intake is for local staff only.');
    only(input, ['brand','platform','batch','choices','caption','media','options',intake ? 'agent' : 'intent']);
    const { brand, platform, batch, choices } = input;
    const agent = intake ? words(input.agent, 'an agent name', 60) : null;
    const previous = await findBatch(batch, sql);
    if (previous.length) return previous;
    if (!Array.isArray(choices) || !choices.length || choices.length > 5 || new Set(choices.map(c => c?.profile)).size !== choices.length)
      invalid('Choose one to five different accounts.');
    const b = await item(sql, 'content_brands', brand, true);
    const rows = [];
    for (const choice of choices) {
      only(choice, ['profile','when']);
      const p = await item(sql, 'content_profiles', choice.profile, true);
      if (p.brand_id !== brand || p.platform !== platform) invalid('Choose accounts on the same platform and brand.');
      const fields = rows[0]?.fields ?? await draftFields(sql, p, intake ? { ...input, intent: 'review' } : input, now);
      rows.push({ fields, data: { id: crypto.randomUUID(), account_id: account, profile_id: p.id, batch,
        request_id: rows.length ? null : batch, author_id: user.id, agent, ...fields,
        ...await timing(sql, now, p, b, choice.when), created_at: now, updated_at: now } });
    }
    const saved = await insert(sql, 'content_posts', rows.map(r => r.data));
    await history(sql, now, 'added', 'content_posts', saved.map(r => ({ ...r, name: PLATFORMS[platform].name + ' post' })), null, { state: saved[0].state, agent });
    return saved.map(card);
  }, { member: intake });

  // Only the server sees the destination IDs. A new key, Off or a changed link
  // invalidates every open approval form, even if the owner turns it on again.
  async function connection(sql) {
    const [row] = await sql('SELECT * FROM content_connections WHERE account_id = $1', account);
    return row ? { ...row, links:JSON.parse(row.links) } :
      { account_id:account, service:'', revision:'', enabled:false, ready:false, links:{} };
  }
  const posting = () => write(async sql => {
    const settings = await connection(sql);
    const [{ count }] = await sql(`SELECT count(*) AS count FROM content_posts
      WHERE account_id = $1 AND delivery <> '' AND state = 'scheduled'`, account);
    return { settings, count };
  }, { owner:true });

  async function saveConnection(sql, now, old, fields) {
    const next = { ...old, challenge:null, operator_id:null, expires:null, ...fields, revision:crypto.randomUUID() };
    await sql(`INSERT INTO content_connections (id,account_id,service,generation,revision,enabled,links,challenge,operator_id,expires,site,ready)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      ON CONFLICT (account_id) DO UPDATE SET service=$3,generation=$4,revision=$5,enabled=$6,links=$7,
      challenge=$8,operator_id=$9,expires=$10,site=$11,ready=$12`,
      old.id || account, account, next.service, next.generation || '', next.revision, next.enabled,
      JSON.stringify(next.links), next.challenge, next.operator_id, next.expires, next.site, next.ready);
    await history(sql, now, 'changed', 'content_connections', [{id:account,name:'Posting service'}], null,
      { enabled:next.enabled, linked:Object.keys(next.links).length });
    return next;
  }
  function currentRevision(c, revision) {
    if (revision !== c.revision) conflict('Posting settings changed. Open Connections and check again.');
  }
  const configurePosting = (revision, action, choice = {}) => write(async (sql, now) => {
    const c = await connection(sql);
    if (action !== 'off') currentRevision(c, revision);
    if (action === 'off') return saveConnection(sql, now, c, { enabled:false });
    if (action === 'disconnect') return saveConnection(sql, now, c, { enabled:false, links:{}, ready:false });
    if (action === 'challenge' && copy === 'real') {
      return saveConnection(sql, now, c, { challenge:crypto.randomUUID(), operator_id:user.id, site:choice.site,
        expires:new Date(Date.parse(now)+600000).toISOString() });
    }
    if (action === 'connect' && ['local','practice'].includes(copy)) {
      return saveConnection(sql, now, c, { service:'pretend', generation:crypto.randomUUID(), enabled:false, ready:true, links:{} });
    }
    if (!c.ready) conflict('Connect a service in Settings first.');
    if (action === 'on') {
      if (!Object.keys(c.links).length) invalid('Link an account in Connections first.');
      return saveConnection(sql, now, c, { enabled:true });
    }
    if (action !== 'link' && action !== 'unlink') invalid('Choose a posting setting.');
    const profile = await item(sql,'content_profiles',choice.profile,action === 'link');
    const links = { ...c.links };
    if (action === 'unlink') delete links[profile.id];
    else {
      await item(sql,'content_brands',profile.brand_id,true);
      if (profile.version !== choice.version || profile.platform !== choice.platform || profile.handle !== choice.handle)
        conflict('This account changed. Check its name and link it again.');
      links[profile.id] = choice.destination;
    }
    return saveConnection(sql, now, c, { links, enabled:false });
  }, { owner:true });

  // Terminal only. The live owner starts this in Connections. Consume the code
  // and turn posting off BEFORE the secret changes, even if the command stops.
  const beginPostingKey = (code, service, worker) => write(async (sql, now) => {
    const c = await connection(sql);
    if (copy !== 'real' || !uuid(code) || code !== c.challenge || user.id !== c.operator_id ||
        !(c.expires > now) || c.site?.split('.')[0] !== worker)
      conflict('Open Connections on the real copy and get a fresh setup code for this owner and app.');
    await sql('SELECT copy FROM this_copy FOR UPDATE');
    if ((await sql("SELECT 1 FROM content_connections WHERE account_id <> $1 AND generation <> '' LIMIT 1", account)).length)
      conflict('Another business uses this Worker. Keep a separate app for each service key.');
    const generation = crypto.randomUUID();
    const { revision } = await saveConnection(sql, now, c, { service, generation, ready:false, enabled:false, links:{} });
    return { account, service, generation, site:c.site, revision };
  }, { owner:true });

  const finishPostingKey = ({generation,revision}, removed) => write(async (sql, now) => {
    const c = await connection(sql);
    currentRevision(c,revision);
    if (copy !== 'real' || !generation || c.generation !== generation || c.ready) conflict('Setup changed. Check Connections.');
    await saveConnection(sql, now, c, removed ? { generation:'', service:'', ready:false } : { ready:true });
  }, { owner:true });

  // The transaction returning successfully is the ONLY permission to submit.
  // In particular a read of this row can never grant permission, even after a crash.
  const claimDelivery = (id, body, destination) => write(async (sql, now) => {
    only(body,['version','brandVersion','profileVersion','revision','when','confirmed','previewed']);
    const c = await connection(sql);
    currentRevision(c,body.revision);
    const row = await item(sql,'content_posts',id);
    if (row.restored || row.hand_only || row.delivery || row.state !== 'review' || row.version !== body.version)
      conflict('Check this one. Open the post and check the service before taking any action.');
    const p = await item(sql,'content_profiles',row.profile_id,true);
    const b = await item(sql,'content_brands',p.brand_id,true);
    if (!c.enabled || !c.ready || !destination || c.links[p.id] !== destination ||
        p.version !== body.profileVersion || b.version !== body.brandVersion)
      conflict('Posting is off or the account changed. Check Connections and review the post again.');
    const post = card(row);
    if (body.confirmed !== true || (post.media.length && body.previewed !== true))
      invalid('Check the preview and confirm automatic posting first.');
    await draftFields(sql, p, { ...post, intent:'review' }, now);
    const choice = await timing(sql,now,p,b,body.when,true,id);
    if (Date.parse(choice.proposed_at) - Date.parse(now) < 120000) invalid('Choose a time at least two minutes ahead.');
    await insert(sql,'content_receipts',[{ id, account_id:account, service:c.service, generation:c.generation, destination }]);
    const saved = await change(sql,now,'content_posts',{ ...row,name:'@'+p.handle },
      { ...choice, state:'scheduled', slot_at:choice.proposed_at, approver_id:user.id, approved_at:now, delivery:'checking' },
      'approved',{ state:'scheduled', slot_at:choice.proposed_at, delivery:'checking' });
    return card(saved);
  }, { owner:true });

  const checkReceipt = (id, revision) => write(async (sql, now) => {
    const c = await connection(sql);
    currentRevision(c,revision);
    const row = await item(sql,'content_posts',id);
    const [r] = await sql('SELECT * FROM content_receipts WHERE account_id=$1 AND id=$2',account,id);
    if (!r?.submission || row.restored || row.state !== 'scheduled' || !c.ready || c.service !== r.service || c.generation !== r.generation)
      conflict('Check this one in the original service. There is no matching receipt here. Do not post again.');
    if (Date.parse(now)-Date.parse(r.last_check) < 12000) conflict('Wait 12 seconds before checking again.');
    await sql('UPDATE content_receipts SET last_check=$3 WHERE account_id=$1 AND id=$2',account,id,now);
    return { version:row.version, submissionId:r.submission, utc:row.slot_at };
  }, { owner:true });

  const finishDelivery = (id, version, { submissionId, state, url }) => write(async (sql, now) => {
    const row = await item(sql,'content_posts',id);
    if (!row.delivery || row.restored || row.version !== version || row.state !== 'scheduled')
      conflict('Check this one in the service. Do not post again.');
    if (submissionId) {
      const saved = await sql(`UPDATE content_receipts SET submission=$3 WHERE account_id=$1 AND id=$2
        AND submission IS NULL RETURNING id`, account,id,submissionId);
      if (!saved.length) conflict('Check the original receipt in the service.');
    }
    const posted = state === 'posted';
    const delivery = posted ? 'posted' : state === 'queued' && row.slot_at > now ? 'queued' : 'checking';
    const fields = posted ? { delivery, state:'posted', slot_at:null, posted_at:now, live_url:url || null } : { delivery };
    return card(await change(sql,now,'content_posts',{...row,name:'Automatic post'},fields,posted?'posted':'changed',
      { delivery, state:posted?'posted':'scheduled' }));
  }, { owner:true });

  const postAction = (id, action, body) => write(async (sql, now) => {
    const row = await findFresh(sql, 'content_posts', id, body.version);
    const p = await item(sql, 'content_profiles', row.profile_id, true);
    const b = await item(sql, 'content_brands', p.brand_id, true);
    if (action === 'recover' && row.restored && !row.delivery) {
      only(body,['version','checked']);
      if (body.checked !== true) invalid('Check the social account and any service bookings first.');
      if ((await sql('SELECT 1 FROM content_receipts WHERE account_id=$1 AND id=$2',account,id)).length)
        conflict('This post has an earlier send attempt. Check the service. Do not post again.');
      return card(await change(sql,now,'content_posts',{...row,name:'@'+p.handle},
        {restored:false,hand_only:true},'recovered'));
    }
    if (row.delivery || row.restored) conflict('Check this one in the service. This post is locked. Do not post again.');
    const scheduled = row.state === 'scheduled';
    const allowed = { edit: ['review','draft','rejected'], hand: ['review'], reject: ['review'], move: ['scheduled'], posted: ['scheduled'], release: ['scheduled'] };
    if (!Object.hasOwn(allowed, action) || !allowed[action].includes(row.state)) conflict('This post changed. Open it again before continuing.');
    let fields;
    if (action === 'edit') {
      only(body, ['version','caption','media','options','when','intent']);
      fields = { ...await draftFields(sql, p, body, now), ...await timing(sql, now, p, b, body.when), reason: body.intent === 'review' ? '' : row.reason };
    } else if (action === 'reject') {
      only(body, ['version','reason']);
      fields = { state: 'rejected', reason: words(body.reason, 'a reason', 500) };
    } else if (action === 'release') {
      only(body, ['version']);
      fields = { state: 'review', slot_at: null, approver_id: null, approved_at: null, submitted_at: now };
    } else if (action === 'posted') {
      only(body, ['version','live_url']);
      const link = body.live_url || '';
      if (link && (typeof link !== 'string' || link.length > 2000 || !/^https:\/\/[^\s]+$/i.test(link) || !URL.canParse(link) || new URL(link).username || new URL(link).password))
        invalid('Use a public https link or leave it blank.');
      fields = { state: 'posted', slot_at: null, posted_at: now, live_url: link };
    } else {
      only(body, ['version','when','brandVersion','profileVersion',scheduled?'undo':'previewed']);
      if (p.version !== body.profileVersion || b.version !== body.brandVersion) conflict('The brand or account changed. Check the preview again.');
      if (!scheduled) {
        const post = card(row);
        await draftFields(sql, p, { ...post, intent: 'review' }, now);
        if (post.media.length && body.previewed !== true) invalid('Check every photo and play the video before approving.');
      }
      const choice = await timing(sql, now, p, b, body.when, true, id, scheduled && body.undo === true);
      fields = { ...choice, state: 'scheduled', slot_at: choice.proposed_at, ...(!scheduled && { approver_id: user.id, approved_at: now }) };
    }
    const { state, slot_at, reason, proposed_at } = { ...row, ...fields };
    const result = await change(sql, now, 'content_posts', { ...row, name: '@' + p.handle }, fields,
      { hand:'approved', reject:'rejected', move:'moved', edit:'changed', release:'returned', posted:'posted' }[action],
      { state, slot_at, proposed_at, ...(reason && { reason }) });
    return card(result);
  }, { owner: action !== 'edit' });

  // Only the first local start calls this. Never a request handler. The fixture includes
  // past events a person cannot schedule today. All its cards appear together or none do.
  const seedPosts = examples => write(async (sql,now)=>{
    if (copy!=='local' || account!=='acct-demo') throw new Refusal(403,'Examples belong to the local demo only.');
    const existing = new Set((await sql('SELECT batch FROM content_posts WHERE account_id = $1',account)).map(r=>r.batch));
    const rows = examples.filter(r=>!existing.has(r.batch)).map(r=>{
      const approved = ['scheduled','posted'].includes(r.state);
      const made = r.proposed_at && r.proposed_at<now ? new Date(Date.parse(r.proposed_at)-86400000).toISOString() : now;
      return { id:crypto.randomUUID(),account_id:account,profile_id:r.profile_id,batch:r.batch,request_id:r.batch,
        author_id:user.id,caption:r.caption,media:JSON.stringify(r.media),options:JSON.stringify(r.options),
        proposed_at:r.proposed_at,time_source:r.proposed_at?'custom':null,submitted_at:r.state==='draft'?null:made,
        state:r.state,reason:r.reason || '',approver_id:approved?user.id:null,approved_at:approved?made:null,
        slot_at:r.state==='scheduled'?r.proposed_at:null,posted_at:r.posted_at,created_at:made,updated_at:r.posted_at || made };
    });
    if (!rows.length) return;
    const saved = await insert(sql,'content_posts',rows);
    await insert(sql,'activity',saved.map(r=>({
      account_id:account,actor_id:user.id,actor_name:user.name,record_type:'content-post',record_id:r.id,
      record_name:'Example post',action:r.state==='rejected'?'rejected':'added',
      after:JSON.stringify({state:r.state,reason:r.reason,slot_at:r.slot_at}),created_at:r.updated_at,
    })));
  }, {owner:true});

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

  // Postgres stamps each written row with xmin. Count catches deletions. Include only
  // what this person can see, even when a private setting shares the business row.
  async function latest() {
    const staff = user.role !== 'owner';
    const marks = TABLES.filter((name) => !staff || name !== 'team').map((name) => {
      if (staff && name === 'accounts') return '(SELECT json_build_array(name, color)::text FROM accounts WHERE id = $1)';
      // A run can become overdue without a save. Wake an open table when that happens.
      if (name === 'executions') return `(SELECT concat_ws('-', count(*), sum(xmin::text::bigint), count(*) FILTER (WHERE ${UNFINISHED})) FROM executions WHERE account_id = $1)`;
      const visible = staff && name === 'activity' ? ` AND ${STAFF_HISTORY}` : '';
      return `(SELECT count(*) || '-' || coalesce(sum(xmin::text::bigint), 0) FROM ${name} WHERE ${name === 'accounts' ? 'id' : 'account_id'} = $1${visible})`;
    });
    // Switching people in another tab must trigger a fresh /me even when both have the same role.
    const [row] = await read(`SELECT md5(concat_ws(' ', $2::text, $3::text, ${marks.join(', ')})) AS mark`, account, user.id, user.role);
    return row;
  }

  async function lastFullCopy() {
    ownerOnly();
    const [last] = await read("SELECT created_at AS at, actor_name AS by FROM activity WHERE account_id = $1 AND action = 'exported' ORDER BY created_at DESC, id DESC LIMIT 1", account);
    return last ?? null;
  }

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
      if (changed.active === 0) await freeTasks(sql, now, row);
      return saved;
    }, { owner: true });
  }

  // Someone who can't sign in can't do their open tasks, so those are New again, for anyone to take. One in Trash too, or it would
  // come back to them.
  async function freeTasks(sql, now, person) {
    const open = await sql("SELECT * FROM to_dos WHERE account_id = $1 AND person_id = $2 AND status <> 'Done' ORDER BY id", account, person.id);
    for (const task of open) await change(sql, now, 'to_dos', { ...task, person: person.name }, { status: 'New', person_id: '', question: '' }, 'changed', { status: 'New', person: '' });
  }

  return {
    ...(copy === 'local' && account === 'acct-demo' && { seedPosts }),
    posting, configurePosting, beginPostingKey, finishPostingKey, claimDelivery, checkReceipt, finishDelivery,
    saveBrand, saveProfile, saveTimes, contentSetup, getFile, prepareFile, registerFile,
    getContent, listContent, busyTimes, findBatch, createPosts, postAction,
    saveBusiness: ({ was, ...input }) => write(async (sql, now) => {
      const next = clean(BUSINESS, input);
      if (!next.name || !next.color) throw new Refusal(400, 'Pick a business name and color.');
      const [row] = await sql('SELECT id, name, color FROM accounts WHERE id = $1', account);
      if (row.name !== was?.name || row.color !== was?.color) throw new Refusal(409, 'The business changed. Reopen Business before saving.');
      if (row.name === next.name && row.color === next.color) return next;
      await sql('UPDATE accounts SET name = $2, color = $3 WHERE id = $1', account, next.name, next.color);
      await history(sql, now, 'changed', 'accounts', [row], { name: row.name, color: row.color }, next);
      return next;
    }, { owner: true }),
    me: async () => ({
      name: user.name, email: user.email, role: user.role,
      account: { name: user.account_name, color: user.account_color }, stages: await listStages(read),
    }),
    // Is this the business that owner is in?
    ownedBy: async (email) => Boolean(email) && (await read("SELECT 1 FROM team WHERE email = $1 AND account_id = $2 AND role = 'owner' AND active = 1", email, account)).length > 0,
    listClients, addClient, saveClient,
    listStages: () => listStages(read), addStage, renameStage, moveStage, removeStage,
    listLeads, addLead, saveLead,
    listMonths, openMonths, addTasks, saveTask, listPlans, addPlan, savePlan, listPeople,
    listToDos, addToDo, saveToDo, agentStep, getSetup, saveSetup,
    listMeetings, addMeeting, saveMeeting, promiseTask,
    finishStep, listTrash, moveToTrash, restore, erase, emptyTrash,
    listExecutions, startExecution, finishExecution,
    listHistory, previewImport, runImport, exportAll, lastFullCopy, latest,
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
  if (error.code === '23505' && error.constraint?.startsWith('content_')) throw new Refusal(409, 'That account, request or time is taken. Refresh to check it.');
  if (error.constraint === 'clients_one_email') throw new Refusal(409, 'Another client already has that email address.');
  if (error.constraint === 'team_one_email') throw new Refusal(409, "That email can't be added because it is already in use.");
  if (error.constraint === 'tasks_pkey') throw new Refusal(409, 'That list was already added somewhere else. Refresh the page, then paste it again.');
  throw error;
}
