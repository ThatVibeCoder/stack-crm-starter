import assert from 'node:assert/strict';
import test from 'node:test';
import { service } from '../src/post-blotato.js';
import { Refusal } from '../src/refusal.js';

const API = 'https://backend.blotato.com/v2';
const STORE = 'https://database.blotato.io';
const PLACEHOLDER = 'fixture-placeholder==';
const UTC = '2099-05-02T13:45:00.000Z';
const WRONG_TIME = '2099-05-02T13:46:00Z';
const ID = 'submission-fixture';
const A = { id: '00000001-0000-4000-8000-000000000000', mime: 'image/jpeg', bytes: 3 };
const B = { id: '00000002-0000-4000-8000-000000000000', mime: 'image/jpeg', bytes: '3' };
const VIDEO = { id: '00000003-0000-4000-8000-000000000000', mime: 'video/mp4', bytes: 90_000 };
const COVER = { id: '00000004-0000-4000-8000-000000000000', mime: 'image/jpeg', bytes: 3 };
const IMAGE_A = `${STORE}/storage/v1/object/public/example/first.jpg`;
const IMAGE_B = `${STORE}/storage/v1/object/public/example/second.jpg`;
const MOVIE = `${STORE}/storage/v1/object/public/example/clip.mp4`;
const THUMBNAIL = `${STORE}/storage/v1/object/public/example/cover.jpg`;
const SIGNED = `${STORE}/storage/v1/object/upload/sign/example/file.jpg?token=fixture`;
const TIKTOK = { audience: 'friends', allowComments: true, allowDuet: false, allowStitch: true,
  paidPartnership: true, ownBrand: false, synthetic: true };
const YOUTUBE = { title: '  A shape  ', visibility: 'unlisted', notify: false, forKids: true, synthetic: false };

const makePost = (platform, media = [], options = {}) => ({ platform, destination: '1234', caption: 'A shape', media, options, utc: UTC });

function fixture(...replies) {
  const calls = [];
  const connection = service.connect(PLACEHOLDER, async (url, init) => {
    const reply = replies[calls.length];
    calls.push({ url, ...init });
    if (typeof reply === 'function') return reply(url, init);
    if (reply instanceof Response) return reply;
    if (!reply) throw new Error('Unexpected fixture request');
    return Response.json(reply[1], { status: reply[0] });
  });
  return { connection, calls };
}

test('discovery maps six networks, preserves distinct account identity and allows an empty list', async () => {
  assert.throws(() => service.connect(PLACEHOLDER), Refusal);
  const remote = ['instagram', 'tiktok', 'twitter', 'threads', 'youtube', 'linkedin', 'facebook'];
  const items = remote.map((platform, index) => ({ id: String(index), platform, username: `fixture-${index}` }));
  items.push({ id:'9', platform:'instagram', username:'', fullname:'fixture-0' });
  items.push({ ...items[1], id: '8' });
  const { connection, calls } = fixture([200, { items }], [200, { items: [] }]);
  assert.deepEqual(await connection.profiles(), [
    { id: '0', platform: 'instagram', handle: 'fixture-0' },
    { id: '1', platform: 'tiktok', handle: 'fixture-1' },
    { id: '2', platform: 'x', handle: 'fixture-2' },
    { id: '3', platform: 'threads', handle: 'fixture-3' },
    { id: '4', platform: 'youtube', handle: 'fixture-4' },
    { id: '5', platform: 'linkedin', handle: 'fixture-5' },
    { id: '8', platform: 'tiktok', handle: 'fixture-1' },
  ]);
  assert.deepEqual(await connection.profiles(), []);
  assert.deepEqual(calls, Array.from({ length: 2 }, () => ({ url: API + '/users/me/accounts', method: 'GET',
    headers: { 'blotato-api-key': PLACEHOLDER }, redirect: 'manual', credentials: 'omit' })));
});

