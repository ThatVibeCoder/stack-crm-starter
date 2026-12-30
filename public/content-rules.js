const tikTokFlags = Object.freeze(['allowComments', 'allowDuet', 'allowStitch', 'paidPartnership', 'ownBrand', 'synthetic'])
const youTubeFlags = Object.freeze(['notify', 'forKids', 'synthetic'])
// What people see for each setting, in Create and on the post's own page.
export const OPTION_NAMES = Object.freeze({
  allowComments: 'Allow comments', allowDuet: 'Allow Duet', allowStitch: 'Allow Stitch',
  paidPartnership: 'Paid partnership', ownBrand: 'Promotes your own brand', synthetic: 'AI-generated or altered media',
  notify: 'Notify subscribers', forKids: 'Made for kids', audience: 'Who can see this?', visibility: 'Visibility',
  title: 'Title', coverId: 'Cover', coverIndex: 'Cover', frameMs: 'Cover',
})
const audiences = Object.freeze(['only me', 'public', 'friends', 'followers'])
const visibilities = Object.freeze(['private', 'unlisted', 'public'])

export const PLATFORMS = Object.freeze({
  tiktok: Object.freeze({
    name: 'TikTok', limit: 2200, photos: 4, png: false, needsMedia: true, cover: 'tiktok',
    choices: Object.freeze({ audience: audiences }), flags: tikTokFlags,
  }),
  instagram: Object.freeze({ name: 'Instagram', limit: 2200, photos: 10, png: true, needsMedia: true, cover: 'jpeg' }),
  x: Object.freeze({ name: 'X', limit: 280, photos: 4, png: true }),
  threads: Object.freeze({ name: 'Threads', limit: 500, photos: 1, png: true }),
  youtube: Object.freeze({
    name: 'YouTube', limit: 5000, photos: 0, png: false, needsMedia: true, cover: 'jpeg',
    choices: Object.freeze({ visibility: visibilities }), flags: youTubeFlags,
  }),
  linkedin: Object.freeze({ name: 'LinkedIn', limit: 3000, photos: 4, png: true }),
})

export const PHOTO_BYTES = 5_000_000
export const COVER_BYTES = 2_000_000
export const VIDEO_BYTES = 50_000_000

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const unsafeText = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]|\p{Cs}/u

function normalizedText(value, label) {
  if (typeof value !== 'string') throw new Error(`Enter text for ${label}.`)
  const result = value.replace(/\r\n?/g, '\n').normalize('NFC')
  if (unsafeText.test(result)) throw new Error(`Remove invalid characters from ${label}.`)
  return result
}

export function captionLength(caption) {
  return Array.from(caption.replace(/\r\n?/g, '\n').normalize('NFC')).length
}

export function xLength(caption) {
  const parts = caption.replace(/\r\n?/g, '\n').normalize('NFC')
    .split(/((?:https?:\/\/|www\.)[^\s<>]+[^\s<>.,!?;:)\]}])/iu)
  let length = 0
  for (let index = 0; index < parts.length; index += 1) {
    if (index % 2) {
      length += 23
      continue
    }
    for (const character of parts[index]) {
      const code = character.codePointAt(0)
      const narrow = code <= 0x10ff || (code >= 0x2000 && code <= 0x200d)
        || (code >= 0x2010 && code <= 0x201f) || (code >= 0x2032 && code <= 0x2037)
      length += narrow ? 1 : 2
    }
  }
  return length
}

function fileFor(id, files) {
  const file = typeof id === 'string' && uuidPattern.test(id) && files.find(row => row.id === id)
  if (!file) throw new Error('A selected file is missing. Choose it again.')
  return file
}

function checkBytes(file, limit) {
  const bytes = typeof file.bytes === 'string' && /^\d+$/.test(file.bytes) ? Number(file.bytes) : file.bytes
  if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > limit) {
    throw new Error(`Choose a file no bigger than ${limit / 1_000_000} MB.`)
  }
}

