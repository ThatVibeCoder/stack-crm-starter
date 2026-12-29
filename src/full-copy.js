// The file with everything in it: the app's Full copy, and the backup before a database change. Both are made here, so
// restore-check can read either.
import { CHANGES } from './changes.js';
import { Refusal } from './refusal.js';

export const FORMAT = 'client-board-export-3';

export async function fullCopy(tables, changes, now) {
  if (!changes.includes(CHANGES[0])) throw new Refusal(500, "This database has lost its list of the changes it had, so a full copy of it couldn't be loaded back in. It stopped, and nothing was saved. Don't change anything else. Your database company may be able to go back to an earlier time.");
  return seal({ format: FORMAT, exported_at: now, changes, counts: Object.fromEntries(Object.entries(tables).map(([table, rows]) => [table, rows.length])), tables });
}

// A fingerprint of everything else in the file, so a file that was cut off, edited or mixed with another is noticed.
// It is for damage, not for security: someone who changes a file on purpose can write a new fingerprint too.
export async function seal({ fingerprint: _, ...rest }) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(rest)));
  return { ...rest, fingerprint: [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('') };
}
export const isWhole = async (copy) => (await seal(copy)).fingerprint === copy.fingerprint;
