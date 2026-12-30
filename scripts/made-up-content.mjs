// First local start only. State in start.mjs decides when unfinished examples may resume.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { addDays, instants, local, validatePost } from '../public/content-rules.js';

const brands = [
  {
    name: 'Kite & Grid Studio', zone: 'America/New_York', handle: 'kitegrid_demo',
    platforms: ['tiktok', 'instagram', 'x', 'threads', 'youtube', 'linkedin'],
  },
  { name: 'Pebble & Prism Lab', zone: 'America/Los_Angeles', handle: 'pebbleprism_demo', platforms: ['instagram'] },
];

const ideas = [
  ['Sun over steps', 'An orange sun slips behind folded ridges. The light lines are all cut from the same shape.'],
  ['Three doorways', 'Three arches, three colors. We moved each doorway a little lower to make a path through the picture.'],
  ['Paper bloom', 'Eight circles overlap to make one flower. Look for the small petals made wherever two colors meet.'],
  ['Small orbit', 'We built a sky from nine ovals. See how the little planet changes the balance as it moves.'],
  ['The long way up', 'One diamond takes nine small steps. The moon stays put while the path climbs toward it.'],
  ['A turn in the tiles', 'Turn a half circle a quarter turn and it becomes a whole new tile. Here are twelve ways to put them together.'],
  ['A ridge at dusk', 'We tried a brighter sky and let the low ridge keep its shadows. The pale lines trace the same hill.'],
  ['Open arches', 'A blue arch, a peach arch and a yellow arch share a line. It changes which one feels nearest.'],
  ['A petal loop', 'Soft green and orange circles turn around one small center. The pale ring holds its place.'],
  ['One bright moon', 'The pink moon is soft. The rows around it stay thin so every curve has room to show.'],
  ['Yellow switchback', 'We laid out the diamonds first and used the empty space to choose where the crescent should go.'],
  ['Tiles after dark', 'Each tile starts with a half circle and a dot. The peach pieces make a new pattern between the rows.'],
];

const videos = [['orbit', 3], ['petals', 8], ['tiles', 11], ['arches', 1]];

const notes = {
  tiktok: 'Which shape did you spot first?',
  instagram: 'Look closely at where the colors meet.',
  x: 'A small study in shape and color.',
  threads: 'What changes if you take one shape away?',
  youtube: 'A silent four-second loop from our paper shapes series.',
  linkedin: 'We start these studies with a small set of shapes. That gives us room to test how color, spacing and scale change what people see first.',
};

const editorial = [
  [0, 'review', null, 'Studio study'], [1, 'review', null, 'Color test'],
  [2, 'review', null, 'Shape of the week'], [3, 'review', null, 'From the worktable'],
  [4, 'review', null, 'A closer look'], [5, 'review', null, 'In the sketchbook'],
  [6, 'review', null, 'New pattern'], [7, 'review', null, 'Paper forms'],
  [8, 'draft', null, 'Early sketch'], [9, 'draft', null, 'Work in progress'],
  [10, 'rejected', null, 'First pass'], [11, 'rejected', null, 'Alternate layout'],
];

const calendar = [
  [-15, 'posted'], [-13, 'posted'], [-11, 'posted'], [-9, 'scheduled'],
  [-7, 'posted'], [-5, 'scheduled'], [-4, 'posted'], [-3, 'posted'], [-2, 'scheduled'], [-1, 'posted'],
  [1, 'scheduled'], [2, 'scheduled'], [3, 'scheduled'], [5, 'scheduled'], [7, 'scheduled'],
  [8, 'scheduled'], [10, 'scheduled'], [12, 'scheduled'], [14, 'scheduled'], [16, 'scheduled'],
];

function batchId(profileIndex, index) {
  return '3c0a007e-3fe4-4832-8e01-' + String((profileIndex + 1) * 100 + index).padStart(12, '0');
}

