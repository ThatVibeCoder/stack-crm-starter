// THE ONE LOGIN FILE. Works out who is asking. Anything missing, wrong or expired is refused.
//
// To change login company, replace this file. The app only needs an object with this shape:
//   who(request, env)    gives back the person's email, or throws a Refusal. Only an email that company has
//                        PROVED is theirs: the app trusts it to pick the person on the team.
//   name                 what Settings calls it. Leave it out if it isn't a real login.
//   signOut              the address of the sign-out link.
//   signIn               the sign-in page's address, or null if the company shows its own before the app is reached.
//   pages(request, env)  answers the login's own addresses, or gives back nothing. Only if it has any.
//
// This one is Cloudflare Access: it stands in front of the app and sends a signed token with every request.
// How Cloudflare says to check its token:
// https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/
import { createRemoteJWKSet, errors, jwtVerify } from 'jose';
import { Refusal } from './refusal.js';

const TEAM_DOMAIN = /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/;
const AUD = /^[0-9a-f]{40,128}$/; // the long code Cloudflare gives each protected app
const keySets = new Map(); // Cloudflare's public keys. jose fetches new ones when they rotate.

export const accessLogin = { who, name: 'Cloudflare Access', signIn: null, signOut: '/cdn-cgi/access/logout' };

async function who(request, env) {
  if (!TEAM_DOMAIN.test(env.TEAM_DOMAIN ?? '') || !AUD.test(env.POLICY_AUD ?? '')) {
    throw new Refusal(401, 'The login for this app is not set up yet, so it is closed to everyone.');
  }
  if (!keySets.has(env.TEAM_DOMAIN)) {
    keySets.set(env.TEAM_DOMAIN, createRemoteJWKSet(new URL(`${env.TEAM_DOMAIN}/cdn-cgi/access/certs`)));
  }
  const token = request.headers.get('cf-access-jwt-assertion');
  return emailFromToken(token, keySets.get(env.TEAM_DOMAIN), env.TEAM_DOMAIN, env.POLICY_AUD);
}

export async function emailFromToken(token, keys, issuer, audience) {
  if (!token) throw new Refusal(401, 'Please sign in.');
  let payload;
  try {
    ({ payload } = await jwtVerify(token, keys, {
      issuer,
      audience,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'iat', 'email'],
    }));
  } catch (error) {
    const badToken = error instanceof errors.JOSEError && !(error instanceof errors.JWKSTimeout) && error.code !== 'ERR_JOSE_GENERIC';
    if (badToken) throw new Refusal(401, 'Your sign-in is not valid or has run out. Please sign in again.');
    throw new Refusal(503, 'The login could not be checked just now, so nothing was opened. Try again in a minute.');
  }
  if (payload.type !== 'app' || typeof payload.email !== 'string' || !payload.email.includes('@')) {
    throw new Refusal(401, 'Please sign in with your own email.');
  }
  return payload.email.trim().toLowerCase();
}
