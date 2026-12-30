import { approve, checkDelivery, serviceSettings } from './content-delivery.js';
import { upload, download, restore, verify } from './content-files.js';
import { Refusal } from './refusal.js';

// Verify immutable originals outside the save lock. The version check binds approval to this exact list.
async function originals(bucket, data, post) {
  const ids = post.media ?? [];
  if (!Array.isArray(ids) || ids.length > 10) throw new Refusal(400, 'Choose up to ten files.');
  for (const id of new Set([...ids, ...(post.options?.coverId ? [post.options.coverId] : [])])) {
    await verify(bucket, await data.getFile(id));
  }
}

export async function contentApi(request, url, data, bucket, readBody, posting) {
  const { method } = request;
  const query = Object.fromEntries(url.searchParams);
  const [kind, id, action, ...rest] = url.pathname.slice('/api/content/'.length).split('/');
  const gone = () => { throw new Refusal(404, 'Open Content and choose a platform.'); };
  if (rest.length || (id !== undefined && !/^[a-f0-9-]{36}$/.test(id))) gone();
  if (kind === 'files') {
    if (method === 'POST' && !id) return upload(request, bucket, data, query.brand);
    if (method === 'GET' && id && !action) return download(request, bucket, data, id);
    if (method === 'POST' && action === 'restore') return restore(request, bucket, data, id);
    gone();
  }
  const json = async result => Response.json(await result);
  if (method === 'GET' && !action) {
    if (kind === 'service' && !id) return json(serviceSettings(data,posting));
    if (kind === 'setup' && !id) return json({ ...await data.contentSetup(posting.available), storage: Boolean(bucket),
      service:{label:posting.guide.label,mediaNotice:posting.guide.mediaNotice} });
    if (kind === 'posts') return json(id ? data.getContent(id) : data.listContent(query));
    if (kind === 'busy' && !id) return json(data.busyTimes());
    if (kind === 'batches' && id) return json(data.findBatch(id));
    gone();
  }
  const body = await readBody(request);
  if (method === 'POST') {
    if (kind === 'service' && !id) return json(serviceSettings(data,posting,body));
    if (kind === 'posts' && action === 'approve') return json(approve(data,posting,bucket,id,body));
    if (kind === 'posts' && action === 'check' && !Object.keys(body).length) return json(checkDelivery(data,posting,id));
  }
  if (!action && (id ? method === 'PATCH' : method === 'POST')) {
    if (kind === 'brands') return json(data.saveBrand(id, body));
    if (kind === 'profiles') return json(data.saveProfile(id, body));
    if (kind === 'posts' || (kind === 'intake' && !id)) {
      if (kind === 'intake' || body.intent === 'review') await originals(bucket, data, body);
      return json(id ? data.postAction(id, 'edit', body) : data.createPosts(body, kind === 'intake'));
    }
  }
  if (method === 'PATCH' && kind === 'profiles' && action === 'times') return json(data.saveTimes(id, body));
  if (method === 'POST' && kind === 'posts' && ['hand','release','posted','reject','move','recover'].includes(action)) {
    if (action === 'hand') await originals(bucket, data, await data.getContent(id));
    return json(data.postAction(id, action, body));
  }
  gone();
}
