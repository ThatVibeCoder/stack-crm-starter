import { PHOTO_BYTES, VIDEO_BYTES, validatePost } from '../public/content-rules.js';
import { Refusal } from './refusal.js';

const API = 'https://backend.blotato.com/v2';
const MEDIA_HOST = 'database.blotato.io';
const NETWORKS = Object.freeze({ instagram: 'instagram', tiktok: 'tiktok', x: 'twitter',
  threads: 'threads', youtube: 'youtube', linkedin: 'linkedin' });
const AUDIENCES = Object.freeze({ 'only me': 'SELF_ONLY', public: 'PUBLIC_TO_EVERYONE',
  friends: 'MUTUAL_FOLLOW_FRIENDS', followers: 'FOLLOWER_OF_CREATOR' });
const FORMATS = Object.freeze({ 'image/jpeg': ['jpg', PHOTO_BYTES], 'image/png': ['png', PHOTO_BYTES],
  'video/mp4': ['mp4', VIDEO_BYTES] });

const idIsSafe = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value);

function httpsUrl(value) {
  if (typeof value !== 'string' || value.length > 4096 || !/^https:\/\/[^/]/.test(value)
    || /[\s\\\u0000-\u001f\u007f]/u.test(value) || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.origin === 'null' || !url.hostname || url.username || url.password || url.port) return null;
  return url;
}

function instant(value) {
  if (typeof value !== 'string') return null;
  const parts = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.exec(value);
  if (!parts) return null;
  const time = Date.parse(value);
  const wall = new Date(`${parts[1]}.000Z`);
  if (!Number.isFinite(time) || !Number.isFinite(+wall) || wall.toISOString().slice(0, 19) !== parts[1]) return null;
  return time;
}

function scheduledInstant(value) {
  const time = instant(value);
  return time !== null && value.endsWith('Z') && time % 60_000 === 0 ? time : null;
}

function invalidTime() {
  return new Refusal(400, 'Choose a future posting minute.', { mayPublish: false });
}

function checkSnapshot(snapshot) {
  const { platform, destination, caption, media, options, utc, cover } = snapshot ?? {};
  if (!idIsSafe(destination)) throw new Refusal(400, 'Choose a connected account.');
  if (scheduledInstant(utc) === null) throw invalidTime();
  if (typeof caption !== 'string' || !Array.isArray(media) || [...media].some(file => !file)) {
    throw new Refusal(400, 'Choose files and enter a caption.');
  }

  // A separate cover is already checked against the private file manifest by the caller.
  const coverRecord = cover ?? { id: options?.coverId, mime: 'image/jpeg', bytes: 1 };
  let post;
  try {
    post = validatePost(platform, { caption, media: media.map(file => file.id), options },
      options?.coverId ? [...media, coverRecord] : media, true);
  } catch (error) {
    throw new Refusal(400, error.message);
  }
  if (platform === 'linkedin' && media[0]?.mime === 'video/mp4' && Number(media[0].bytes) < 75_000) {
    throw new Refusal(400, 'Choose a LinkedIn video of at least 75 KB.');
  }
  return post;
}

function targetFor(platform, video, options, coverUrl) {
  const targetType = NETWORKS[platform];
  if (platform === 'instagram' && video) {
    return { targetType, mediaType: 'reel', ...(coverUrl && { coverImageUrl: coverUrl }) };
  }
  if (platform === 'tiktok') {
    return { targetType, privacyLevel: AUDIENCES[options.audience], disabledComments: !options.allowComments,
      disabledDuet: !options.allowDuet, disabledStitch: !options.allowStitch,
      isBrandedContent: options.paidPartnership, isYourBrand: options.ownBrand, isAiGenerated: options.synthetic,
      ...(Object.hasOwn(options, 'coverIndex') && { imageCoverIndex: options.coverIndex }),
      ...(Object.hasOwn(options, 'frameMs') && { videoCoverTimestamp: options.frameMs }) };
  }
  if (platform === 'youtube') {
    return { targetType, title: options.title, privacyStatus: options.visibility, shouldNotifySubscribers: options.notify,
      isMadeForKids: options.forKids, containsSyntheticMedia: options.synthetic,
      ...(coverUrl && { thumbnailUrl: coverUrl }) };
  }
  return { targetType };
}