export function validatePost(platform, { caption = '', media = [], options = {} }, files, review) {
  if (!Object.hasOwn(PLATFORMS, platform)) throw new Error('Choose a social network.')
  const rules = PLATFORMS[platform]
  caption = normalizedText(caption, 'the caption')
  if (captionLength(caption) > rules.limit || (platform === 'x' && xLength(caption) > rules.limit)) {
    throw new Error(`Shorten the caption to ${rules.limit.toLocaleString('en-US')} characters.`)
  }

  if (!Array.isArray(media) || media.length > Math.max(rules.photos, 1) || new Set(media).size !== media.length) {
    throw new Error('Choose a supported number of distinct files.')
  }
  const attachments = media.map(id => fileFor(id, files))
  const video = attachments.some(file => file.mime === 'video/mp4')
  if (video && attachments.length !== 1) throw new Error('Choose one video or photos.')
  if (!video && attachments.length > rules.photos) throw new Error('Choose one MP4 video.')
  for (const file of attachments) {
    if (!video && file.mime !== 'image/jpeg' && !(rules.png && file.mime === 'image/png')) {
      throw new Error('Choose a supported photo format.')
    }
    checkBytes(file, video ? VIDEO_BYTES : PHOTO_BYTES)
  }
  if (review && rules.needsMedia && !attachments.length) throw new Error('Add media before sending this post to Review.')
  if (review && !caption.trim() && !attachments.length) throw new Error('Add a caption or media before Review.')

  if (!options || Object.getPrototypeOf(options) !== Object.prototype) throw new Error('Choose supported post settings.')
  const choices = rules.choices ?? {}
  const flags = rules.flags ?? []
  const allowed = [...Object.keys(choices), ...flags]
  if (rules.cover === 'tiktok') allowed.push('coverIndex', 'frameMs')
  if (rules.cover === 'jpeg') allowed.push('coverId')
  if (platform === 'youtube') allowed.push('title')
  if (Object.keys(options).some(key => !allowed.includes(key))) throw new Error('This network does not support one of the post settings.')

  const clean = { ...options }
  for (const [key, values] of Object.entries(choices)) {
    if ((review || Object.hasOwn(options, key)) && !values.includes(options[key])) {
      throw new Error(`Choose ${key === 'audience' ? 'who can see this post' : 'a visibility setting'}.`)
    }
  }
  for (const key of flags) {
    if ((review || Object.hasOwn(options, key)) && typeof options[key] !== 'boolean') {
      throw new Error('Choose Yes or No for each of the post settings.')
    }
  }
  if (platform === 'youtube' && (review || Object.hasOwn(options, 'title'))) {
    const title = Object.hasOwn(options, 'title') ? options.title : ''
    clean.title = normalizedText(title, 'the title').trim()
    if ((review && !clean.title) || captionLength(clean.title) > 100 || /[<>]/.test(clean.title)) {
      throw new Error('Use a YouTube title of 1 to 100 characters with no angle brackets.')
    }
  }
  if (Object.hasOwn(options, 'coverId')) {
    const cover = fileFor(options.coverId, files)
    if (!video || media.includes(cover.id) || cover.mime !== 'image/jpeg') {
      throw new Error('Choose a separate JPEG cover for the video.')
    }
    checkBytes(cover, COVER_BYTES)
  }
  if (Object.hasOwn(options, 'coverIndex')) {
    if (video || !Number.isInteger(options.coverIndex) || options.coverIndex < 0 || options.coverIndex >= media.length) {
      throw new Error('Choose one of the attached photos as the cover.')
    }
  }
  if (Object.hasOwn(options, 'frameMs')) {
    if (!video || !Number.isInteger(options.frameMs) || options.frameMs < 0 || options.frameMs >= 60_000) {
      throw new Error('Choose a cover frame within the video.')
    }
  }
  return { caption, media: [...media], options: clean }
}

// Keep the planning zone even when a teammate's computer is in a different one.
export function clockLabel(time) {
  const hour = Number(time.slice(0, 2))
  return (hour % 12 || 12) + time.slice(2) + (hour < 12 ? ' AM' : ' PM')
}

export function zoneLabel(zone) {
  if (zone === 'UTC') return zone
  const format = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longGeneric' })
  return format.formatToParts().find(part => part.type === 'timeZoneName').value
}

export function dateLabel(utc, zone, year = false) {
  const { day, time } = local(utc, zone)
  const date = new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', {
    timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', ...(year && {year: 'numeric'}),
  })
  return date + ' at ' + clockLabel(time)
}

const minute = 60_000
const oneDay = 24 * 60 * minute
const clockPattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const formatters = new Map()