test('payloads preserve ordered media, account, time and all supported platform settings', async () => {
  const cases = [
    [makePost('x'), [], 'twitter', {}],
    [makePost('threads', [VIDEO]), [MOVIE], 'threads', {}],
    [makePost('linkedin', [B, A]), [IMAGE_B, IMAGE_A], 'linkedin', {}],
    [makePost('instagram', [B, A]), [IMAGE_B, IMAGE_A], 'instagram', {}],
    [makePost('instagram', [VIDEO], { coverId: COVER.id }), [MOVIE, THUMBNAIL], 'instagram',
      { mediaType: 'reel', coverImageUrl: THUMBNAIL }, [MOVIE]],
    [makePost('instagram', [VIDEO]), [MOVIE], 'instagram', { mediaType: 'reel' }],
    [makePost('tiktok', [B, A], { ...TIKTOK, coverIndex: 0 }), [IMAGE_B, IMAGE_A], 'tiktok',
      { privacyLevel: 'MUTUAL_FOLLOW_FRIENDS', disabledComments: false, disabledDuet: true, disabledStitch: false,
        isBrandedContent: true, isYourBrand: false, isAiGenerated: true, imageCoverIndex: 0 }],
    [makePost('tiktok', [VIDEO], { ...TIKTOK, audience: 'followers', frameMs: 1500 }), [MOVIE], 'tiktok',
      { privacyLevel: 'FOLLOWER_OF_CREATOR', disabledComments: false, disabledDuet: true, disabledStitch: false,
        isBrandedContent: true, isYourBrand: false, isAiGenerated: true, videoCoverTimestamp: 1500 }],
    [{ ...makePost('youtube', [VIDEO], { ...YOUTUBE, coverId: COVER.id }), cover: COVER },
      [MOVIE, THUMBNAIL], 'youtube', { title: 'A shape', privacyStatus: 'unlisted', shouldNotifySubscribers: false,
        isMadeForKids: true, containsSyntheticMedia: false, thumbnailUrl: THUMBNAIL }, [MOVIE]],
  ];
  for (const [snapshot, refs, platform, targetExtras, mediaUrls = refs] of cases) {
    const { connection, calls } = fixture([201, { postSubmissionId: ID, scheduledTime: '2099-05-02T09:45:00-04:00' }]);
    const payload = connection.prepare(snapshot, refs);
    assert.deepEqual(await connection.schedule(payload, UTC), { submissionId: ID, utc: UTC });
    assert.equal(calls.length, 1);
    const [call] = calls;
    assert.deepEqual({ ...call, body: JSON.parse(call.body) }, { url: API + '/posts', method: 'POST',
      redirect: 'manual', credentials: 'omit', headers: { 'blotato-api-key': PLACEHOLDER, 'Content-Type': 'application/json' },
      body: { post: { accountId: '1234', content: { platform, text: 'A shape', mediaUrls },
        target: { targetType: platform, ...targetExtras } }, scheduledTime: UTC } });
  }
  const { connection, calls } = fixture();
  for (const [audience, privacy] of [['only me', 'SELF_ONLY'], ['public', 'PUBLIC_TO_EVERYONE']]) {
    const post = makePost('tiktok', [A], { ...TIKTOK, audience });
    assert.equal(connection.prepare(post, [IMAGE_A]).post.target.privacyLevel, privacy);
  }
  assert.deepEqual(calls, []);
});

test('unsupported drafts, reference lists and dispatch times make zero requests', async () => {
  const { connection, calls } = fixture();
  for (const post of [
    makePost('facebook'), makePost('instagram'), makePost('threads', [A, B]),
    makePost('instagram', [VIDEO, A]), makePost('instagram', [A], { coverId: COVER.id }),
    makePost('tiktok', [{ ...A, mime: 'image/png' }], TIKTOK), makePost('tiktok', [A], { ...TIKTOK, coverIndex: 1 }),
    makePost('tiktok', [VIDEO], { ...TIKTOK, frameMs: 60_000 }),
    makePost('youtube', [VIDEO], { ...YOUTUBE, title: '<title>' }),
    { ...makePost('youtube', [VIDEO], { ...YOUTUBE, coverId: COVER.id }), cover: { ...COVER, bytes: 2_000_001 } },
    makePost('linkedin', [{ ...VIDEO, bytes: 74_999 }]), makePost('linkedin', [], { pageId: '1' }),
    { ...makePost('x'), caption: '🌱'.repeat(141) }, { ...makePost('x'), utc: '2099-02-30T12:00:00Z' },
  ]) {
    assert.throws(() => connection.validate(post), Refusal);
  }
  assert.equal(connection.validate(makePost('x')), undefined);
  const post = makePost('instagram', [A]);
  for (const refs of [[], [IMAGE_A, IMAGE_B], [SIGNED], ['https://unknown.invalid/file.jpg'], Array(1)]) {
    assert.throws(() => connection.prepare(post, refs), Refusal);
  }
  const payload = connection.prepare(post, [IMAGE_A]);
  for (const time of [WRONG_TIME, '2099-05-02T13:45:30Z', '2099-05-02T09:45:00-04:00', null]) {
    await assert.rejects(connection.schedule(payload, time), error => error instanceof Refusal && error.extra.mayPublish === false);
  }
  await assert.rejects(connection.schedule({ ...payload, scheduledTime: '2000-01-01T12:00:00Z' }, '2000-01-01T12:00:00Z'), Refusal);
  assert.deepEqual(calls, []);
});

