// The database on this computer: real Postgres, small enough to come with the app (PGlite). No account, no install.
// The app reaches it by an address, exactly as it reaches the online ones, so the same code runs in both places.
import { PGlite } from '@electric-sql/pglite';
import { createServer } from 'node:net';
import { openDatabase } from '../src/db.js';

// No folder: kept in memory and gone afterwards. `from`: start as a copy of another one's copy().
export async function startDatabase({ folder, from } = {}) {
  const lite = await PGlite.create({ dataDir: folder, loadDataDir: from });
  const callers = new Set();
  const takeTurn = turns();
  const server = createServer((socket) => {
    callers.add(socket);
    socket.on('close', () => callers.delete(socket));
    answer(socket, lite, takeTurn);
  });
  // 127.0.0.1: nothing outside this computer can reach it. Port 0: any free one.
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const url = `postgresql://postgres@127.0.0.1:${server.address().port}/postgres`;
  const db = openDatabase(url);
  return {
    url,
    db,
    copy: () => lite.dumpDataDir('none'),
    async close() {
      await db.close();
      for (const socket of callers) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
      (await takeTurn())(); // let whoever was mid-question finish first
      await lite.close();
    },
  };
}

// PGlite can only talk to one caller at a time. (Its own socket package mixes up callers who ask at the same
// moment, which is why this isn't that.) So each caller gets a turn, and keeps it until Postgres says it is
// idle again: the end of the question, or of the whole transaction.
function turns() {
  let last = Promise.resolve();
  return async () => {
    let finish;
    const before = last;
    last = new Promise((resolve) => { finish = resolve; });
    await before;
    return finish;
  };
}

const ASKS_FOR_A_LOCKED_LINE = [80877103, 80877104];
const CANCEL = 80877102;
const SYNC = Uint8Array.of(0x53, 0, 0, 0, 4);

function answer(socket, lite, takeTurn) {
  let waiting = Buffer.alloc(0);
  let started = false;
  let finishTurn = null;
  let work = Promise.resolve();

  // The next whole message, or undefined until the rest of it arrives. The first one has no type letter.
  function nextMessage() {
    const head = started ? 1 : 0;
    if (waiting.length < head + 4) return undefined;
    const size = head + waiting.readInt32BE(head);
    if (waiting.length < size) return undefined;
    const message = waiting.subarray(0, size);
    waiting = waiting.subarray(size);
    return message;
  }

  async function handleAll() {
    for (let message = nextMessage(); message && !socket.destroyed; message = nextMessage()) {
      if (!started) {
        const kind = message.readInt32BE(4);
        if (ASKS_FOR_A_LOCKED_LINE.includes(kind)) { socket.write('N'); continue; }
        if (kind === CANCEL) { socket.end(); return; }
        started = true;
      } else if (message[0] === 0x58) { socket.end(); return; } // X: goodbye
      finishTurn ??= await takeTurn();
      const reply = await lite.execProtocolRaw(new Uint8Array(message));
      if (!socket.destroyed) socket.write(reply);
      if (isIdle(reply)) { finishTurn(); finishTurn = null; }
    }
  }

  // Hung up in the middle of something: undo it, as Postgres would, and let the next caller in.
  async function hangUp() {
    if (!finishTurn) return;
    try { if (!isIdle(await lite.execProtocolRaw(SYNC))) await lite.exec('ROLLBACK'); } finally { finishTurn(); finishTurn = null; }
  }

  const next = (job) => { work = work.then(job).catch(() => socket.destroy()); };
  socket.setNoDelay(true);
  socket.on('error', () => {}); // 'close' always follows
  socket.on('data', (data) => next(() => { waiting = Buffer.concat([waiting, data]); return handleAll(); }));
  socket.on('close', () => next(hangUp));
}

// Postgres ends every answer with Z and a letter. I is idle, T and E are inside a transaction.
function isIdle(reply) {
  const bytes = Buffer.from(reply.buffer, reply.byteOffset, reply.length);
  let state;
  for (let at = 0; at + 5 <= bytes.length; at += 1 + bytes.readInt32BE(at + 1)) if (bytes[at] === 0x5a) state = String.fromCharCode(bytes[at + 5]);
  return state === 'I';
}
