import assert from 'node:assert/strict'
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
