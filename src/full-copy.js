// The file with everything in it: the app's Full copy, and the backup before a database change. Both are made here, so
// restore-check can read either.
import { mediaChecksum, mediaId, mediaType } from './content-files.js';
import { CHANGES } from './changes.js';
import { Refusal } from './refusal.js';

export const FORMAT = 'client-board-export-3';

export async function fullCopy(tables, changes, now) {
  if (!changes.includes(CHANGES[0])) throw new Refusal(500, "This database has lost its list of the changes it had, so a full copy of it couldn't be loaded back in. It stopped, and nothing was saved. Don't change anything else. Your database company may be able to go back to an earlier time.");
  const media = tables.content_files ? listMedia(tables) : undefined;
  return seal({ format: FORMAT, exported_at: now, changes, counts: Object.fromEntries(Object.entries(tables).map(([table, rows]) => [table, rows.length])), tables, ...(media && { media }) });
}

// A fingerprint of everything else in the file, so a file that was cut off, edited or mixed with another is noticed.
// It is for damage, not for security: someone who changes a file on purpose can write a new fingerprint too.
export async function seal({ fingerprint: _, ...rest }) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(rest)));
  return { ...rest, fingerprint: [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('') };
}
export const isWhole = async (copy) => (await seal(copy)).fingerprint === copy.fingerprint;

// The media list covers exactly the rows in this copy. The originals are saved separately.
export function mediaManifest(copy) {
  const media = listMedia(copy.tables);
  if ((copy.media || media.files.length || media.posts.length) && JSON.stringify(copy.media) !== JSON.stringify(media)) {
    throw new Refusal(400, 'The media list does not match the database copy.');
  }
  return { fingerprint: copy.fingerprint, ...media };
}

function listMedia(tables) {
  const bad = () => new Refusal(400, 'The database copy contains invalid Content files or references.');
  const entries = (name) => {
    const rows = tables?.[name] ?? [];
    if (!Array.isArray(rows) || rows.some((row) => !row || typeof row !== 'object')) throw bad();
    const map = new Map(rows.map((row) => [row.id, row]));
    if (map.size !== rows.length) throw bad();
    return map;
  };
  const accounts = entries('accounts');
  const brands = entries('content_brands');
  const profiles = entries('content_profiles');
  const files = [...entries('content_files').values()].map(({ id, account_id, brand_id, mime, bytes, checksum }) => {
    const type = mediaType(mime);
    if (!mediaId(id) || !type || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > type.limit ||
        !mediaChecksum(checksum) || !accounts.has(account_id) || brands.get(brand_id)?.account_id !== account_id) throw bad();
    return { id, account_id, brand_id, mime, bytes, checksum };
  });
  const byId = new Map(files.map((file) => [file.id, file]));
  const posts = [...entries('content_posts').values()].map(({ id, account_id, profile_id, media, options }) => {
    const profile = profiles.get(profile_id);
    if (!profile || profile.account_id !== account_id || !accounts.has(account_id) ||
        brands.get(profile.brand_id)?.account_id !== account_id) throw bad();
    let ids, settings;
    try {
      ids = JSON.parse(media);
      settings = JSON.parse(options);
    } catch { throw bad(); }
    if (!Array.isArray(ids) || !settings || Array.isArray(settings) || typeof settings !== 'object' ||
        new Set(ids).size !== ids.length) throw bad();
    const coverId = settings.coverId ?? null;
    for (const fileId of [...ids, ...(coverId === null ? [] : [coverId])]) {
      const file = byId.get(fileId);
      if (!file || file.account_id !== account_id || file.brand_id !== profile.brand_id) throw bad();
    }
    if (coverId !== null && byId.get(coverId).mime !== 'image/jpeg') throw bad();
    return { id, profile_id, media: ids, coverId };
  });
  return { files, posts };
}
