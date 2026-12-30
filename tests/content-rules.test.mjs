import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  addDays, clockLabel, dateLabel, captionLength, instants, local, openings, PLATFORMS, validatePost, validateWeekly, validateZone, xLength,
} from '../public/content-rules.js'

const jpeg = { id: '00000000-0000-4000-8000-000000000001', mime: 'image/jpeg', bytes: 1 }
const png = { id: '00000000-0000-4000-8000-000000000002', mime: 'image/png', bytes: 1 }
const mp4 = { id: '00000000-0000-4000-8000-000000000003', mime: 'video/mp4', bytes: '50000000' }
const files = [jpeg, png, mp4]

test('readable posting times use the brand’s date, including noon and midnight', () => {
  assert.equal(clockLabel('00:30'), '12:30 AM')
  assert.equal(clockLabel('12:00'), '12:00 PM')
  assert.equal(dateLabel('2027-01-01T14:00:00Z', 'America/New_York'), 'Fri, Jan 1 at 9:00 AM')
  assert.equal(dateLabel('2027-01-01T02:00:00Z', 'America/New_York', true), 'Thu, Dec 31, 2026 at 9:00 PM')
})

test('platform menu and starter limits are shared and ordered', () => {
  assert.deepEqual(Object.keys(PLATFORMS), ['tiktok', 'instagram', 'x', 'threads', 'youtube', 'linkedin'])
  assert.deepEqual(Object.values(PLATFORMS).map(rule => rule.limit), [2200, 2200, 280, 500, 5000, 3000])
})

test('captions preserve text and normalize newlines and Unicode before counting', () => {
  const caption = ' e\u0301\r\n😀\t'
  assert.equal(captionLength(caption), 5)
  assert.equal(validatePost('threads', { caption }, [], true).caption, ' é\n😀\t')
  assert.throws(() => validatePost('x', { caption: 'hello\0' }, [], true), /invalid characters/)
  assert.throws(() => validatePost('x', { caption: '\ud800' }, [], true), /invalid characters/)
  assert.throws(() => validatePost('x', { caption: 'a'.repeat(281) }, [], true), /280/)
  assert.throws(() => validatePost('x', { caption: '火'.repeat(141) }, [], true), /280/)
  assert.equal(xLength('Try https://example.test/file.'), 28)
  assert.equal(xLength('Short https://x.co 火'), 32)
})

test('Review requires content and checks platform file types, availability, byte sizes and mix', () => {
  assert.deepEqual(validatePost('youtube', {}, [], false), { caption: '', media: [], options: {} })
  assert.throws(() => validatePost('x', { caption: '\t\n ' }, [], true), /Add a caption/)
  assert.throws(() => validatePost('instagram', { caption: 'Photo soon' }, files, true), /Add media/)
  assert.throws(() => validatePost('tiktok', { media: [png.id] }, files, false), /photo format/)
  assert.throws(() => validatePost('threads', { media: [jpeg.id, png.id] }, files, false), /number/)
  assert.throws(() => validatePost('instagram', { media: [jpeg.id, mp4.id] }, files, false), /one video or photos/)
  assert.throws(() => validatePost('instagram', { media: [jpeg.id, jpeg.id] }, files, false), /distinct/)
  assert.throws(() => validatePost('instagram', { media: ['https://example.test/photo.jpg'] }, files, false), /missing/)
  assert.throws(() => validatePost('instagram', { media: [png.id] }, [jpeg], true), /missing/)
  assert.throws(() => validatePost('instagram', { media: [mp4.id] }, [{ ...mp4, bytes: 50_000_001 }], true), /50 MB/)
  assert.deepEqual(validatePost('instagram', { media: [png.id, jpeg.id] }, files, true).media, [png.id, jpeg.id])
})