test('presigned upload uses the original URL and raw bytes, with the credential only on reservation', async () => {
  const pixels = new Uint8Array([1, 2, 3]);
  const { connection, calls } = fixture([201, { presignedUrl: SIGNED, publicUrl: IMAGE_A }], new Response(null, { status: 204 }));
  assert.equal(await connection.upload({ mime: A.mime, bytes: A.bytes, body: pixels }), IMAGE_A);
  assert.equal(calls.length, 2);
  const [reservation, upload] = calls;
  assert.equal(reservation.url, API + '/media/uploads');
  assert.equal(reservation.method, 'POST');
  assert.equal(reservation.headers['blotato-api-key'], PLACEHOLDER);
  assert.match(JSON.parse(reservation.body).filename, /^[0-9a-f-]{36}\.jpg$/);
  assert.deepEqual(upload, { url: SIGNED, method: 'PUT', headers: { 'Content-Type': A.mime },
    body: pixels, redirect: 'manual', credentials: 'omit' });
});

test('presigned upload refuses unsafe URLs and unknown or incomplete transfers', async () => {
  for (const presignedUrl of [
    'https://database.blotato.io.invalid/file?token=fixture', 'http://database.blotato.io/file?token=fixture',
    'https://placeholder@database.blotato.io/file?token=fixture', `${STORE}:9000/file?token=fixture`,
    `${STORE}/../file?token=fixture`, `${STORE}/file?token=${encodeURIComponent(PLACEHOLDER)}`, IMAGE_A,
  ]) {
    const { connection, calls } = fixture([201, { presignedUrl, publicUrl: IMAGE_A }]);
    await assert.rejects(connection.upload({ mime: A.mime, bytes: 3, body: new Uint8Array(3) }), Refusal);
    assert.equal(calls.length, 1);
  }
  for (const publicUrl of [SIGNED, 'https://unknown.invalid/fixture.jpg', `${IMAGE_A}#fragment`]) {
    const { connection, calls } = fixture([201, { presignedUrl: SIGNED, publicUrl }]);
    await assert.rejects(connection.upload({ mime: A.mime, bytes: 3, body: new Uint8Array(3) }), Refusal);
    assert.equal(calls.length, 1);
  }
  const { connection, calls } = fixture();
  await assert.rejects(connection.upload({ mime: A.mime, bytes: 3, body: new Uint8Array(2) }), Refusal);
  assert.deepEqual(calls, []);

  for (const actual of [2, 3, 4]) {
    const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(actual)); controller.close(); } });
    const { connection, calls } = fixture([201, { presignedUrl: SIGNED, publicUrl: IMAGE_A }], async (_url, init) => {
      assert.equal((await new Response(init.body).arrayBuffer()).byteLength, actual);
      return new Response(null, { status: 204 });
    });
    const result = connection.upload({ mime: A.mime, bytes: 3, body: stream });
    if (actual === 3) assert.equal(await result, IMAGE_A);
    else await assert.rejects(result, Refusal);
    assert.equal(calls.length, 2);
  }
});

test('an uncertain create preserves only a valid receipt and does not repeat the request', async () => {
  for (const body of [{ postSubmissionId: ID }, { postSubmissionId: ID, scheduledTime: WRONG_TIME },
    { postSubmissionId: ID, scheduledTime: 'tomorrow' }]) {
    const { connection, calls } = fixture([201, body]);
    assert.deepEqual(await connection.schedule(connection.prepare(makePost('x'), []), UTC), { submissionId: ID });
    assert.equal(calls.length, 1);
  }
  for (const reply of [
    [200, { postSubmissionId: ID, scheduledTime: UTC }], [429, { message: PLACEHOLDER }], [500, { error: PLACEHOLDER }],
    [201, { postSubmissionId: PLACEHOLDER }], [201, { postSubmissionId: '../fixture' }], [201, null],
    new Response('{malformed', { status: 201 }), () => { throw new Error(PLACEHOLDER); },
  ]) {
    const { connection, calls } = fixture(reply);
    await assert.rejects(connection.schedule(connection.prepare(makePost('x'), []), UTC),
      error => error instanceof Refusal && error.extra.mayPublish === true && !error.message.includes(PLACEHOLDER));
    assert.equal(calls.length, 1);
  }
});

