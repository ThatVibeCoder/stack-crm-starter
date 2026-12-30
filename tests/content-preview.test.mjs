import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { open, PHONE, skip, startApp, stopApp } from './browser.mjs'

before(() => startApp())
after(stopApp)

async function mount(page) {
  await page.evaluate(async () => {
    const { preview, inspectMedia } = await import('/content-preview.js')
    const main = document.getElementById('main')
    const css = document.createElement('link')
    css.rel = 'stylesheet'
    css.href = '/content-preview.css'
    document.head.append(css)
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 360
    const context = canvas.getContext('2d')
    context.fillStyle = '#547a77'
    context.fillRect(0, 0, 640, 360)
    const image = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg'))
    const url = URL.createObjectURL(image)
    const files = ['first', 'second', 'last'].map(id => ({ id, mime: 'image/jpeg', bytes: image.size, url }))
    const profile = { display_name: 'Demo Studio', handle: 'demo' }
    sessionStorage.removeItem('preview-ready')
    main.replaceChildren(...['tiktok', 'instagram', 'x', 'threads', 'youtube', 'linkedin'].map(platform => {
      const post = {
        caption: 'A made-up studio update\nhttps://example.test/news',
        media: platform === 'youtube' ? [] : platform === 'threads' ? ['first'] : ['first', 'second', 'last'],
        options: platform === 'youtube' ? { title: 'Studio tour' } : {},
      }
      return preview(platform, profile, post, files, ok => {
        if (ok && platform === 'instagram') sessionStorage.setItem('preview-ready', 'yes')
      })
    }))
    const broken = new Blob(['missing image'], { type: 'image/jpeg' })
    const badUrl = URL.createObjectURL(broken)
    files[2] = { ...files[2], url: badUrl }
    try {
      await inspectMedia('instagram', { media: ['first', 'second', 'last'] }, files)
    } catch (error) {
      sessionStorage.setItem('preview-error', error.message)
    } finally {
      URL.revokeObjectURL(badUrl)
    }
  })
}

test('previews fit a phone, keep slide order, and detect a corrupt last photo', { skip }, async () => {
  const page = await open('owner', 'leads', PHONE)
  try {
    await mount(page)
    for (const name of ['TikTok', 'Instagram', 'X', 'Threads', 'YouTube', 'LinkedIn']) {
      await page.getByRole('article', { name: `${name} post preview` }).waitFor()
    }
    const instagram = page.getByRole('article', { name: 'Instagram post preview' })
    const first = instagram.getByRole('button', { name: 'Open photo 1 of 3 at full size' })
    await first.focus()
    await first.press('ArrowRight')
    const second = instagram.getByRole('button', { name: 'Open photo 2 of 3 at full size' })
    assert.equal(await second.evaluate(node => document.activeElement === node), true)
    await second.press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Photo 2 of 3' })
    await dialog.waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await second.evaluate(node => document.activeElement === node), true)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.waitForFunction(() => sessionStorage.getItem('preview-ready') === 'yes')
    assert.match(await page.evaluate(() => sessionStorage.getItem('preview-error')), /Photo 3 could not be opened/)
    assert.equal(await page.getByRole('article', { name: 'X post preview' }).locator('.preview-url').count(), 1)
  } finally {
    await page.context().close()
  }
})

test('device changes keep the platform metrics, colored text and keyboard expansion', { skip }, async () => {
  const page = await open('owner')
  try {
    const sizes = await page.evaluate(async () => {
      const { preview } = await import('/content-preview.js')
      const profile = { display_name: 'Studio'.repeat(30), handle: '@paper' }
      const platforms = ['tiktok', 'instagram', 'x', 'threads', 'linkedin', 'youtube']
      const boxes = platforms.map(platform => preview(platform, profile, {}, []))
      document.getElementById('main').replaceChildren(...boxes)
      return boxes.map(box => {
        const phone = box.offsetWidth
        box.setDevice('desktop')
        const caption = box.querySelector('.preview-caption')
        const style = getComputedStyle(caption)
        box.updateCaption('See #ink @paper https://example.test/sketch.\n' + 'A drawing. '.repeat(80))
        return [phone, box.offsetWidth, style.fontSize, style.lineHeight, box.querySelectorAll('.preview-tag').length,
          box.querySelector('.preview-url').textContent]
      })
    })
    assert.deepEqual(sizes, [
      [486, 486, '14px', '18px'], [343, 470, '14px', '18px'], [350, 508, '15px', '20px'],
      [384, 576, '14px', '21px'], [424, 504, '14px', '21px'], [416, 474, '14px', '20px'],
    ].map(row => [...row, 2, 'https://example.test/sketch']))
    assert.equal(await page.locator('.content-preview :is(a,[style])').count(), 0)
    for (const [platform, label, height] of [['tiktok', '...more', 18], ['linkedin', '…more', 63],
      ['instagram', '… more'], ['x', 'Show more'], ['threads', 'More']]) {
      const card = page.locator('.preview-' + platform)
      const button = card.getByRole('button', { name: label, exact: true })
      if (height) assert.equal(await card.locator('.preview-caption').evaluate(node => node.offsetHeight), height)
      await button.press('Enter')
      assert.ok(await card.locator('.preview-caption-text').evaluate(node => node.textContent.length > 800))
      await card.getByRole('button', { name: 'Less' }).press('Enter')
      assert.equal(await button.getAttribute('aria-expanded'), 'false')
      await card.evaluate(node => node.updateCaption('Short.'))
      assert.equal(await button.count(), 0)
    }
    const instagram = page.locator('.preview-instagram')
    await instagram.evaluate(node => node.updateCaption('🌱'.repeat(125)))
    assert.equal(await instagram.locator('.preview-more').isVisible(), false)
    await instagram.evaluate(node => node.updateCaption('🌱'.repeat(126)))
    assert.equal(await instagram.locator('.preview-caption-text').textContent(), '🌱'.repeat(119))
    await page.locator('.preview-youtube summary').press('Enter')
    assert.ok(await page.locator('.preview-youtube .preview-url').isVisible())
    assert.deepEqual(page.errors, [])
  } finally {
    await page.context().close()
  }
})

