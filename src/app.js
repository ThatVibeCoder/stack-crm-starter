// Every request comes through here: check the login, then hand over a page or some data.
import { handleApi } from './api.js';
import { openData } from './data.js';
import { Refusal } from './refusal.js';

const SAFE_HEADERS = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex',
  'referrer-policy': 'no-referrer',
  'cache-control': 'private, no-store',
};

export function createApp(login) {
  return {
    async fetch(request, env) {
      const isApi = new URL(request.url).pathname.startsWith('/api/');
      let response;
      try {
        const email = await login(request, env);
        const data = await openData(env.DB, email);
        if (!data) throw new Refusal(403, `${email} is signed in but is not on this team. Ask the owner to add you.`);
        response = isApi ? await handleApi(request, data, env.COPY) : await env.ASSETS.fetch(request);
      } catch (error) {
        response = refuse(error, isApi);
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