test('options require explicit publishing settings and enforce applicable covers', () => {
  const options = {
    audience: 'only me', allowComments: false, allowDuet: false, allowStitch: false,
    paidPartnership: false, ownBrand: false, synthetic: false, coverIndex: 0,
  }
  assert.deepEqual(validatePost('tiktok', { media: [jpeg.id], options }, files, true).options, options)
  assert.throws(() => validatePost('tiktok', { media: [jpeg.id], options: { audience: 'public' } }, files, true), /Yes or No/)
  assert.throws(() => validatePost('tiktok', { media: [mp4.id], options }, files, true), /attached photos/)
  assert.throws(() => validatePost('tiktok', { media: [mp4.id], options: { frameMs: 60_000 } }, files, false), /cover frame/)
  assert.throws(() => validatePost('x', { options: { coverId: jpeg.id } }, files, false), /does not support/)
  assert.throws(() => validatePost('instagram', { media: [mp4.id], options: { coverId: png.id } }, files, true), /JPEG cover/)
  const youtube = { title: '  Studio tour ', visibility: 'private', notify: false, forKids: false, synthetic: false, coverId: jpeg.id }
  assert.equal(validatePost('youtube', { media: [mp4.id], options: youtube }, files, true).options.title, 'Studio tour')
  assert.throws(() => validatePost('youtube', { media: [mp4.id], options: { ...youtube, title: '<Tour>' } }, files, true), /angle brackets/)
  assert.throws(() => validatePost('youtube', { media: [mp4.id], options: youtube }, [{ ...jpeg, bytes: 2_000_001 }, mp4], true), /2 MB/)
})

test('manual times round-trip gaps, repeated hours and half-hour shifts', () => {
  const ny = 'America/New_York'
  assert.deepEqual(instants('2026-03-08', '02:30', ny), [])
  const repeated = instants('2026-11-01', '01:30', ny)
  assert.deepEqual(repeated, ['2026-11-01T05:30:00.000Z', '2026-11-01T06:30:00.000Z'])
  assert.deepEqual(repeated.map(iso => local(iso, ny)), [
    { day: '2026-11-01', time: '01:30', offset: 'UTC-04:00' },
    { day: '2026-11-01', time: '01:30', offset: 'UTC-05:00' },
  ])
  const island = 'Australia/Lord_Howe'
  assert.deepEqual(instants('2026-10-04', '02:15', island), [])
  assert.deepEqual(instants('2026-04-05', '01:45', island), ['2026-04-04T14:45:00.000Z', '2026-04-04T15:15:00.000Z'])
  assert.deepEqual(local('2026-12-01T18:15:05.000Z', 'Asia/Kathmandu'), { day: '2026-12-02', time: '00:00', offset: 'UTC+05:45' })
  assert.equal(validateZone(' UTC '), 'UTC')
  assert.throws(() => validateZone('+04:00'), /IANA/)
  assert.throws(() => validateZone('Mars/Olympus'), /IANA/)
  assert.throws(() => instants('2026-02-29', '10:00', ny), /valid day/)
  assert.throws(() => instants('2026-05-23', '24:00', ny), /valid day/)
})

test('weekly openings use local dates, skip missing times and select the first repeated time', () => {
  assert.equal(addDays('2028-02-28', 1), '2028-02-29')
  assert.equal(addDays('2028-03-01', -1), '2028-02-29')
  assert.deepEqual(validateWeekly([[7, '09:30'], [1, '10:30'], [1, '01:30'], [7, '09:30']]), [
    [1, '01:30'], [1, '10:30'], [7, '09:30'],
  ])
  assert.throws(() => validateWeekly([[0, '09:30']]), /weekday/)
  assert.throws(() => validateWeekly(Array.from({ length: 11 }, (_, index) => [1, `09:${String(index).padStart(2, '0')}`])), /ten posting times/)
  const ny = 'America/New_York'
  assert.deepEqual(openings([[7, '02:30']], ny, '2026-03-08T00:00Z', [], '2026-03-08', 8), ['2026-03-15T06:30:00.000Z'])
  assert.deepEqual(openings([[7, '01:30']], ny, '2026-11-01T00:00Z', [], '2026-11-01', 1), ['2026-11-01T05:30:00.000Z'])
  assert.deepEqual(openings([[7, '01:30']], ny, '2026-11-01T00:00Z', ['2026-11-01T05:30:00Z'], '2026-11-01', 1), [])
  assert.deepEqual(openings([[7, '01:30']], ny, '2026-11-01T05:30Z', [], '2026-11-01', 1), [])
})
