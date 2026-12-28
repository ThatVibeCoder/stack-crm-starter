// The database on this computer: real Postgres, small enough to come with the app (PGlite). No account, no install.
// The app reaches it by an address, exactly as it reaches the online ones, so the same code runs in both places.
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { openDatabase } from '../src/db.js';

// No folder: kept in memory and gone afterwards. `from`: start as a copy of another one's copy().
export async function startDatabase({ folder, from } = {}) {
  const lite = await PGlite.create({ dataDir: folder, loadDataDir: from });
  // 127.0.0.1: nothing outside this computer can reach it. Port 0: any free one.
  const server = new PGLiteSocketServer({ db: lite, host: '127.0.0.1', port: 0, maxConnections: 200 });
  await server.start();
  const url = `postgresql://postgres@${server.getServerConn()}/postgres`;
  const db = openDatabase(url);
  return {
    url,
    db,
    copy: () => lite.dumpDataDir('none'),
    async close() { await db.close(); await server.stop(); await lite.close(); },
  };
}
