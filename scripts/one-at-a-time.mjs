// Two apps writing to one database folder would ruin it. So each start takes the next number: in-use-1, in-use-2...
// Making that folder is one single step of the computer's own, and only one program can win it, however many try at once.
//
// Inside is a door number (a port) and a word. Whoever comes next knocks on the highest number's door: if the word comes
// back, that app is still running. If not, it has ended, however it ended, because a door closes with its program. Its
// process number wouldn't do: after a crash the computer can give that number to some other program.
//
// The highest number is never taken away, not even when the app stops. If numbers were used again, a slow start could
// win an old one while a newer app is running.
import { existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { join } from 'node:path';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function openDoor() {
  const word = crypto.randomUUID();
  const door = createServer((socket) => socket.on('error', () => {}).end(word));
  await new Promise((resolve, reject) => door.once('error', reject).listen(0, '127.0.0.1', resolve));
  door.unref();
  return { note: `${door.address().port}-${word}`, close: () => door.close() };
}

// Someone who opens the door but says nothing may be the app, paused or busy, so that counts as running.
export function stillRunning(note) {
  const [, port, word] = /^(\d{1,5})-(\S+)$/.exec(note) ?? [];
  if (!port || Number(port) > 65535) return false;
  return new Promise((resolve) => {
    let said = '';
    const socket = connect({ port: Number(port), host: '127.0.0.1' });
    const done = (answer) => { socket.destroy(); resolve(answer); };
    socket.setTimeout(3000, () => done(!said));
    socket.on('data', (data) => { said += data; if (said.length >= word.length) done(said === word); });
    socket.on('end', () => done(said === word)).on('error', () => done(false));
  });
}

// Gives back { letGo }, or { runningIn } if the app is already running from this folder.
export async function claimFolder(folder) {
  const place = (number) => join(folder, `in-use-${number}`);
  const numbers = () => readdirSync(folder).map((name) => Number(/^in-use-(\d+)$/.exec(name)?.[1] ?? 0)).filter(Boolean).sort((a, b) => b - a);
  const read = (number) => { try { return readFileSync(join(place(number), 'door'), 'utf8'); } catch { return ''; } };
  const door = await openDoor();
  const ready = mkdtempSync(join(folder, 'in-use-new-')); // filled in first, so nobody ever sees a half-written one
  writeFileSync(join(ready, 'door'), door.note);
  try {
    for (let faults = 0; ;) {
      const last = numbers()[0] ?? 0;
      if (last && await stillRunning(read(last))) { door.close(); return { runningIn: place(last) }; }
      if ((numbers()[0] ?? 0) !== last) continue; // someone was quicker: ask them instead
      try { renameSync(ready, place(last + 1)); } catch (error) {
        if (!existsSync(place(last + 1)) && ++faults > 40) throw error; // Windows can refuse for a moment, while a virus checker looks
        await wait(25);
        continue;
      }
      // Very slow, and the numbers have moved on past ours? Then ours counts for nothing.
      const all = numbers();
      if (all[0] !== last + 1) { rmSync(place(last + 1), { recursive: true, force: true }); door.close(); return { runningIn: place(all[0]) }; }
      for (const old of all.slice(1)) rmSync(place(old), { recursive: true, force: true });
      return { letGo: door.close };
    }
  } finally { rmSync(ready, { recursive: true, force: true }); }
}
