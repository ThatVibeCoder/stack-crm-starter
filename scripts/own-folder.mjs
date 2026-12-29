// Loaded into Cloudflare's tool by sign-in.mjs. The tool keeps its sign-in in a folder called .wrangler in the person's home
// folder, and uses that one first whenever it exists. This tells it, and only it, that home is somewhere else. Changing the
// computer's own HOME setting would do the same, but would also confuse the browser it opens.
import { subscribe } from 'node:diagnostics_channel';
import os from 'node:os';
import { syncBuiltinESMExports } from 'node:module';

const home = process.env.CLIENT_BOARD_SIGN_IN;
if (!home) throw new Error('No folder was given for the Cloudflare sign-in.');
os.homedir = () => home;
syncBuiltinESMExports();

// When it signs out, the tool says it worked whatever Cloudflare answers. So listen for the answer, and call it a failure
// unless Cloudflare said yes. (bin/wrangler.js only starts cli.js and passes its result on, so only cli.js has to listen.)
if (process.argv[2] === 'logout' && !/bin[\\/]wrangler\.js$/.test(process.argv[1])) {
  let cancelled = false;
  subscribe('undici:request:headers', ({ request, response }) => {
    if (/\/revoke$/.test(request.path.split('?')[0])) cancelled = response.statusCode >= 200 && response.statusCode < 300;
  });
  process.on('exit', () => { if (!cancelled) process.exitCode = 1; });
}