async function videoPreview(page, platform, sample, options = {}) {
  const bytes = readFileSync(new URL('../scripts/content-examples/' + sample, import.meta.url)).toString('base64')
  await page.evaluate(async ({ platform, bytes, options }) => {
    const { preview } = await import('/content-preview.js')
    const clip = new Blob([Uint8Array.from(atob(bytes), char => char.charCodeAt(0))], { type: 'video/mp4' })
    const file = { id: 'clip', mime: clip.type, url: URL.createObjectURL(clip) }
    const post = { media: ['clip'], caption: 'A short film.', options }
    const box = preview(platform, { handle: 'paper' }, post, [file], ready => { box.dataset.ready = String(ready) })
    document.getElementById('main').replaceChildren(box)
  }, { platform, bytes, options })
  return page.locator('.content-preview')
}

test('TikTok keeps playback and the overlay in one frame and requires a full viewing', { skip }, async () => {
  const page = await open('owner', 'leads', PHONE)
  try {
    const box = await videoPreview(page, 'tiktok', 'arches.mp4', { frameMs: 1200 })
    await page.waitForFunction(() => document.querySelector('video').currentTime === 1.2)
    await box.getByRole('button', { name: 'Play video' }).press('Enter')
    await page.waitForFunction(() => document.querySelector('video').currentTime > 0.1)
    assert.equal(await box.getAttribute('data-ready'), 'false')
    assert.ok(await box.evaluate(box => {
      const video = box.querySelector('video')
      const frame = video.getBoundingClientRect()
      box.updateCaption('Long caption. '.repeat(80))
      box.setDevice('desktop')
      return video.controls && !video.paused && Math.abs(frame.width / frame.height - 9 / 16) < 0.001
        && ['.preview-caption', '.preview-actions', '.preview-follow'].every(selector => {
          const rect = box.querySelector(selector).getBoundingClientRect()
          return rect.width && rect.height && rect.left >= frame.left && rect.right <= frame.right
            && rect.top >= frame.top && rect.bottom <= frame.bottom
        })
    }))
    await box.locator('video').evaluate(video => { video.currentTime = video.duration - 0.2 })
    await page.waitForFunction(() => document.querySelector('video').ended)
    assert.equal(await box.getAttribute('data-ready'), 'false')
    await box.locator('video').evaluate(video => video.play())
    await page.waitForFunction(() => document.querySelector('video').ended)
    assert.equal(await box.getAttribute('data-ready'), 'true')
    assert.ok(await box.evaluate(box => {
      box.dispose()
      box.dispose()
      const video = box.querySelector('video')
      return video.paused && !video.hasAttribute('src')
    }))
    assert.deepEqual(page.errors, [])
  } finally {
    await page.context().close()
  }
})

test('wide clips stay wide on YouTube and are rejected as Instagram Reels', { skip }, async () => {
  const page = await open('owner')
  try {
    const youtube = await videoPreview(page, 'youtube', 'tiles.mp4', { title: 'Tile study' })
    await youtube.locator('.preview-play:enabled').waitFor()
    const { width, height } = await youtube.locator('video').boundingBox()
    assert.ok(Math.abs(width / height - 16 / 9) < 0.01)
    assert.equal(await youtube.locator('summary').textContent(), 'Tile study')
    const previous = await youtube.locator('video').elementHandle()
    const reel = await videoPreview(page, 'instagram', 'tiles.mp4')
    await reel.getByText(/vertical 9:16/).waitFor()
    assert.equal(await reel.getAttribute('data-ready'), 'false')
    assert.equal(await previous.getAttribute('src'), null)
    assert.deepEqual(page.errors, [])
  } finally {
    await page.context().close()
  }
})

test('an Instagram video supplies a visible 3:4 crop when no cover was picked', { skip }, async () => {
  const page = await open('owner')
  try {
    const reel = await videoPreview(page, 'instagram', 'arches.mp4')
    await reel.locator('.preview-play:enabled').waitFor()
    await page.waitForFunction(() => {
      const crop = document.querySelector('.preview-profile-crop canvas')
      const pixel = crop.getContext('2d').getImageData(crop.width / 2, crop.height / 2, 1, 1).data
      return crop.width / crop.height === 3 / 4 && pixel[1] > 0
    })
    assert.deepEqual(page.errors, [])
  } finally {
    await page.context().close()
  }
})

test('a stalled video times out and never marks the post ready', { skip }, async () => {
  const page = await open('owner')
  try {
    await page.clock.install()
    await page.route('**/api/content/files/stalled', () => {})
    const requested = page.waitForRequest('**/api/content/files/stalled')
    await page.evaluate(async () => {
      const { preview } = await import('/content-preview.js')
      const files = [{ id: 'stalled', mime: 'video/mp4' }]
      const box = preview('tiktok', null, { media: ['stalled'] }, files, ready => { box.dataset.ready = String(ready) })
      document.getElementById('main').replaceChildren(box)
    })
    await requested
    await page.clock.fastForward(20_001)
    const box = page.locator('.content-preview')
    await box.getByRole('status').filter({ hasText: 'could not be opened' }).waitFor()
    assert.equal(await box.getAttribute('data-ready'), 'false')
    assert.equal(await box.locator('video, .preview-play').count(), 0)
    assert.deepEqual(page.errors, [])
  } finally {
    await page.context().close()
  }
})
