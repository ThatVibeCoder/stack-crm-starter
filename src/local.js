// ONLY FOR YOUR OWN COMPUTER. `npm start` runs this file. Publishing uses index.js, which
// never loads it, so the made-up people below don't exist online. A test proves that.
//
// It makes a real signed token for a made-up person, so the same login check runs here too.
import { SignJWT, generateKeyPair } from 'jose';
import { createApp } from './app.js';
import { emailFromToken } from './login.js';
import { Refusal } from './refusal.js';

const PEOPLE = {
  owner: ['Olive Owner', 'olive@example.com', 'Can do everything'],
  staff: ['Sam Staff', 'sam@example.com', 'No import, export, team or delete forever'],
  stranger: ['Nico Not-On-The-Team', 'nico@example.com', 'Signed in, but should be refused'],
};
const ISSUER = 'https://made-up-login.invalid';
const AUDIENCE = 'only-this-computer';
let keyPair;

async function who(request) {
  const who = /(?:^|;\s*)made_up_login=(\w+)/.exec(request.headers.get('cookie') ?? '')?.[1];
  if (!Object.hasOwn(PEOPLE, who ?? '')) throw new Refusal(401, 'Please sign in.');
  keyPair ??= await generateKeyPair('RS256');
  const token = await new SignJWT({ email: PEOPLE[who][1], type: 'app' })
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer(ISSUER).setAudience(AUDIENCE).setIssuedAt().setExpirationTime('5m')
    .sign(keyPair.privateKey);
  return emailFromToken(token, keyPair.publicKey, ISSUER, AUDIENCE);
}

// The made-up sign-in page, and what happens when a name is picked.
function pages(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== '/made-up-login') return undefined;
  const who = url.searchParams.get('as');
  if (who === null) return page(env);
  const cookie = Object.hasOwn(PEOPLE, who) ? `made_up_login=${who}` : 'made_up_login=; Max-Age=0';
  return new Response(null, {
    status: 303,
    headers: { location: who === 'out' ? '/made-up-login' : '/', 'set-cookie': `${cookie}; Path=/; HttpOnly; SameSite=Strict` },
  });
}

export function localWithFiles(teamFiles) {
  const app = createApp({ who, pages, teamFiles, signIn: '/made-up-login', signOut: '/made-up-login' });

  return {
    fetch(request, env, ctx) {
      const onThisComputer = ['localhost', '127.0.0.1'].includes(new URL(request.url).hostname);
      if (!onThisComputer || env.MADE_UP_LOGIN !== 'yes' || env.COPY !== 'local') {
        return new Response('The made-up login only works on your own computer.', { status: 403 });
      }
      return app.fetch(request, env, ctx);
    },
  };
}
export default localWithFiles([]);

function page(env) {
  const links = Object.entries(PEOPLE).map(([key, [name, , about]]) =>
    `<a href="/made-up-login?as=${key}"><b>${name}</b><span>${about}</span></a>`).join('');
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>Practice sign-in</title>
<style>body{font:16px/1.5 system-ui,sans-serif;background:#f4f6f9;color:#1c2536;display:grid;place-items:center;min-height:100vh;margin:0}
main{width:min(400px,calc(100% - 40px))}h1{font-size:24px;margin:0 0 4px}p{color:#5a6579;margin:0 0 20px}
a{display:block;background:#fff;border:1px solid #dbe1ea;border-radius:10px;padding:14px 16px;margin:10px 0;color:inherit;text-decoration:none}
a:hover,a:focus{border-color:#3457a6}span{display:block;color:#5a6579;font-size:14px}</style>
<main><h1>Who are you today?</h1><p>These people are made up. This page only exists on your computer.</p>${links}</main></html>`,
  { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-started-as': env.STARTED_AS ?? '' } }); // scripts/start.mjs reads this
}
