// The file with everything in it: the app's Full copy, and the backup before a database change. Both are made here, so
// restore-check can read either.
export const FORMAT = 'client-board-export-3';

export const fullCopy = (tables, changes, now) => seal({
  format: FORMAT, exported_at: now, changes, counts: Object.fromEntries(Object.entries(tables).map(([table, rows]) => [table, rows.length])), tables,
});

// A fingerprint of everything else in the file, so a file that was cut off, edited or mixed with another is noticed.
// It is for damage, not for security: someone who changes a file on purpose can write a new fingerprint too.
export async function seal({ fingerprint: _, ...rest }) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(rest)));
  return { ...rest, fingerprint: [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('') };
}
export const isWhole = async (copy) => (await seal(copy)).fingerprint === copy.fingerprint;
