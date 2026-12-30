import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { seedContent } from '../scripts/made-up-content.mjs';

test('a first-start retry reuses uploaded content and fills all six networks', async (t) => {
  const day = '2026-12-29';
  const url = 'http://127.0.0.1:8877';
  const setup = { brands: [], profiles: [], files: [] };
  const seeds = [];
  const data = {
    contentSetup: async () => structuredClone(setup),
    saveBrand: async (_, fields) => {
      const brand = { id: randomUUID(), ...fields };
      setup.brands.push(brand);
      return brand;
    },
    saveProfile: async (_, fields) => {
      const profile = { id: randomUUID(), weekly: [], version: 1, ...fields };
      setup.profiles.push(profile);
      return profile;
    },
    saveTimes: async (id, update) => {
      const profile = setup.profiles.find(row => row.id === id);
      assert.equal(update.version, profile.version);
      assert.equal(update.weekly.length, 3);
      profile.weekly = update.weekly;
      profile.version++;
    },
    seedPosts: async (rows) => seeds.push(rows),
  };

  let interrupted = true;
  t.mock.method(globalThis, 'fetch', async (target, options) => {
    assert.equal(target.origin, url);
    assert.equal(target.pathname, '/api/content/files');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers['x-client-board'], '1');
    assert.equal(options.headers.cookie, 'made_up_login=owner');
    const brand = target.searchParams.get('brand');
    assert.ok(setup.brands.some(record => record.id === brand));
    const bytes = options.body;
    const mime = options.headers['content-type'];
    if (mime === 'video/mp4') {
      assert.equal(bytes.subarray(4, 8).toString(), 'ftyp');
    } else {
      assert.equal(mime, 'image/jpeg');
      assert.equal(bytes.subarray(0, 3).toString('hex'), 'ffd8ff');
    }
    const checksum = createHash('md5').update(bytes).digest('hex');
    assert.ok(!setup.files.some(file => file.brand_id === brand && file.checksum === checksum));
    const file = { id: randomUUID(), brand_id: brand, mime, bytes: bytes.length, checksum };
    setup.files.push(file);
    if (interrupted) {
      interrupted = false;
      throw new Error('The upload response was lost.');
    }
    return Response.json({ file }, { status: 201 });
  });

  await assert.rejects(seedContent(data, 'https://example.com', { day }), /only be added on this computer/);
  await assert.rejects(seedContent(data, url, { day }), /upload response was lost/);
  assert.equal(setup.files.length, 1);
  assert.equal(seeds.length, 0);

  await seedContent(data, url, { day });
  const [rows] = seeds;
  assert.equal(setup.brands.length, 2);
  assert.equal(setup.profiles.length, 7);
  assert.equal(setup.files.length, 38);
  assert.equal(setup.profiles.filter(p => p.platform === 'instagram').length, 2);
  assert.deepEqual(new Set(setup.profiles.map(p => p.platform)), new Set(['instagram', 'tiktok', 'youtube', 'x', 'threads', 'linkedin']));
  assert.equal(new Set(rows.map(row => row.batch)).size, rows.length);

  for (const profile of setup.profiles) {
    const posts = rows.filter(row => row.profile_id === profile.id);
    const states = new Set(posts.map(row => row.state));
    assert.deepEqual(states, new Set(['review', 'draft', 'rejected', 'posted', 'scheduled']));
    assert.ok(posts.filter(row => row.state === 'review').length >= 8);
    assert.ok(posts.some(row => row.state === 'scheduled' && row.proposed_at < day));
    assert.ok(posts.some(row => row.state === 'scheduled' && row.proposed_at > day));
    assert.ok(posts.some(row => row.state === 'posted' && row.posted_at.startsWith('2026-12-28')));
    assert.ok(posts.some(row => row.proposed_at?.startsWith('2026-12-14')));
    assert.ok(posts.some(row => row.proposed_at?.startsWith('2027-01-14')));
    for (const row of posts) {
      for (const id of [...row.media, ...[row.options.coverId].filter(Boolean)]) {
        assert.equal(setup.files.find(file => file.id === id).brand_id, profile.brand_id);
      }
    }
    if (profile.platform === 'youtube') {
      const videos = new Set(posts.map(row => row.media[0]));
      assert.equal(videos.size, 4);
      assert.ok([...videos].every(id => setup.files.find(file => file.id === id).mime === 'video/mp4'));
    }
  }

  await seedContent(data, url, { day });
  assert.deepEqual(seeds[1], rows);
  assert.equal(setup.files.length, 38);
  assert.ok(setup.profiles.every(profile => profile.version === 2));
});
