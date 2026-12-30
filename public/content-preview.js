import { el } from './ui.js'
import { PLATFORMS } from './content-rules.js'
import { icon } from './icons.js'

const letters = (name) => name.trim().split(/\s+/u).slice(0, 2).map((word) => Array.from(word)[0]).join('').toUpperCase()
const aspect = (width, height) => width / height

function source(file) {
  if (file.url?.startsWith('blob:')) return file.url
  return `/api/content/files/${encodeURIComponent(file.id)}`
}

function selectedFiles(post, files) {
  const find = (id, label) => {
    const file = files.find((row) => row.id === id)
    if (!file) throw new Error(`${label} is missing. Choose the file again.`)
    return file
  }
  const media = (post.media ?? []).map((id, index) => find(id, `Attachment ${index + 1}`))
  const cover = post.options?.coverId ? find(post.options.coverId, 'The cover') : null
  return { media, cover }
}

function watchMedia(node, event, message, signal) {
  return new Promise((resolve, reject) => {
    const done = (error) => {
      clearTimeout(timer)
      node.removeEventListener(event, success)
      node.removeEventListener('error', failure)
      signal?.removeEventListener('abort', stop)
      if (error) reject(error)
      else resolve()
    }
    const success = () => done()
    const failure = () => done(new Error(message))
    const stop = () => done(new DOMException('Preview closed.', 'AbortError'))
    const timer = setTimeout(failure, 20_000)
    node.addEventListener(event, success, { once: true })
    node.addEventListener('error', failure, { once: true })
    signal?.addEventListener('abort', stop, { once: true })
    if (signal?.aborted) stop()
  })
}

async function imageSize(file, label, signal) {
  const image = new Image()
  const message = `${label} could not be opened. Choose another image.`
  const ready = watchMedia(image, 'load', message, signal)
  image.src = source(file)
  try {
    await ready
    await image.decode().catch(() => { throw new Error(message) })
    signal?.throwIfAborted()
    return { width: image.naturalWidth, height: image.naturalHeight }
  } finally {
    image.removeAttribute('src')
  }
}

function checkVideo(video, platform, options) {
  const { videoWidth: width, videoHeight: height, duration } = video
  if (!width || !height || !Number.isFinite(duration)) {
    throw new Error('This video could not be read. Try an MP4 with H.264 video and AAC audio.')
  }
  if (duration < 3 || duration > 60) throw new Error('Choose a video between 3 and 60 seconds.')
  if (platform === 'instagram' && Math.abs(aspect(width, height) - 9 / 16) > 0.01) {
    throw new Error('Choose a vertical 9:16 video for an Instagram Reel.')
  }
  if (options.frameMs !== undefined && options.frameMs >= duration * 1000) {
    throw new Error('Choose a cover frame before the end of the video.')
  }
}

async function inspectImages(platform, media, cover, signal) {
  const images = await Promise.all(media.map((file, index) => {
    if (file.mime === 'video/mp4') return null
    return imageSize(file, `Photo ${index + 1}`, signal)
  }))
  const coverSize = cover && await imageSize(cover, 'The cover', signal)
  if (platform === 'youtube' && coverSize
      && (coverSize.width < 640 || Math.abs(aspect(coverSize.width, coverSize.height) - 16 / 9) > 0.01)) {
    throw new Error('Choose a 16:9 YouTube thumbnail that is at least 640 pixels wide.')
  }
  return images
}

export async function inspectMedia(platform, post, files, { signal } = {}) {
  const { media, cover } = selectedFiles(post, files)
  await inspectImages(platform, media, cover, signal)
  const clip = media.find((item) => item.mime === 'video/mp4')
  if (!clip) return
  const video = el('video', { preload: 'auto', muted: true, playsInline: true })
  const frame = watchMedia(video, 'loadeddata', 'This video could not be opened. Try an MP4 with H.264 video and AAC audio.', signal)
  video.src = source(clip)
  try {
    await frame
    checkVideo(video, platform, post.options ?? {})
  } finally {
    video.removeAttribute('src')
    video.load()
  }
}

function photo(file, label, props = {}) {
  return el('img', { alt: label, decoding: 'async', src: source(file), ...props })
}