test('status requires the original receipt and matching time when supplied', async () => {
  const url = 'https://x.com/i/status/1234';
  const get = (status, more) => [200, { postSubmissionId: ID, status, ...more }];
  const { connection, calls } = fixture(
    get('scheduled', { scheduledTime: '2099-05-02T13:45:00Z' }), get('scheduled', { scheduledTime: WRONG_TIME }),
    get('scheduled'), get('published', { scheduledTime: WRONG_TIME }), get('published', { publicUrl: url }),
    get('published', { publicUrl: 'javascript:alert(1)' }),
    get('published', { publicUrl: `https://example.invalid/${encodeURIComponent(PLACEHOLDER)}` }),
    get('published', { publicUrl: 'https://placeholder@example.invalid/file' }), get('published', { postSubmissionId: 'other' }),
    get('in-progress'), get('failed', { errorMessage: PLACEHOLDER }), get('cancelled'), [404, {}],
    new Response('{malformed', { status: 200 }), () => { throw new Error(PLACEHOLDER); },
  );
  const check = () => connection.status({ submissionId: ID, utc: UTC });
  for (const result of [{ state: 'queued' }, { state: 'checking' }, { state: 'checking' }, { state: 'checking' },
    { state: 'posted', url }, { state: 'posted' }, { state: 'posted' }, { state: 'posted' },
    ...Array.from({ length: 7 }, () => ({ state: 'checking' }))]) assert.deepEqual(await check(), result);
  assert.deepEqual(await connection.status({ submissionId: '../fixture', utc: UTC }), { state: 'checking' });
  assert.equal(calls.length, 15);
  for (const call of calls) assert.deepEqual(call, { url: `${API}/posts/${ID}`, method: 'GET',
    headers: { 'blotato-api-key': PLACEHOLDER }, redirect: 'manual', credentials: 'omit' });
});

test('malformed discovery never leaks provider errors or pretends that no profiles exist', async () => {
  for (const reply of [[401, { message: PLACEHOLDER }], [200, []], [200, { items: [null] }],
    [200, { items: [{ id: '1', platform: 'instagram', username: PLACEHOLDER }] }],
    [200, { items: [{ id: '1', platform: 'instagram', username: 'fixture' },
      { id: '1', platform: 'instagram', username: 'fixture' }] }],
  ]) {
    const { connection, calls } = fixture(reply);
    await assert.rejects(connection.profiles(), error => error instanceof Refusal && !error.message.includes(PLACEHOLDER));
    assert.equal(calls.length, 1);
  }
});

test('Worker accepts the request options and streams media without following redirects',async t=>{
  const {Miniflare,convertV4MiniflareOptions}=await import('miniflare');
  const {ROOT}=await import('../scripts/lib.mjs');
  const entry=`
    import {service} from './src/post-blotato.js';
    export default {async fetch(){
      const calls=[];
      const client=service.connect(crypto.randomUUID(),async (_,init)=>{
        const req=new Request('https://example.invalid',init);
        calls.push([req.method,req.redirect]);
        if(req.method==='GET')return Response.json({items:[]});
        if(req.method==='POST')return Response.json({presignedUrl:${JSON.stringify(SIGNED)},publicUrl:${JSON.stringify(IMAGE_A)}},{status:201});
        const bytes=await req.arrayBuffer();
        return new Response(null,{status:bytes.byteLength===3?204:400});
      });
      await client.profiles();
      await client.upload({mime:'image/jpeg',bytes:3,body:new Response(new Uint8Array(3)).body});
      return Response.json(calls);
    }}
  `;
  const mf=new Miniflare(convertV4MiniflareOptions({
    modulesRoot:ROOT,compatibilityDate:'2026-12-01',compatibilityFlags:['nodejs_compat'],
    modules:[{type:'ESModule',path:ROOT+'fixture.js',contents:entry},
      ...['src/post-blotato.js','src/refusal.js','public/content-rules.js'].map(file=>({type:'ESModule',path:ROOT+file}))],
    outboundService:()=>assert.fail('no outbound calls'),
  }));
  t.after(()=>mf.dispose());
  const result=await mf.dispatchFetch('https://example.invalid');
  const body=await result.text();
  assert.equal(result.status,200,body);
  assert.deepEqual(JSON.parse(body),[['GET','manual'],['POST','manual'],['PUT','manual']]);
});
