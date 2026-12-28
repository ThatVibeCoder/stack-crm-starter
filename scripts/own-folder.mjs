// Loaded into Cloudflare's tool by sign-in.mjs. The tool keeps its sign-in in a folder called .wrangler in the person's home
// folder, and uses that one first whenever it exists. This tells it, and only it, that home is somewhere else. Changing the
// computer's own HOME setting would do the same, but would also confuse the browser it opens.
import os from 'node:os';
import { syncBuiltinESMExports } from 'node:module';

const home = process.env.CLIENT_BOARD_SIGN_IN;
if (!home) throw new Error('No folder was given for the Cloudflare sign-in.');
os.homedir = () => home;
syncBuiltinESMExports();
