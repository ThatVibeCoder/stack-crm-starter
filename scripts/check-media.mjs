// npm run check-media -- path/to/copy.json path/to/private-media
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { mediaName } from '../src/content-files.js';
import { FORMAT, isWhole, mediaManifest } from '../src/full-copy.js';

const [file, folder] = process.argv.slice(2);
const stop = (message) => { console.error(message); process.exit(1); };
if (!file || !folder) stop('npm run check-media -- path/to/copy.json path/to/private-media');
let copy;
try { copy = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')); } catch { stop('Could not read a full copy at that path.'); }
if (copy?.format !== FORMAT || !(await isWhole(copy))) stop('Choose an intact full copy with a fingerprint.');
let manifest;
try { manifest = mediaManifest(copy); } catch (error) { stop(error.message); }

async function check(path, original) {
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.size !== original.bytes) return 'Wrong size or file type';
    let bytes = 0;
    const hash = createHash('md5');
    for await (const part of createReadStream(path)) {
      hash.update(part);
      bytes += part.length;
    }
    if (bytes !== original.bytes || hash.digest('hex') !== original.checksum) return 'Wrong bytes';
  } catch (error) { return error.code === 'ENOENT' ? 'Missing original' : 'Could not read original'; }
  return '';
}

let failed = 0;
for (const original of manifest.files) {
  const name = mediaName(original);
  const error = await check(join(folder, name), original);
  if (error) {
    failed += 1;
    console.error(`${error} for ${name}`);
  }
}
console.log(`Checked ${manifest.files.length} originals for copy ${manifest.fingerprint}.`);
if (failed) stop(`${failed} originals need attention. This check is separate from the database restore.`);
