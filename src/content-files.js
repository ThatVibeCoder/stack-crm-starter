// Private originals. The bucket never receives a name or key from the browser.
import { Refusal } from './refusal.js';

const types = {
  'image/jpeg': { extension: 'jpg', limit: 5_000_000, signature: [0xff, 0xd8, 0xff] },
  'image/png': { extension: 'png', limit: 5_000_000, signature: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  'video/mp4': { extension: 'mp4', limit: 50_000_000, signature: [0x66, 0x74, 0x79, 0x70], offset: 4 },
};
const available = (bucket) => {
  if (!bucket) throw new Refusal(503, 'Choose file storage to save or open media on this copy.');
};
const keyFor = ({ account_id, brand_id, id }) => [account_id, brand_id, id].map(encodeURIComponent).join('/');
const storageFailed = () => new Refusal(503, 'Could not reach file storage. Check the connection and try again.');
const missing = () => new Refusal(404, 'The original file is missing or different. Check your media backup.');
const checksumOf = (object) => object?.checksums?.toJSON?.().md5 ?? object?.etag;
const matches = (object, file) => object?.size === file.bytes && checksumOf(object) === file.checksum;
export const mediaType = (mime) => Object.hasOwn(types, mime) ? types[mime] : undefined;
export const mediaId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(id);
export const mediaChecksum = (checksum) => typeof checksum === 'string' && /^[0-9a-f]{32}$/.test(checksum);
const browserFile = ({ id, brand_id, mime, bytes, checksum }) => ({ id, brand_id, mime, bytes, checksum });
export const mediaName = (file) => `file-${file.id}.${mediaType(file.mime).extension}`;

function requestFile(request) {
  if (request.headers.get('x-client-board') !== '1') throw new Refusal(403, 'Open the app to upload a file.');
  if (request.headers.has('content-encoding')) throw new Refusal(415, 'Upload the original file.');
  const mime = request.headers.get('content-type');
  const type = mediaType(mime);
  if (!type) throw new Refusal(415, 'Choose a JPEG, PNG or MP4.');
  const length = request.headers.get('content-length');
  const bytes = Number(length);
  if (!/^\d+$/.test(length ?? '') || bytes < 1 || !request.body) throw new Refusal(400, 'Choose a file with a known size.');
  if (bytes > type.limit) throw new Refusal(413, `Choose a file under ${type.limit / 1_000_000} MB.`);
  return { mime, bytes, type };
}

export async function upload(request, bucket, data, brandId) {
  available(bucket);
  const details = requestFile(request);
  const file = await data.prepareFile(brandId, details.bytes);
  const checksum = await store(request, bucket, file, details);
  const saved = await data.registerFile({ ...file, bytes: details.bytes, mime: details.mime, checksum });
  return Response.json({ file: browserFile(saved) }, { status: 201 });
}

export async function restore(request, bucket, data, id) {
  await data.lastFullCopy(); // Owner only.
  available(bucket);
  const details = requestFile(request);
  const file = await data.getFile(id);
  if (!file) throw missing();
  if (details.mime !== file.mime || details.bytes !== file.bytes || !mediaChecksum(file.checksum)) {
    throw new Refusal(400, 'Choose the original file with the same type and size.');
  }
  await store(request, bucket, file, details, file.checksum);
  return Response.json({ file: browserFile(file) });
}

async function store(request, bucket, file, { mime, bytes, type }, expected) {
  const reader = request.body.getReader();
  const { signature, offset = 0 } = type;
  const prefix = new Uint8Array(signature.length + offset);
  const chunks = [];
  let filled = 0;
  let object;
  try {
    while (filled < prefix.length) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      const part = value.subarray(0, prefix.length - filled);
      prefix.set(part, filled);
      filled += part.length;
    }
    if (filled !== prefix.length || !signature.every((byte, index) => prefix[offset + index] === byte)) {
      throw new Refusal(415, 'This file does not match its format. Choose an original JPEG, PNG or MP4.');
    }

    // Pass the checked prefix through unchanged, then resume the request stream.
    const source = new ReadableStream({
      async pull(controller) {
        if (chunks.length) return controller.enqueue(chunks.shift());
        const { done, value } = await reader.read();
        if (done) controller.close();
        else controller.enqueue(value);
      },
      cancel(reason) { return reader.cancel(reason); },
    });
    const fixed = new FixedLengthStream(bytes);
    const abort = new AbortController();
    const stream = source.pipeTo(fixed.writable, { signal: abort.signal });
    try {
      [object] = await Promise.all([
        bucket.put(keyFor(file), fixed.readable, {
          onlyIf: new Headers({ 'If-None-Match': '*' }),
          httpMetadata: { contentType: mime },
          ...(expected && { md5: expected }),
        }).then((saved) => {
          if (!saved) throw new Refusal(409, 'An original is already stored for this file.');
          return saved;
        }),
        stream,
      ]);
    } catch (error) {
      if (error instanceof Refusal) throw error;
      if (expected) throw new Refusal(400, 'Could not restore this file. Check storage and use the exact original.');
      throw storageFailed();
    } finally {
      abort.abort();
    }
  } finally {
    // Cancellation on a rejected signature must not mask its original error.
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const checksum = checksumOf(object);
  if (!object || object.size !== bytes || !mediaChecksum(checksum)) throw storageFailed();
  if (expected && checksum !== expected) throw missing();
  return checksum;
}

export async function verify(bucket, file) {
  available(bucket);
  const object = await bucket.head(keyFor(file)).catch(() => { throw storageFailed(); });
  if (!matches(object, file)) throw missing();
}

function byteRange(header, bytes) {
  if (header === null) return {};
  const bounds = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!bounds || (!bounds[1] && !bounds[2])) return null;
  if (!bounds[1]) {
    const length = Math.min(Number(bounds[2]), bytes);
    return length ? { offset: bytes - length, length } : null;
  }
  const offset = Number(bounds[1]);
  const end = bounds[2] ? Math.min(Number(bounds[2]), bytes - 1) : bytes - 1;
  return offset < bytes && end >= offset ? { offset, length: end - offset + 1 } : null;
}

export async function download(request, bucket, data, id) {
  available(bucket);
  const file = await data.getFile(id);
  if (!file || !mediaId(file.id) || !mediaType(file.mime)) throw missing();
  const range = byteRange(request.headers.get('range'), file.bytes);
  const headers = new Headers({
    'accept-ranges': 'bytes',
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
  });
  if (!range) {
    headers.set('content-range', `bytes */${file.bytes}`);
    return new Response(null, { status: 416, headers });
  }
  const { offset, length } = range;
  const object = await bucket.get(keyFor(file), { ...(length && { range }) }).catch(() => { throw storageFailed(); });
  if (!object?.body || !matches(object, file)) {
    await object?.body?.cancel().catch(() => {});
    throw missing();
  }
  headers.set('content-type', file.mime);
  headers.set('content-length', length ?? file.bytes);
  const attachment = new URL(request.url).searchParams.get('download') === '1';
  headers.set('content-disposition', `${attachment ? 'attachment' : 'inline'}; filename="${mediaName(file)}"`);
  if (length) headers.set('content-range', `bytes ${offset}-${offset + length - 1}/${file.bytes}`);
  return new Response(object.body, { status: length ? 206 : 200, headers });
}

// Send only the exact private original that was reviewed, never a browser URL.
export async function originalStream(bucket, file) {
  available(bucket);
  const object = await bucket.get(keyFor(file)).catch(() => { throw storageFailed(); });
  if (!matches(object,file)) throw missing();
  return object.body;
}