function connect(key, request) {
  if (typeof request !== 'function' || typeof key !== 'string' || !/^[\x21-\x7e]+$/.test(key)) {
    throw new Refusal(503, 'Blotato is unavailable. Check the connection.');
  }

  const encodedKey = encodeURIComponent(key);
  const withoutKey = value => typeof value === 'string' && !value.includes(key) && !value.includes(encodedKey);
  const safeId = value => idIsSafe(value) && withoutKey(value);
  const checking = () => ({ state: 'checking' });

  async function send(url, init) {
    try {
      const response = await request(url, { ...init, redirect: 'manual', credentials: 'omit' });
      return response?.redirected ? null : response;
    } catch {
      return null;
    }
  }

  async function api(path, method, expected, body) {
    const response = await send(API + path, { method, headers: {
      'blotato-api-key': key, ...(body !== undefined && { 'Content-Type': 'application/json' }),
    }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    if (response?.status !== expected) return null;
    try {
      return await response.json();
    } catch {
      return null;
    }
  }

  function mediaUrl(value, signed = false) {
    const url = withoutKey(value) && httpsUrl(value);
    return url && url.hostname === MEDIA_HOST && url.href === value && !value.includes('#')
      && (signed ? Boolean(url.search) : !value.includes('?'));
  }

  async function profiles() {
    const response = await api('/users/me/accounts', 'GET', 200);
    const unavailable = () => new Refusal(503, 'Blotato accounts could not be read. Check the connection.');
    if (!Array.isArray(response?.items)) throw unavailable();
    const profiles = [];
    const ids = new Set();
    for (const row of response.items) {
      if (typeof row?.platform !== 'string') throw unavailable();
      const platform = row.platform === 'twitter' ? 'x' : row.platform;
      if (!Object.hasOwn(NETWORKS, platform) || NETWORKS[platform] !== row.platform) continue;
      // A display name can belong to a different profile with the same handle.
      // Skip a destination with no username instead of guessing its identity.
      const handle = row.username;
      if (handle == null || handle === '') continue;
      if (!safeId(row.id) || ids.has(row.id) || !withoutKey(handle) || !handle.trim()
        || handle.length > 200 || /[\p{Cc}\p{Cf}\p{Cs}<>]/u.test(handle)) throw unavailable();
      ids.add(row.id);
      profiles.push({ id: row.id, platform, handle: handle.trim() });
    }
    return profiles;
  }

  async function upload({ mime, bytes, body } = {}) {
    const format = Object.hasOwn(FORMATS, mime) && FORMATS[mime];
    const length = typeof bytes === 'string' && /^\d+$/.test(bytes) ? Number(bytes) : bytes;
    if (!format || !Number.isSafeInteger(length) || length < 1 || length > format[1]) {
      throw new Refusal(400, 'Choose a supported photo or MP4 within the file limit.');
    }

    const wrongSize = () => new Refusal(400, 'The file size changed. Pick the file again.');
    const streaming = body instanceof ReadableStream;
    if (!streaming && (!(body instanceof Blob || body instanceof ArrayBuffer || ArrayBuffer.isView(body))
      || (body instanceof Blob ? body.size : body.byteLength) !== length)) throw wrongSize();

    const unavailable = () => new Refusal(503, 'Blotato did not confirm the file transfer. Check the service.');
    const reservation = await api('/media/uploads', 'POST', 201, { filename: `${crypto.randomUUID()}.${format[0]}` });
    if (!mediaUrl(reservation?.presignedUrl, true) || !mediaUrl(reservation?.publicUrl)) throw unavailable();

    let complete = !streaming;
    if (streaming) {
      let transferred = 0;
      body = body.pipeThrough(new TransformStream({
        transform(chunk, controller) {
          if (!(chunk instanceof Uint8Array)) throw wrongSize();
          transferred += chunk.byteLength;
          if (transferred > length) throw wrongSize();
          controller.enqueue(chunk);
        },
        flush() {
          if (transferred !== length) throw wrongSize();
          complete = true;
        },
      }));
    }
    const response = await send(reservation.presignedUrl, { method: 'PUT', body,
      headers: { 'Content-Type': mime }, ...(streaming && { duplex: 'half' }) });
    if (!response?.ok || !complete) throw unavailable();
    return reservation.publicUrl;
  }

  function prepare(snapshot, refs) {
    const { caption, media, options } = checkSnapshot(snapshot);
    if (!Array.isArray(refs) || refs.length !== media.length + Number(Boolean(options.coverId))
      || [...refs].some(ref => !mediaUrl(ref))) throw new Refusal(400, 'Transfer every file before booking this post.');
    return { post: { accountId: snapshot.destination,
      content: { platform: NETWORKS[snapshot.platform], text: caption, mediaUrls: refs.slice(0, media.length) },
      target: targetFor(snapshot.platform, snapshot.media[0]?.mime === 'video/mp4', options, refs[media.length]),
    }, scheduledTime: snapshot.utc };
  }

  async function schedule(payload, utc) {
    const time = scheduledInstant(utc);
    if (time === null || time <= Date.now() || scheduledInstant(payload?.scheduledTime) !== time) throw invalidTime();
    const resolvedUtc = new Date(time).toISOString();
    const response = await api('/posts', 'POST', 201, { post: payload.post, scheduledTime: resolvedUtc });
    const submissionId = response?.postSubmissionId;
    if (!safeId(submissionId)) {
      throw new Refusal(503, 'Blotato did not confirm the booking. Check this post.', { mayPublish: true });
    }
    return { submissionId, ...(instant(response.scheduledTime) === time && { utc: resolvedUtc }) };
  }

  async function status({ submissionId, utc } = {}) {
    const time = scheduledInstant(utc);
    if (!safeId(submissionId) || time === null) return checking();
    const response = await api(`/posts/${encodeURIComponent(submissionId)}`, 'GET', 200);
    if (response?.postSubmissionId !== submissionId) return checking();
    if (response.status === 'scheduled' && instant(response.scheduledTime) === time) return { state: 'queued' };
    if (response.status === 'published'
      && (!Object.hasOwn(response, 'scheduledTime') || instant(response.scheduledTime) === time)) {
      const url = response.publicUrl;
      return { state: 'posted', ...(withoutKey(url) && httpsUrl(url) && { url }) };
    }
    return checking();
  }

  return { profiles, validate(snapshot) { checkSnapshot(snapshot); }, upload, prepare, schedule, status };
}

export const service = Object.freeze({
  id: 'blotato',
  label: 'Blotato',
  cost: 'Solo is $29 a month for five accounts. Connecting one more on a full Solo plan costs $5 a month and adds a charge that day. Lower paid slots in Billing after disconnecting an account. The seven-day trial needs a card. Cancel before it ends to avoid a charge. Posting by hand is free.',
  steps: 'Open Accounts in Blotato and connect the profile you want to use. Instagram needs a Business or Creator account. Choose a personal LinkedIn profile. Find the full key in Blotato’s API settings, including any = at the end, and follow the CRM’s connection steps. Check available slots before sending media. The trial allows five published posts total and five bookings up to seven days ahead. Solo allows 200 open bookings up to nine months ahead and three TikTok accounts in any 24 hours.',
  links: [
    { label: 'Accounts', url: 'https://my.blotato.com/accounts' },
    { label: 'API settings', url: 'https://help.blotato.com/settings/api-keys' },
    { label: 'Pricing', url: 'https://www.blotato.com/pricing' },
    { label: 'Billing and limits', url: 'https://help.blotato.com/settings/billing-and-credits' },
    { label: 'Scheduled posts', url: 'https://my.blotato.com/posts?status=scheduled' },
    { label: 'Failed posts', url: 'https://my.blotato.com/posts?status=failed' },
  ],
  mediaNotice: 'Blotato gets public links. Files may stay public after cancellation. Multiple LinkedIn photos become a swipeable document. Threads videos need a compatible MP4 export.',
  connect,
});