function formatterFor(zone) {
  if (typeof zone !== 'string' || !/^[a-z][\w+-]*(?:\/[\w+-]+)*$/i.test(zone)) {
    throw new Error('Choose an IANA time zone, such as America/New_York or UTC.')
  }
  if (!formatters.has(zone)) {
    try {
      const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: zone, calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
      })
      if (formatters.size >= 64) formatters.delete(formatters.keys().next().value)
      formatters.set(zone, formatter)
    } catch {
      throw new Error('Choose an IANA time zone, such as America/New_York or UTC.')
    }
  }
  return formatters.get(zone)
}

export function validateZone(zone) {
  const name = typeof zone === 'string' ? zone.trim() : zone
  formatterFor(name)
  return name
}

function wallClock(day, time) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)
    || typeof time !== 'string' || !clockPattern.test(time) || day.startsWith('0000-')) {
    throw new Error('Choose a valid day and time.')
  }
  const iso = `${day}T${time}:00.000Z`
  const value = new Date(iso)
  if (!Number.isFinite(+value) || value.toISOString() !== iso) throw new Error('Choose a valid day and time.')
  return +value
}

function zonedParts(value, formatter) {
  const parts = Object.fromEntries(formatter.formatToParts(value).map(part => [part.type, part.value]))
  return {
    day: `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  }
}

function offsetAt(value, formatter) {
  const parts = zonedParts(value, formatter)
  return (wallClock(parts.day, parts.time) - Math.floor(value / minute) * minute) / minute
}

export function local(iso, zone) {
  const value = Date.parse(iso)
  if (!Number.isFinite(value)) throw new Error('Choose a valid time.')
  const formatter = formatterFor(zone)
  const { day, time } = zonedParts(value, formatter)
  const offset = offsetAt(value, formatter)
  const hours = String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0')
  const minutes = String(Math.abs(offset) % 60).padStart(2, '0')
  return { day, time, offset: `UTC${offset < 0 ? '-' : '+'}${hours}:${minutes}` }
}

export function instants(day, time, zone) {
  const guess = wallClock(day, time)
  const formatter = formatterFor(zone)
  const offsets = new Set([guess - oneDay, guess, guess + oneDay].map(value => offsetAt(value, formatter)))
  const results = []
  for (const offset of offsets) {
    const candidate = guess - offset * minute
    const actual = zonedParts(candidate, formatter)
    if (actual.day === day && actual.time === time) results.push(candidate)
  }
  return results.sort((a, b) => a - b).map(value => new Date(value).toISOString())
}

export function addDays(day, count) {
  if (!Number.isSafeInteger(count)) throw new Error('Choose a whole number of days.')
  return new Date(wallClock(day, '00:00') + count * oneDay).toISOString().slice(0, 10)
}

export function validateWeekly(weekly) {
  if (!Array.isArray(weekly) || weekly.length > 70) throw new Error('Choose up to ten posting times per day.')
  const byDay = Array.from({ length: 7 }, () => new Set())
  for (const entry of weekly) {
    if (!Array.isArray(entry) || entry.length !== 2) throw new Error('Choose a weekday and time.')
    const [day, time] = entry
    if (!Number.isInteger(day) || day < 1 || day > 7 || typeof time !== 'string' || !clockPattern.test(time)) {
      throw new Error('Choose a valid weekday and time.')
    }
    byDay[day - 1].add(time)
    if (byDay[day - 1].size > 10) throw new Error('Choose up to ten posting times per day.')
  }
  return byDay.flatMap((times, index) => [...times].sort().map(time => [index + 1, time]))
}

export function openings(weekly, zone, nowISO, busy, startDay, days = 90) {
  const rules = validateWeekly(weekly)
  const now = Date.parse(nowISO)
  if (!Number.isFinite(now)) throw new Error('The current time is unavailable.')
  if (!Number.isSafeInteger(days) || days < 0) throw new Error('Choose a valid number of days.')
  const start = startDay ?? local(nowISO, zone).day
  const taken = new Set(busy.map(value => Date.parse(value)))
  const results = []
  for (let index = 0; index < days; index += 1) {
    const day = addDays(start, index)
    const weekday = new Date(`${day}T00:00:00.000Z`).getUTCDay() || 7
    for (const [ruleDay, time] of rules) {
      if (ruleDay !== weekday) continue
      const [first] = instants(day, time, zone)
      const instant = Date.parse(first)
      if (instant > now && !taken.has(instant)) results.push(first)
    }
  }
  return results.sort()
}

// A chosen opening can be well beyond the next 90 days. Check its own brand day.
export function isOpening(weekly, zone, now, busy, utc) {
  return openings(weekly, zone, now, busy, local(utc, zone).day, 1).includes(utc)
}
