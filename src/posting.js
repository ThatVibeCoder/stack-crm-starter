import { service } from './post-blotato.js';
import { pretend } from './post-pretend.js';
import { Refusal } from './refusal.js';

export const recommended = service;
const services = [recommended];
const unavailable = () => new Refusal(409,'Posting is off for this connection. Open Settings → Connections and check it.');

// Only the published entry point supplies a transport. The local entry point
// cannot acquire one, even with a stray Worker secret in its settings.
export function postingFor(env, request, transport) {
  const demo = ['local','practice'].includes(env.COPY);
  const site = new URL(request.url);
  const real = !demo && env.COPY === 'real' && transport && site.protocol === 'https:' &&
    /^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(site.hostname);
  let secret;
  if (real) {
    try { secret = JSON.parse(env.POSTING_CONNECTION); } catch { /* missing or incomplete */ }
  }
  const adapter = demo ? pretend : services.find(s=>s.id===secret?.service) || recommended;
  const {connect,...guide} = adapter;
  const available = c => Boolean(c.ready && c.service === guide.id && c.generation &&
    (demo || (real && secret?.account === c.account_id && secret.site === site.hostname &&
      secret.generation === c.generation && secret.service === c.service && typeof secret.key === 'string' && secret.key)));
  return {
    demo, guide, site:real ? site.hostname : '', available,
    open(c, profiles, signal) {
      if (!available(c)) throw unavailable();
      if (demo) return connect(profiles);
      return connect(secret.key,(url,options) => transport(url,{ ...options, redirect:'manual', signal }));
    },
  };
}