function captionBlock(post, platform) {
  const text = el('p', { class: 'preview-caption-text' })
  const more = el('button', {
    type: 'button', class: 'plain preview-more', 'aria-expanded': 'false',
    onclick: () => {
      const expanded = more.getAttribute('aria-expanded') === 'true'
      more.setAttribute('aria-expanded', String(!expanded))
      more.textContent = expanded ? 'More' : 'Less'
      text.classList.toggle('preview-caption-clamped', expanded)
    },
  }, 'More')
  const update = (caption) => {
    text.replaceChildren()
    if (platform === 'x') {
      const parts = (caption ?? '').split(/((?:https?:\/\/|www\.)[^\s<]+)/iu)
      text.append(...parts.map((part, index) => index % 2 ? el('span', { class: 'preview-url' }, part) : part))
    } else {
      text.textContent = caption ?? ''
    }
    const long = (caption?.length ?? 0) > 160 || (caption?.split('\n').length ?? 0) > 3
    more.hidden = !long
    text.classList.toggle('preview-caption-clamped', long && more.getAttribute('aria-expanded') === 'false')
    text.hidden = !caption
  }
  update(post.caption)
  return { node: el('div', { class: 'preview-caption' }, text, more), update }
}

function identity(profile) {
  const name = profile?.display_name || profile?.handle || 'Your account'
  const rawHandle = profile?.handle
  const handle = rawHandle && (rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`)
  return el('div', { class: 'preview-identity' },
    el('span', { class: 'preview-avatar', 'aria-hidden': 'true' }, letters(name)),
    el('div', {}, el('strong', {}, name), handle && el('span', { class: 'preview-handle' }, handle)),
  )
}

const actionsFor = {
  tiktok: [['Like', 'like'], ['Comment', 'comment'], ['Save', 'save'], ['Share', 'share']],
  instagram: [['Like', 'like'], ['Comment', 'comment'], ['Share', 'share'], ['Save', 'save']],
  x: [['Reply', 'comment'], ['Repost', 'repost'], ['Like', 'like'], ['Share', 'share']],
  threads: [['Like', 'like'], ['Reply', 'comment'], ['Repost', 'repost'], ['Share', 'share']],
  linkedin: [['Like', 'like'], ['Comment', 'comment'], ['Repost', 'repost'], ['Send', 'share']],
}

function actions(platform) {
  return el('div', { class: 'preview-actions', 'aria-hidden': 'true' }, (actionsFor[platform] ?? []).map(([label, mark]) => (
    el('span', {}, el('span', { class: 'preview-action-mark' }, icon(mark)), platform === 'linkedin' && label)
  )))
}

export function preview(platform, profile, post, files, onReady = () => {}) {
  const title = PLATFORMS[platform].name
  const box = el('article', { class: `content-preview preview-${platform}`, 'aria-label': `${title} post preview` })
  const mediaWindow = el('div', { class: 'preview-media' })
  const stage = el('div', { class: 'preview-stage' }, mediaWindow)
  const status = el('p', { class: 'preview-status', role: 'status', hidden: true })
  const cropNotice = el('p', { class: 'preview-note', hidden: true })
  const copy = captionBlock(post, platform)
  const person = identity(profile)
  const life = new AbortController()
  const options = post.options ?? {}
  let readyImages = false
  let watched = false
  let failed = false
  let player
  let removal
  let visibilityPause
  let fullScreen
  let running
  let media = []
  let cover

  function issue(message) {
    failed = true
    status.textContent = message
    status.classList.add('preview-error')
    status.hidden = false
    onReady(false, message)
  }

  function checked() {
    if (readyImages && (!clip || watched) && !failed) {
      status.hidden = true
      onReady(true)
    }
  }

  function releaseVideo() {
    removal?.disconnect()
    document.removeEventListener('visibilitychange', visibilityPause)
    running?.abort()
    if (player) {
      player.pause()
      player.removeAttribute('src')
      player.load()
      player = null
    }
  }

  box.dispose = () => {
    life.abort()
    releaseVideo()
    if (fullScreen?.open) fullScreen.close()
  }
  box.updateCaption = copy.update
  const handleClose = (dialog, returnFocus) => {
    dialog.remove()
    if (returnFocus?.isConnected) returnFocus.focus()
  }
  function fullPhoto(index, control) {
    const label = `Photo ${index + 1} of ${media.length}`
    const dialog = el('dialog', { class: 'preview-full', 'aria-label': label, onclose: () => handleClose(dialog, control) },
      el('div', { class: 'dialog-top' }, el('strong', {}, label),
        el('button', { type: 'button', class: 'plain', onclick: () => dialog.close() }, 'Close')),
      photo(media[index], label),
    )
    fullScreen = dialog
    box.append(dialog)
    dialog.showModal()
  }

  let selectionError
  try {
    ({ media, cover } = selectedFiles(post, files))
  } catch (error) {
    selectionError = error
  }

  const clip = media.find((file) => file.mime === 'video/mp4')
  let slide = platform === 'tiktok' ? options.coverIndex ?? 0 : 0
  slide = Math.min(Math.max(slide, 0), Math.max(media.length - 1, 0))
  const carousel = media.length > 1 && !clip && !['x','linkedin'].includes(platform)
  if (carousel) stage.classList.add('preview-carousel')
  const slideLabel = el('span', { class: 'preview-slide-label', 'aria-live': 'polite' })
  const dots = carousel ? media.map((_, index) => el('button', {
    type: 'button', class: 'preview-dot', 'aria-label': `Show photo ${index + 1}`,
    onclick: () => showSlide(index),
  })) : []
  const previous = el('button', { type: 'button', class: 'plain', onclick: () => showSlide(slide - 1) }, 'Previous')
  const next = el('button', { type: 'button', class: 'plain', onclick: () => showSlide(slide + 1) }, 'Next')
  const nav = carousel && el('div', { class: 'preview-navigation' }, previous, slideLabel, next,
    el('div', { class: 'preview-dots' }, dots))

  function photoButton(index) {
    const label = `Open photo ${index + 1} of ${media.length} at full size`
    const control = el('button', {
      type: 'button', class: 'preview-photo-button', 'aria-label': label,
      onclick: () => fullPhoto(index, control),
    }, photo(media[index], `Photo ${index + 1}`))
    return control
  }

  function showSlide(index) {
    slide = Math.min(Math.max(index, 0), media.length - 1)
    mediaWindow.replaceChildren(photoButton(slide))
    slideLabel.textContent = `${slide + 1} / ${media.length}`
    previous.setAttribute('aria-disabled', String(slide === 0))
    next.setAttribute('aria-disabled', String(slide === media.length - 1))
    dots.forEach((dot, dotIndex) => dot.setAttribute('aria-current', dotIndex === slide ? 'true' : 'false'))
  }

  async function startVideo(control) {
    control.disabled = true
    running = new AbortController()
    const { signal } = running
    releaseVideoOnRemoval()
    const label = `${title} video`
    const candidate = el('video', {
      controls: true, muted: true, playsInline: true, tabIndex: 0, 'aria-label': label,
      ...(cover ? { poster: source(cover) } : {}),
    })
    player = candidate
    mediaWindow.replaceChildren(candidate)
    candidate.focus()
    const openError = 'This video could not be opened. Try an MP4 with H.264 video and AAC audio.'
    try {
      const metadata = watchMedia(candidate, 'loadedmetadata', openError, signal)
      candidate.src = source(clip)
      await metadata
      signal.throwIfAborted()
      checkVideo(candidate, platform, options)
      if (platform === 'youtube') {
        mediaWindow.style.aspectRatio = String(candidate.videoWidth / candidate.videoHeight)
        if (candidate.videoHeight > candidate.videoWidth) box.classList.add('preview-short')
      }
      // Use the selected frame as the first view. The native controls can play from the start.
      if (options.frameMs) candidate.currentTime = options.frameMs / 1000
      candidate.addEventListener('playing', () => {
        watched = true
        checked()
      }, { once: true, signal })
      candidate.addEventListener('error', () => issue(openError), { once: true, signal })
      if (!options.frameMs) await candidate.play().catch(() => {})
    } catch (error) {
      if (signal.aborted) return
      issue(error.message)
      releaseVideo()
      mediaWindow.replaceChildren(el('p', { class: 'preview-placeholder' }, 'Video unavailable'))
    }
  }

  function releaseVideoOnRemoval() {
    // A detached video element may keep playing when the page changes.
    removal = new MutationObserver(() => {
      if (!box.isConnected) releaseVideo()
    })
    removal.observe(document.body, { childList: true, subtree: true })
    visibilityPause = () => { if (document.hidden) player?.pause() }
    document.addEventListener('visibilitychange', visibilityPause)
  }

  if (selectionError) {
    mediaWindow.append(el('p', { class: 'preview-placeholder' }, 'Media unavailable'))
  } else if (clip) {
    const control = el('button', {
      type: 'button', class: 'preview-play', onclick: () => startVideo(control),
    }, el('span', { 'aria-hidden': 'true' }, '▶'), options.frameMs ? 'Open video at cover frame' : 'Play video')
    stage.classList.add('preview-video-stage')
    if (cover) mediaWindow.append(photo(cover, 'Video cover', { class: 'preview-video-cover' }))
    mediaWindow.append(control)
  } else if (media.length && ['x','linkedin'].includes(platform)) {
    mediaWindow.classList.add('preview-x-grid', `preview-x-grid-${media.length}`)
    mediaWindow.append(...media.map((_, index) => photoButton(index)))
  } else if (media.length) {
    showSlide(slide)
    stage.addEventListener('keydown', (event) => {
      if (!carousel || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
      event.preventDefault()
      const movedPhoto = mediaWindow.contains(document.activeElement)
      showSlide(slide + (event.key === 'ArrowRight' ? 1 : -1))
      if (movedPhoto) mediaWindow.firstElementChild.focus()
    })
  } else if (PLATFORMS[platform].needsMedia) {
    mediaWindow.append(el('p', { class: 'preview-placeholder' }, 'Add media to see it here'))
  }

  const shownMedia = mediaWindow.childNodes.length ? [stage] : []
  const profileCrop = cover && platform === 'instagram' && el('div', { class: 'preview-profile-crop' },
    photo(cover, 'Centered 3:4 profile crop'), el('p', { class: 'preview-note' }, 'Profile crop'),
  )
  const extras = el('div', { class: 'preview-extras' }, platform !== 'instagram' && nav, cropNotice, status,
    cover && platform === 'youtube' && el('p', { class: 'preview-note' }, 'Shorts may show a different thumbnail.'),
    profileCrop,
  )

  if (platform === 'tiktok') {
    stage.append(el('div', { class: 'preview-tiktok-info' }, person, copy.node), actions(platform))
    box.append(stage, extras)
  } else if (platform === 'instagram') {
    box.append(person, ...shownMedia, ...(nav ? [nav] : []), actions(platform), copy.node, extras)
  } else if (platform === 'youtube') {
    box.append(...shownMedia, el('div', { class: 'preview-youtube-info' },
      el('strong', { class: 'preview-youtube-title' }, options.title || 'Video title'), person, copy.node,
    ), extras)
  } else {
    box.append(person, copy.node, ...shownMedia, extras, actions(platform))
  }

  // Report readiness after the caller has mounted the element.
  queueMicrotask(async () => {
    if (life.signal.aborted) return
    if (selectionError) {
      issue(selectionError.message)
      return
    }
    try {
      if (media.length) onReady(false, 'Checking the attached files.')
      const sizes = await inspectImages(platform, media, cover, life.signal)
      if (life.signal.aborted) return
      if (platform === 'instagram' && sizes[0]) {
        const first = aspect(sizes[0].width, sizes[0].height)
        const bounded = Math.min(1.91, Math.max(0.8, first))
        // Store a bounded number calculated from a decoded image. No user CSS or URL is accepted.
        mediaWindow.style.aspectRatio = String(bounded)
        if (Math.abs(first - bounded) > 0.02 || sizes.some((size) => Math.abs(aspect(size.width, size.height) - bounded) > 0.02)) {
          mediaWindow.classList.add('preview-cropped')
          cropNotice.textContent = 'The first photo sets the crop. Other shapes may be clipped.'
          cropNotice.hidden = false
        }
      }
      readyImages = true
      if (clip && !watched && !failed) {
        status.textContent = 'Play the video to finish checking the preview.'
        status.hidden = false
        onReady(false, status.textContent)
      } else {
        checked()
      }
    } catch (error) {
      if (!life.signal.aborted) issue(error.message)
    }
  })

  return box
}
