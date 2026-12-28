// Turns a CSV file into text without damaging accented names.
// Newer programs save as UTF-8. Older Excel on Windows saves as Windows-1252, where "é" is stored differently.
const DAMAGED = "This file's accented letters can't be read safely, so nothing was imported. In Excel, choose Save As, then \"CSV UTF-8\", and try again.";

export function readCsv(bytes) {
  const start = [...new Uint8Array(bytes).slice(0, 2)].join();
  if (start === '255,254' || start === '254,255') return { text: new TextDecoder(start === '255,254' ? 'utf-16le' : 'utf-16be').decode(bytes), older: false };
  let text, older = false;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch {
    older = true;
    text = new TextDecoder('windows-1252').decode(bytes);
  }
  // Control characters mean the guess was wrong. A question-mark diamond means it was damaged before we got it.
  if (/[\u0000-\u0008\u000e-\u001f\u0080-\u009f\ufffd]/.test(text)) throw new Error(DAMAGED);
  return { text, older };
}