function postFor({ index, variation, state, offset, label, profile, profileIndex, day, zone, files }) {
  const which = (variation + profileIndex * 3) % ideas.length;
  const [title, description] = ideas[which];
  const { platform, id: profile_id } = profile;
  const pic = i => files.get('shape-' + (i % ideas.length + 1) + '.jpg').id;
  const clip = name => files.get(name + '.mp4').id;
  let media = [pic(which)];
  let options = {};
  const story = ([heading, text]) => heading + ' · ' + label + '\n\n' + text + '\n\n' + notes[platform];
  let caption = story([title, description]);
  if (platform === 'tiktok') {
    const video = variation % 3 === 0;
    const [name, topic] = videos[variation % 2 ? 3 : 1];
    media = video ? [clip(name)] : [pic(which), pic(which + 1)];
    if (video) caption = story(ideas[topic]);
    options = {
      audience: 'only me', allowComments: true, allowDuet: false, allowStitch: false,
      paidPartnership: false, ownBrand: false, synthetic: false,
      ...(video ? { frameMs: 750 } : { coverIndex: 0 }),
    };
  }
  if (platform === 'instagram' && variation % 3 !== 1) {
    if (variation % 3 === 0) media = [pic(which), pic(which + 3), pic(which + 6)];
    else {
      const [name, topic] = videos[variation % 2 ? 3 : 1];
      media = [clip(name)];
      caption = story(ideas[topic]);
      options = { coverId: files.get(name + '.jpg').id };
    }
  }
  if (platform === 'youtube') {
    const videoIndex = variation % videos.length;
    const [name, topic] = videos[videoIndex];
    const [clipTitle, clipDescription] = ideas[topic];
    media = [clip(name)];
    caption = clipDescription + '\n\n' + notes.youtube;
    options = { title: clipTitle + ' · ' + label, visibility: 'private', notify: false, forKids: false,
      synthetic: false, coverId: files.get(name + (videoIndex % 2 ? '-wide.jpg' : '.jpg')).id };
  }
  if ((platform === 'x' || platform === 'threads') && variation % 3 === 1) media = [];
  if (platform === 'linkedin' && variation % 3 === 2) media = [pic(which), pic(which + 1), pic(which + 2)];
  const date = offset === null ? null : addDays(day, offset);
  const weekday = date && (new Date(date).getUTCDay() || 7);
  const preferred = profile.weekly.find(([entry]) => entry === weekday)?.[1] ?? '11:30';
  const proposed_at = date ? instants(date, preferred, zone)[0] : null;
  const posted_at = state === 'posted' ? instants(date, '15:00', zone)[0] : null;
  return {
    batch: batchId(profileIndex, index), profile_id, state, proposed_at, posted_at,
    reason: state === 'rejected' ? 'Please start with the shape people should look at first.' : null,
    ...validatePost(platform, { caption, media, options }, [...files.values()], state !== 'draft'),
  };
}

async function artwork(brand, existing, url, platforms) {
  const names = Array.from({ length: ideas.length }, (_, index) => 'shape-' + (index + 1) + '.jpg');
  for (const [name] of platforms.includes('youtube') ? videos : [videos[1], videos[3]]) {
    names.push(name + '.jpg', name + '.mp4');
    if (platforms.includes('youtube') && (name === 'petals' || name === 'arches')) names.push(name + '-wide.jpg');
  }
  const files = new Map();
  for (const name of names) {
    const body = await readFile(new URL('content-examples/' + name, import.meta.url));
    const checksum = createHash('md5').update(body).digest('hex');
    const mime = name.endsWith('.jpg') ? 'image/jpeg' : 'video/mp4';
    let file = existing.find(row => row.brand_id === brand.id && row.checksum === checksum
      && row.mime === mime && Number(row.bytes) === body.length);
    if (!file) {
      const upload = new URL('/api/content/files', url);
      upload.searchParams.set('brand', brand.id);
      const response = await fetch(upload, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000), body,
        headers: { cookie: 'made_up_login=owner', 'x-client-board': '1', 'content-type': mime },
      });
      const result = await response.json();
      if (!response.ok || result.file?.checksum !== checksum) {
        throw new Error('Could not finish saving the local example artwork (' + name + ').');
      }
      file = result.file;
    }
    files.set(name, file);
  }
  return files;
}

export async function seedContent(data, address, { day } = {}) {
  const url = new URL(address);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password) {
    throw new Error('Content examples can only be added on this computer.');
  }
  const existing = await data.contentSetup();
  const rows = [];
  let profileIndex = 0;
  for (const { name, zone, handle, platforms } of brands) {
    const today = day ?? local(new Date().toISOString(), zone).day;
    const brand = existing.brands.find(item => item.name === name) ?? await data.saveBrand(null, { name, zone });
    const files = await artwork(brand, existing.files, url, platforms);
    for (const platform of platforms) {
      const profile = existing.profiles.find(item => item.brand_id === brand.id && item.platform === platform && item.handle === handle)
        ?? await data.saveProfile(null, { brand_id: brand.id, platform, handle, display_name: name });
      const weekly = profileIndex % 2 ? [[2, '09:30'], [4, '14:00'], [6, '11:00']] : [[1, '10:00'], [3, '13:00'], [5, '09:00']];
      if (JSON.stringify(profile.weekly) !== JSON.stringify(weekly)) {
        await data.saveTimes(profile.id, { version: profile.version, weekly });
      }
      const examples = [...editorial, ...calendar.map(([offset, state], index) => [
        index, state, offset, index < 10 ? 'Paper series ' + (index + 1) : 'Shape diary ' + (index - 9),
      ])];
      rows.push(...examples.map(([variation, state, offset, label], index) => postFor({
        index, variation, state, offset, label, profile: { ...profile, weekly }, files, zone, day: today, profileIndex,
      })));
      profileIndex++;
    }
  }
  await data.seedPosts(rows);
}
