// THE ONE CONNECTION SETTING. Everything about reaching the database is here.
//
// DATABASE_URL is an ordinary Postgres address: postgresql://name:password@host/database
// Made for any Postgres. Tested so far: the one on this computer, and an ordinary Postgres 18 server. Supabase online, and Neon from a computer. Not yet: AWS. Only data.js and the scripts use this file.
import pg from 'pg';
import { Refusal } from './refusal.js';
import { SUPABASE_CERTIFICATES } from './supabase-certificates.js';

const ON_THIS_COMPUTER = ['127.0.0.1', 'localhost'];
const AT_SUPABASE = /\.supabase\.(co|com)$/i;
// Postgres sends big whole numbers and exact money amounts as text. Ours all fit in a normal number. An owner's own field can
// hold one that doesn't, like an 18-digit ad number. That one stays text, because as a number its last digits would change.
const { BOOL, INT2, INT4, INT8, NUMERIC, FLOAT4, FLOAT8 } = pg.types.builtins;
const plain = (text) => (text.includes('.') ? text.replace(/\.?0+$/, '') : text); // 10.50 is 10.5
const exactly = (text) => { const number = Number(text); return Number.isFinite(number) && String(number) === plain(text) ? number : text; };
const unlessEndless = (text) => (Number.isFinite(Number(text)) ? Number(text) : text); // NaN and Infinity can't be in a file as numbers
const PARSERS = { [BOOL]: (text) => text === 't', [INT2]: Number, [INT4]: Number, [INT8]: exactly, [NUMERIC]: exactly, [FLOAT4]: unlessEndless, [FLOAT8]: unlessEndless };
// Anything else stays in Postgres's own words: text, and the dates, times, JSON and lists an owner's own field may hold. So a
// full copy has them exactly, and they go back in as they are.
const types = { getTypeParser: (id, format) => (format === 'binary' ? pg.types.getTypeParser(id, format) : PARSERS[id] ?? ((text) => text)) };
// The same words on every server, wherever it is.
export const SAME_WORDS = "SET LOCAL TimeZone = 'UTC'; SET LOCAL DateStyle = 'ISO, YMD'; SET LOCAL IntervalStyle = 'postgres'; SET LOCAL extra_float_digits = 1; SET LOCAL bytea_output = 'hex'";

export const atSupabase = (address) => { try { return AT_SUPABASE.test(new URL(address).hostname); } catch { return false; } };

// `address` is DATABASE_URL, or the published app's Hyperdrive (scripts/hyperdrive.mjs): Cloudflare's own door to a Supabase
// database. The step from the app to that door stays inside Cloudflare, which takes no lock there, and the door does the locking
// and the full check on the way to the database. The real door is known by its own connect(), which a setting can't have. Its
// name tells nothing: Cloudflare makes one up, and on a published app it isn't the one seen on this computer.
export function connectionSettings(address) {
  const door = typeof address === 'object' ? address?.connectionString : undefined;
  const isTheDoor = Boolean(door) && typeof address.connect === 'function';
  let url;
  try { url = new URL(door ?? address); } catch { /* handled below */ }
  const { protocol, hostname, port, username, password, pathname } = url ?? {};
  if (!/^postgres(ql)?:$/.test(protocol ?? '') || !hostname || !username) throw new Refusal(503, 'The database for this app is not set up yet.');
  return {
    host: hostname, port: Number(port) || 5432, user: decodeURIComponent(username), password: decodeURIComponent(password),
    database: decodeURIComponent(pathname.slice(1)) || 'postgres',
    // Across the internet the connection is always locked and the server's certificate checked, whatever the address says.
    // rejectUnauthorized is said out loud because a setting on the computer (NODE_TLS_REJECT_UNAUTHORIZED) could turn the check off.
    ssl: !isTheDoor && !ON_THIS_COMPUTER.includes(hostname) && { rejectUnauthorized: true, ...(AT_SUPABASE.test(hostname) && { ca: SUPABASE_CERTIFICATES }) },
    connectionTimeoutMillis: 10_000,
    types,
  };
}

