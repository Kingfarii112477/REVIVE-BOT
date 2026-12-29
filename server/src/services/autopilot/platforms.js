/** Facebook Page and Instagram through the official Graph API: publish, find a post again, comments, numbers. */
import { config } from '../../config.js';
import { ExternalApiError } from '../../lib/errors.js';
import { graphCall } from '../social.js';

const wait = (ms) => new Promise((r) => setTimeout(r, config.isTest ? 1 : ms));
// Meta's codes for "try later": unknown and service errors, rate limits, media not ready yet.
const LATER = new Set([-1, -2, 1, 2, 4, 17, 32, 341, 613, 9007]);
/** Worth another try? A lost connection, a server error or a limit is; a missing permission or a wrong picture is not. */
export function isTemporary(err) {
  if (!(err instanceof ExternalApiError)) return !err.status;
  return Boolean(err.details?.transient) || LATER.has(err.details?.code) || err.status >= 500 || Boolean(err.details?.retry);
}

const same = (a, b) => String(a || '').replace(/\s+/g, ' ').trim() === String(b || '').replace(/\s+/g, ' ').trim();
/** Is this text already on the account? Asked before every further try, so a lost answer never becomes a second post. */
export async function findPost(account, token, caption) {
  const fb = account.platform === 'facebook';
  const { data = [] } = await graphCall('GET', `${account.external_id}/${fb ? 'posts' : 'media'}`, { fields: fb ? 'id,message,permalink_url' : 'id,caption,permalink', limit: 15 }, token);
  const hit = data.find((p) => same(fb ? p.message : p.caption, caption));
  return hit ? { id: hit.id, permalink: hit.permalink_url || hit.permalink || null } : null;
}
const permalink = (id, field, token) => graphCall('GET', id, { fields: field }, token).then((r) => r[field] || null).catch(() => null);

export async function toFacebook(account, token, { caption, pictures, video }) {
  const page = account.external_id;
  let id;
  if (video) id = (await graphCall('POST', `${page}/videos`, { file_url: video, description: caption }, token, { timeoutMs: 180000 })).id;
  else if (pictures.length === 1) {
    const r = await graphCall('POST', `${page}/photos`, { url: pictures[0], message: caption }, token, { timeoutMs: 60000 });
    id = r.post_id || r.id;
  } else {
    const photos = [];
    for (const url of pictures) photos.push((await graphCall('POST', `${page}/photos`, { url, published: 'false' }, token, { timeoutMs: 60000 })).id);
    const attached = Object.fromEntries(photos.map((x, i) => [`attached_media[${i}]`, JSON.stringify({ media_fbid: x })]));
    id = (await graphCall('POST', `${page}/feed`, { message: caption, ...attached }, token, { timeoutMs: 60000 })).id;
  }
  return { id, permalink: await permalink(id, 'permalink_url', token) };
}

/** Meta loads the files itself; a picture takes seconds, a video minutes. */
async function ready(id, token, video) {
  for (let i = 0; i < 24; i++) {
    const { status_code: status, status: why } = await graphCall('GET', id, { fields: 'status_code,status' }, token);
    if (status === 'FINISHED' || status === 'PUBLISHED') return status;
    if (status === 'ERROR' || status === 'EXPIRED') throw new ExternalApiError('Instagram', 0, `It could not prepare the ${video ? 'video' : 'photos'} (${why || status})`, { retry: true, drop: true });
    await wait(video ? 15000 : 4000);
  }
  throw new ExternalApiError('Instagram', 0, `The ${video ? 'video' : 'photos'} are still being prepared`, { retry: true });
}

/** containerId: a post prepared by an earlier try. keep(id) stores a new one before it is published. */
export async function toInstagram(account, token, { caption, pictures, video }, { containerId, keep }) {
  const ig = account.external_id;
  const make = async (params) => (await graphCall('POST', `${ig}/media`, params, token, { timeoutMs: 60000 })).id;
  let container = containerId;
  if (!container) {
    if (video) container = await make({ media_type: 'REELS', video_url: video, caption, share_to_feed: 'true' });
    else if (pictures.length === 1) container = await make({ image_url: pictures[0], caption });
    else {
      const children = [];
      for (const url of pictures) children.push(await make({ image_url: url, is_carousel_item: 'true' }));
      for (const child of children) await ready(child, token, false);
      container = await make({ media_type: 'CAROUSEL', children: children.join(','), caption });
    }
    await keep(container);
  }
  if (await ready(container, token, Boolean(video)) === 'PUBLISHED') return { id: null, permalink: null };
  const { id } = await graphCall('POST', `${ig}/media_publish`, { creation_id: container }, token, { timeoutMs: 60000 });
  return { id, permalink: await permalink(id, 'permalink', token) };
}

/** Comments on the newest posts of an account, without its own. */
export async function newestComments(account, token) {
  const fb = account.platform === 'facebook';
  const { data = [] } = await graphCall('GET', `${account.external_id}/${fb ? 'posts' : 'media'}`, {
    fields: fb ? 'id,message,permalink_url,comments.order(reverse_chronological).filter(toplevel).limit(50){id,message,created_time,from}'
      : 'id,caption,permalink,comments.limit(50){id,text,timestamp,username,from}',
    limit: 20,
  }, token);
  return data.flatMap((post) => (post.comments?.data || []).map((c) => ({
    id: c.id, text: (fb ? c.message : c.text) || '', at: c.created_time || c.timestamp,
    author_id: c.from?.id || null, author: c.username || c.from?.username || c.from?.name || null,
    post_id: post.id, caption: post.message || post.caption || '', permalink: post.permalink_url || post.permalink || null,
  }))).filter((c) => c.author_id !== account.external_id && !(account.username && c.author === account.username));
}

export const answer = (account, token, commentId, message) => graphCall('POST', `${commentId}/${account.platform === 'facebook' ? 'comments' : 'replies'}`, { message }, token);

const count = (v) => (Number.isFinite(v) ? v : null);
/** The numbers of a post; null where Meta gives none. The Page API has no reach here, so it stays unknown for Facebook. */
export async function numbers(platform, id, token) {
  if (platform === 'facebook') {
    const r = await graphCall('GET', id, { fields: 'reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),shares' }, token);
    // "shares" is only there once somebody shared the post.
    return { reach: null, likes: count(r.reactions?.summary?.total_count), comments: count(r.comments?.summary?.total_count), shares: count(r.shares?.count ?? (r.reactions ? 0 : null)), saves: null };
  }
  const r = await graphCall('GET', id, { fields: 'like_count,comments_count' }, token);
  const more = await graphCall('GET', `${id}/insights`, { metric: 'reach,saved,shares' }, token).then((x) => x.data || []).catch(() => []);
  const metric = (name) => count(more.find((m) => m.name === name)?.values?.[0]?.value);
  return { reach: metric('reach'), likes: count(r.like_count), comments: count(r.comments_count), shares: metric('shares'), saves: metric('saved') };
}
export const followers = async (account, token) => count((await graphCall('GET', account.external_id, { fields: 'followers_count' }, token)).followers_count);
