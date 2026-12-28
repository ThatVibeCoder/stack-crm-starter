// Two apps writing to one database folder would ruin it. So the first one leaves a file there, with a door number (a port)
// and a word. Whoever comes next knocks: if the word comes back, the first one is still running.
//
// Not its process number: after a crash or a restart the computer gives that number to some other program, and then the
// app would refuse to start for no reason. A door closes by itself when its program ends, however it ends.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { join } from 'node:path';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const look = (file) => { try { return readFileSync(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } };

// Someone who opens the door but says nothing may be the app, paused or busy, so that counts as running.
function stillRunning(note) {
  const [, port, word] = /^(\d+) (\S+)$/.exec(note) ?? [];
  if (!port || Number(port) > 65535) return false; // empty or half written: the computer went off at that moment
  return new Promise((resolve) => {
    let said = '';
    const socket = connect({ port: Number(port), host: '127.0.0.1' });
    const done = (answer) => { socket.destroy(); resolve(answer); };
    socket.setTimeout(3000, () => done(!said));
    socket.on('data', (data) => { said += data; if (said.length >= word.length) done(said === word); });
    socket.on('end', () => done(said === word)).on('error', () => done(false));
  });
}

// Gives back a function that lets go of the folder, or null if the app is already running from it.
export async function claimFolder(folder) {
  const file = join(folder, 'in-use');
  const word = crypto.randomUUID();
  const door = createServer((socket) => socket.on('error', () => {}).end(word));
  await new Promise((resolve, reject) => door.once('error', reject).listen(0, '127.0.0.1', resolve));
  door.unref();
  const mine = `${door.address().port} ${word}`;
  const letGo = () => { door.close(); if (look(file) === mine) rmSync(file, { force: true }); };

  for (let tries = 0; tries < 5; tries++) {
    try { writeFileSync(file, mine, { flag: 'wx' }); } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let note = look(file);
      if (note === '') { await wait(500); note = look(file); } // it may be being written right now
      if (note !== null && await stillRunning(note)) { door.close(); return null; }
      if (look(file) === note) rmSync(file, { force: true });
      continue;
    }
    // Two apps can find the same old file at once, and the slower one may just have cleared ours away. Look again.
    await wait(300);
    if (look(file) === mine) return letGo;
  }
  door.close();
  return null;
}