// One request, one connection. It opens on the first question and close() hangs up.
export function openDatabase(address) {
  let opening;
  let client;
  const connect = () => {
    opening ??= (async () => {
      const settings = connectionSettings(address);
      client = new pg.Client(settings);
      client.on('error', () => {}); // a dropped connection also fails the question being asked, and that is where it's handled
      try { await client.connect(); } catch (error) { throw couldNotConnect(error, settings); }
    })();
    return opening;
  };

  async function query(text, values) {
    try {
      await connect();
      const { rows, rowCount } = await client.query(text, values);
      return { rows, count: rowCount };
    } catch (error) { throw inPlainWords(error); }
  }

  // Everything in `work` is saved together, or none of it is.
  async function transaction(work) {
    // Said out loud, because the lock in data.js only works at this level: each question asked after getting
    // the lock must see what the last person saved. The time limits stop one stuck save from blocking the rest.
    await query(`BEGIN ISOLATION LEVEL READ COMMITTED; SET LOCAL lock_timeout = '10s'; SET LOCAL idle_in_transaction_session_timeout = '20s'; ${SAME_WORDS}`);
    let result;
    try { result = await work({ query }); } catch (error) {
      await query('ROLLBACK').catch(() => {}); // if this fails the connection is gone, and Postgres undoes it by itself
      throw error;
    }
    try { await query('COMMIT'); } catch (error) {
      if (error.code) throw error; // Postgres answered, and the answer was no
      throw new Refusal(503, "The connection dropped while saving, so we can't tell if it saved. Refresh and check before trying again.");
    }
    return result;
  }

  const close = async () => { if (opening) await opening.then(() => client.end()).catch(() => {}); };
  return { query, transaction, close };
}

const UNREACHABLE = /^(08|53|57P)/; // Postgres's own codes for: connection trouble, full, shutting down
const BUSY = ['55P03', '25P03', '40001', '40P01'];

// Postgres and Node put the server's name or the user's name in these errors, and that is part of the address. So people only
// see our own words, and the log gets the error's code. With no code, the words are the connector's own, so the log gets those,
// with every part of the address taken out. A server's words are never logged: they can hold names we don't know to look for.
export function reason(error, { host, user, password, database }) {
  let words = String(error?.message || 'no message');
  const parts = [host, user, password, database].filter(Boolean).flatMap((part) => [part, encodeURIComponent(part)]);
  for (const part of parts.sort((a, b) => b.length - a.length)) words = words.replaceAll(part, '[hidden]');
  return words.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[hidden]').slice(0, 300);
}

function couldNotConnect(error, settings) {
  console.error('Could not connect to the database:', error.code ?? reason(error, settings), settings.ssl ? '(with our lock)' : '(no lock of ours)');
  if (/^28/.test(error.code)) return new Refusal(503, "The database didn't accept the name or password in its address. Copy the whole address again.");
  if (error.code === '3D000') return new Refusal(503, 'The database server answered, but it has no database with the name in the address. Copy the whole address again.');
  if (error.code === 'ENOTFOUND') return new Refusal(503, "The database couldn't be found. Check the internet, and that the whole address was copied.");
  if (/CERT|UNABLE_TO_VERIFY/.test(error.code)) return new Refusal(503, "The database couldn't prove it's the right one, so we didn't connect and sent it nothing. Check that the whole address was copied, and that this app is up to date.");
  return new Refusal(503, "The database couldn't be reached just now. Nothing was saved. Try again in a minute.");
}

function inPlainWords(error) {
  if (error instanceof Refusal) return error;
  const answered = error instanceof pg.DatabaseError;
  if (answered && BUSY.includes(error.code)) return new Refusal(503, 'Someone else was saving at the same moment. Nothing was saved. Try again.');
  if (answered && !UNREACHABLE.test(error.code)) return error;
  console.error('Database not reachable:', error.code ?? 'no code');
  return new Refusal(503, "The database couldn't be reached just now. Nothing was saved. Try again in a minute.");
}
