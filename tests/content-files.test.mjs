import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { checkContentStorage, readConfig } from '../scripts/lib.mjs';
import { CHANGES } from '../src/changes.js';
import { fullCopy, isWhole, mediaManifest } from '../src/full-copy.js';

const sample = Uint8Array.of(255, 216, 255, 1, 2, 3, 4, 5, 6);
const checksum = createHash('md5').update(sample).digest('hex');
const row = { id: 'picture', account_id: 'business', brand_id: 'studio', mime: 'image/jpeg', bytes: sample.length, checksum };

test('a private R2 original supports ranges and can be restored only by exact bytes', async () => {
  const entry = `
    import { upload, restore, download, verify } from './content-files.js';
    import { Refusal } from './refusal.js';
    const expected = ${JSON.stringify(row)};
    export default {
      async fetch(request, { CONTENT_FILES: bucket }) {
        const { pathname: path, searchParams } = new URL(request.url);
        const allowed = request.headers.get('scope') === 'studio';
        const data = {
          prepareFile() {
            if (!allowed) throw new Refusal(404, 'Brand unavailable');
            return searchParams.has('new') ? { ...expected, id: 'another-picture' } : expected;
          },
          registerFile(file) { return file; },
          getFile() { return allowed ? expected : null; },
          lastFullCopy() { if (request.headers.get('owner') !== 'yes') throw new Refusal(403, 'Owner only'); },
        };
        try {
          if (path === '/upload') return await upload(request, bucket, data, 'studio');
          if (path === '/restore') return await restore(request, bucket, data, 'picture');
          if (path === '/verify') {
            await verify(bucket, expected);
            return new Response(null, { status: 204 });
          }
          return await download(request, bucket, data, 'picture');
        } catch (error) {
          return Response.json({ error: error.message }, { status: error.status ?? 500 });
        }
      },
    };
  `;
  const root = fileURLToPath(new URL('../src/', import.meta.url));
  const mf = new Miniflare(convertV4MiniflareOptions({
    modulesRoot: root,
    modules: [
      { type: 'ESModule', path: `${root}main.js`, contents: entry },
      { type: 'ESModule', path: `${root}content-files.js` },
      { type: 'ESModule', path: `${root}refusal.js` },
    ],
    compatibilityDate: '2026-12-01',
    r2Buckets: { CONTENT_FILES: 'made-up-content' },
  }));
  const fetch = (path, opts) => mf.dispatchFetch(`https://app.example${path}`, opts);
  const upload = (path, body, headers = {}) => fetch(path, {
    method: 'POST', body,
    headers: { scope: 'studio', 'x-client-board': '1', 'content-length': String(body.length), 'content-type': 'image/jpeg', ...headers },
  });

  try {
    assert.equal((await upload('/restore', sample)).status, 403);
    assert.equal((await upload('/restore', Uint8Array.of(...sample.slice(0, -1), 99), { owner: 'yes' })).status, 400);
    assert.equal((await fetch('/verify')).status, 404);
    assert.equal((await upload('/upload', sample, { scope: 'other' })).status, 404);
    assert.equal((await upload('/upload', sample, { 'x-client-board': '' })).status, 403);
    assert.equal((await upload('/upload', sample, { 'content-type': 'image/png' })).status, 415);
    assert.equal((await upload('/upload', sample, { 'content-type': 'image/svg+xml' })).status, 415);
    const restored = await upload('/restore', sample, { owner: 'yes' });
    assert.equal(restored.status, 200);
    assert.equal((await restored.json()).file.account_id, undefined);
    const added = await upload('/upload?new', sample);
    assert.equal(added.status, 201);
    assert.deepEqual((await added.json()).file, { id: 'another-picture', brand_id: 'studio', mime: 'image/jpeg', bytes: 9, checksum });
    assert.equal((await upload('/upload', sample)).status, 409);
    assert.equal((await fetch('/verify')).status, 204);
    assert.equal((await fetch('/file', { headers: { scope: 'other', range: 'bytes=1-2' } })).status, 404);
    for (const [range, expected, contentRange] of [
      ['bytes=1-3', sample.slice(1, 4), 'bytes 1-3/9'],
      ['bytes=8-', sample.slice(8), 'bytes 8-8/9'],
      ['bytes=-2', sample.slice(-2), 'bytes 7-8/9'],
    ]) {
      const response = await fetch('/file', { headers: { scope: 'studio', range } });
      assert.equal(response.status, 206);
      assert.equal(response.headers.get('content-range'), contentRange);
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
      assert.deepEqual(new Uint8Array(await response.arrayBuffer()), expected);
    }
    for (const range of ['bytes=9-', 'bytes=-0', 'bytes=8-7', 'bytes=1-2,3-4']) {
      const response = await fetch('/file', { headers: { scope: 'studio', range } });
      assert.equal(response.status, 416);
      assert.equal(response.headers.get('content-range'), 'bytes */9');
    }
    const response = await fetch('/file?download=1', { headers: { scope: 'studio' } });
    assert.equal(response.headers.get('content-disposition'), 'attachment; filename="file-picture.jpg"');
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), sample);
  } finally {
    await mf.dispose();
  }
});

test('the exact database copy lists ordered files and rejects wrong brands', async () => {
  const tables = {
    accounts: [{ id: 'business' }],
    content_brands: [{ id: 'studio', account_id: 'business' }, { id: 'other', account_id: 'business' }],
    content_profiles: [{ id: 'page', brand_id: 'studio', account_id: 'business' }],
    content_files: [row, { ...row, id: 'second' }, { ...row, id: 'cover' }],
    content_posts: [{ id: 'draft', profile_id: 'page', account_id: 'business', media: '["second","picture"]', options: '{"coverId":"cover"}' }],
  };
  const copy = await fullCopy(tables, CHANGES, '2026-12-29');
  assert.equal(await isWhole(copy), true);
  assert.deepEqual(mediaManifest(copy), {
    fingerprint: copy.fingerprint, files: tables.content_files,
    posts: [{ id: 'draft', profile_id: 'page', media: ['second', 'picture'], coverId: 'cover' }],
  });
  assert.throws(() => mediaManifest({ ...copy, media: { ...copy.media, files: [] } }), /does not match/);
  for (const files of [
    [row, { ...row, id: 'cover' }],
    [row, { ...row, id: 'second', brand_id: 'other' }, { ...row, id: 'cover' }],
  ]) {
    await assert.rejects(fullCopy({ ...tables, content_files: files }, CHANGES, '2026-12-29'), /invalid Content files/);
  }
});

test('online buckets are optional and unique to each copy', () => {
  const config = readConfig();
  checkContentStorage(config);
  const bucket = (bucket_name) => ({ binding: 'CONTENT_FILES', bucket_name });
  config.env.practice.r2_buckets = [bucket('made-up-practice')];
  config.env.real.r2_buckets = [bucket('made-up-real')];
  checkContentStorage(config);
  config.env.practice.r2_buckets = config.env.real.r2_buckets;
  assert.throws(() => checkContentStorage(config), /different CONTENT_FILES bucket/);
  config.env.practice.r2_buckets = [{ ...bucket('made-up-practice'), remote: true }];
  assert.throws(() => checkContentStorage(config), /remote development off/);
});
