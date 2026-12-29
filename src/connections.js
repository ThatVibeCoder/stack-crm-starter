// What Settings tells the owner about this copy. It says what is there, and never a key, a password or a database address.
// Only `data` decides who may ask: see lastFullCopy() in data.js, which refuses staff before anything here is looked up.
import app from '../package.json' with { type: 'json' };

const COMPANIES = [[/\.supabase\.(co|com)$/i, 'Supabase'], [/\.neon\.tech$/i, 'Neon'], [/^(127\.0\.0\.1|localhost)$/, 'This computer']];

// The company's name, from a list of our own, so nothing out of the address can be sent. Null: a company we don't know.
// Behind Cloudflare's Hyperdrive the address is Cloudflare's, but publishing only sets one up for Supabase (scripts/online.mjs).
function companyOf(address) {
  if (typeof address === 'object') return 'Supabase';
  const { hostname } = new URL(address);
  return COMPANIES.find(([pattern]) => pattern.test(hostname))?.[1] ?? null;
}

// How many agent teams are on the list, or null if this business has no list here. The app can't see the folder itself.
async function countTeams(data, env, request) {
  if (!(await data.ownedBy(env.TEAMS_FOR))) return null;
  const answer = await env.ASSETS.fetch(new Request(new URL('/agent-teams.json', request.url)));
  const list = answer.ok && await answer.json().catch(() => null);
  return list && !list.example ? list.departments.flatMap((one) => one.teams).length : null;
}

export async function connections({ data, env, request, login, address }) {
  const last_full_copy = await data.lastFullCopy(); // first, because it refuses staff
  return {
    copy: env.COPY, database: companyOf(address), login: login.name ?? null, web_address: new URL(request.url).origin,
    version: app.version, last_full_copy, teams: await countTeams(data, env, request),
  };
}
