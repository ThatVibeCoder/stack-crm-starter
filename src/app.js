// Every request comes through here: check the login, then hand over a page or some data.
// `login` is described in login.js.
import { handleApi } from './api.js';
import { openData } from './data.js';
import { openDatabase } from './db.js';
import { todayFor } from './months.js';
import { Refusal } from './refusal.js';

const SAFE_HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex',
  'referrer-policy': 'no-referrer',
  'cache-control': 'private, no-store',
};

// The app's own scripts, styles and icon. Everyone gets the same ones and there's no client in them, so a good sign-in is
// enough. Asking the database about the person before each one made a page very slow on a busy computer (issue #35).
// The page itself, all data and any other file still ask it every time, so turning someone off works at once.
const OWN_FILE = /^\/(?:[\w-]+\.(?:js|css)|icon\.svg)$/;

export function createApp(login) {
  return {
    async fetch(request, env, ctx) {
      const { pathname } = new URL(request.url);
      const isApi = pathname.startsWith('/api/');
      let db;
      let response;
      try {
        const loginPage = await login.pages?.(request, env);
        if (loginPage) return loginPage;
        const email = await login.who(request, env);
        if (OWN_FILE.test(pathname)) response = await env.ASSETS.fetch(request);
        else {
          db = openDatabase(env.HYPERDRIVE ?? env.DATABASE_URL);
          const data = await openData(db, email, env.COPY, { today: todayFor(request.headers.get('x-today')) });
          if (!data) throw new Refusal(403, `${email} is signed in but is not on this team. Ask the owner to add you.`);
          response = isApi ? await handleApi(request, data, { copy: env.COPY, sign_out: login.signOut }) : await env.ASSETS.fetch(request);
        }
      } catch (error) {
        const wantsPage = request.method === 'GET' && request.headers.get('accept')?.includes('text/html');
        if (error.status === 401 && login.signIn && wantsPage) response = new Response(null, { status: 303, headers: { location: login.signIn } });
        else response = refuse(error, isApi);
      } finally {
        if (db) ctx.waitUntil(db.close());
      }
      response = new Response(response.body, response);
      for (const [name, value] of Object.entries(SAFE_HEADERS)) response.headers.set(name, value);
      return response;
    },
  };
}

function refuse(error, isApi) {
  const known = error instanceof Refusal;
  if (!known) console.error('Unexpected error:', error?.stack ?? error);
  const status = known ? error.status : 500;
  const message = known ? error.message : 'Something went wrong on our side. Nothing was saved.';
  if (isApi) return Response.json({ error: message, ...error.extra }, { status });
  const text = message.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Client Board</title><h1>Not open</h1><p>${text}</p></html>`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
}
