import { el } from './ui.js'
import { PLATFORMS, xLength } from './content-rules.js'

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

// Preview marks are decorative. Only real controls enter the tab order.
const paths = {
  heart: 'M12 21 3.6 12.4C-2 6.3 6.4-1 12 5.8 17.6-1 26 6.3 20.4 12.4Z',
  comment: 'M4 17A9.5 9.5 0 1 1 8 20L2 22Z',
  save: 'M5 3H19V22L12 17 5 22Z',
  share: 'M2 19Q3 9 13 8V3L22 11 13 19V14Q6 14 2 19Z',
  send: 'M2 9 22 2 15 22 11 13Z M11 13 22 2',
  repost: 'M3 13V9Q3 6 6 6H20M16 2 20 6 16 10M21 11V15Q21 18 18 18H4M8 14 4 18 8 22',
  chart: 'M4 20V13M9 20V4M14 20V10M19 20V7',
  like: 'M7 10 12 3Q16 1 14 9H20Q23 9 21 14L19 20Q19 21 16 21H3V10ZM7 10V21',
  message: 'M3 3H21V17H10L3 22Z',
  globe: 'M2 12A10 10 0 1 0 22 12A10 10 0 1 0 2 12H22M12 2Q3 12 12 22Q21 12 12 2',
  dots: 'M4 12h.3M12 12h.3M20 12h.3',
  music: 'M9 17V5L21 2V14M9 17a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0M21 14a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0',
  reel: 'M2 4H22V20H2ZM2 10H22M6 4 10 10M14 4 18 10M10 13 14 15 10 17Z',
  plus: 'M4 12H20M12 4V20',
  play: 'M6 3 21 12 6 21Z',
  next: 'M9 5 16 12 9 19',
  previous: 'M15 5 8 12 15 19',
}

function mark(name, size) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', size)
  svg.setAttribute('height', size)
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', paths[name === 'dislike' ? 'like' : name])
  if (name === 'dislike') path.setAttribute('transform', 'rotate(180 12 12)')
  path.setAttribute('stroke', 'currentColor')
  path.setAttribute('stroke-width', name === 'dots' ? 4 : 1.9)
  path.setAttribute('stroke-linejoin', 'round')
  path.setAttribute('stroke-linecap', 'round')
  path.setAttribute('fill', 'none')
  svg.append(path)
  return svg
}

function avatar(name) {
  return el('span', { class: 'preview-avatar', 'aria-hidden': 'true' }, Array.from(name)[0]?.toUpperCase())
}

function actions(platform, handle) {
  const row = el('div', { class: 'preview-actions', 'aria-hidden': 'true' })
  if (platform === 'tiktok') {
    const face = avatar(handle)
    face.append(el('span', { class: 'preview-follow' }, mark('plus', 12)))
    row.append(face, ...['heart', 'comment', 'save', 'share'].map(key => mark(key, 30)),
      el('span', { class: 'preview-disc' }))
  } else if (platform === 'linkedin' || platform === 'youtube') {
    const youtube = platform === 'youtube'
    const items = youtube
      ? { like: 'Like', dislike: 'Dislike', message: 'Comments', share: 'Share' }
      : { like: 'Like', message: 'Comment', repost: 'Repost', send: 'Send' }
    for (const [key, label] of Object.entries(items)) {
      row.append(el('span', {}, mark(key, youtube ? 20 : 18), label))
    }
  } else {
    const icons = {
      instagram: ['heart', 'comment', 'send', 'save'],
      x: ['comment', 'repost', 'heart', 'chart'],
      threads: ['heart', 'comment', 'repost', 'send'],
    }
    row.append(...icons[platform].map(key => mark(key, platform === 'instagram' ? 24 : 16)))
  }
  return row
}

// Color text without creating links or loading anything from a pasted address.
function richText(text) {
  const tokens = /(?<![\p{L}\p{N}_])((?:https?:\/\/|www\.)[^\s<>]*[^\s<>.,!?;:)\]}]|[#@][\p{L}\p{M}\p{N}_]+)/giu
  return text.split(tokens).map((part, index) => {
    if (index % 2 === 0) return part
    return el('span', { class: /^[#@]/u.test(part) ? 'preview-tag' : 'preview-url' }, part)
  })
}

function captionBlock(platform, handle, signal) {
  const text = el('span', { class: 'preview-caption-text' })
  const author = platform === 'instagram' && el('strong', {}, handle + ' ')
  const count = platform === 'x' && el('span', { class: 'preview-count' })
  const label = { instagram: '… more', linkedin: '…more', tiktok: '...more', x: 'Show more', threads: 'More' }[platform]
  const more = el('button', { type: 'button', class: 'preview-more', 'aria-expanded': 'false', hidden: true })
  const node = el('div', { class: 'preview-caption' }, author, text, more)
  const lines = { linkedin: 3, tiktok: 1 }[platform]
  let body
  let expanded = false
  let width

  // Measure the actual column, including bold tags, newlines and the inline button.
  function lineCut(chars) {
    const height = lines * parseFloat(getComputedStyle(node).lineHeight)
    if (node.offsetHeight <= height + 1) return chars.length
    more.hidden = false
    let low = 0
    let high = chars.length
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      text.replaceChildren(...richText(chars.slice(0, middle).join('')))
      if (node.offsetHeight <= height + 1) low = middle
      else high = middle - 1
    }
    return low
  }

  function render() {
    const chars = Array.from(body)
    if (author) author.hidden = !body
    node.classList.toggle('preview-empty', !body)
    more.hidden = true
    more.setAttribute('aria-expanded', 'false')
    more.textContent = label ?? ''
    text.replaceChildren(...richText(body || (platform === 'youtube' ? 'Add a description.' : 'Write a caption.')))
    let cut = chars.length
    if (lines && body && node.clientWidth) {
      cut = lineCut(chars)
    } else if (platform === 'instagram' && chars.length > 125) {
      cut = 125 - label.length
    } else if (platform === 'x' || platform === 'threads') {
      cut = Math.min(chars.length, PLATFORMS[platform].limit)
    }
    more.hidden = cut === chars.length
    if (more.hidden) {
      expanded = false
      node.removeAttribute('tabindex')
    }
    more.setAttribute('aria-expanded', String(expanded))
    if (expanded) {
      text.replaceChildren(...richText(body))
      more.textContent = 'Less'
    } else if (!more.hidden) {
      const prefix = chars.slice(0, cut).join('')
      const whole = platform === 'instagram' || (!/\s/u.test(chars[cut]) && !/\s$/u.test(prefix))
        ? prefix.replace(/\s+\S*$/u, '').trimEnd() : prefix.trimEnd()
      text.replaceChildren(...richText(whole || prefix.trimEnd()))
    }
  }

  function update(value = '') {
    body = value ?? ''
    if (count) {
      const length = xLength(body)
      count.textContent = length + '/' + PLATFORMS.x.limit
      count.classList.toggle('preview-over', length > PLATFORMS.x.limit)
    }
    render()
  }
  more.addEventListener('click', () => {
    expanded = !expanded
    render()
    if (platform === 'tiktok' && expanded) {
      node.tabIndex = 0
      node.scrollTop = 0
      node.focus({ preventScroll: true })
    } else {
      node.removeAttribute('tabindex')
      more.focus({ preventScroll: true })
    }
  })
  if (lines) {
    const observer = new ResizeObserver(() => {
      if (node.clientWidth === width) return
      width = node.clientWidth
      render()
    })
    observer.observe(node)
    signal.addEventListener('abort', () => observer.disconnect(), { once: true })
  }
  return { node, update, count }
}

function layout(box, platform, profile, stage, copy, extras, options) {
  const { name, handle, headline } = profile
  const row = actions(platform, handle)
  const identity = (...children) => el('div', { class: 'preview-identity' }, children)
  const username = el('strong', { class: 'preview-name-text' }, handle)
  if (platform === 'tiktok') {
    stage.append(el('div', { class: 'preview-overlay' }, identity('@' + handle), copy.node,
      el('div', { class: 'preview-audio' }, mark('music', 14), el('span', {}, 'Original sound · ' + handle))), row)
    box.append(stage)
  } else if (platform === 'youtube') {
    const title = el('span', { class: 'preview-youtube-title' })
    const description = el('details', {}, el('summary', {}, title), copy.node)
    const update = copy.update
    copy.update = (caption = '') => {
      const first = Array.from((caption ?? '').trim().split('\n')[0]).slice(0, 100).join('')
      title.textContent = options.title || first || 'Add a video title.'
      update(caption)
    }
    const info = el('div', { class: 'preview-overlay' }, identity(avatar(handle),
      el('span', { class: 'preview-name-text' }, '@' + handle),
      el('span', { class: 'preview-subscribe', 'aria-hidden': 'true' }, 'Subscribe')), description)
    stage.append(el('span', { class: 'preview-shorts-label' }, 'Shorts'), row, info)
    box.append(stage)
  } else if (platform === 'instagram') {
    box.append(identity(avatar(handle), username, mark('dots', 18)), stage, row, copy.node,
      el('div', { class: 'preview-comments', 'aria-hidden': 'true' }, 'View all comments'))
  } else if (platform === 'linkedin') {
    box.append(identity(avatar(name), el('div', { class: 'preview-author' },
      el('strong', { class: 'preview-name-text' }, name),
      headline && el('span', { class: 'preview-headline' }, headline),
      el('span', { class: 'preview-public' }, mark('globe', 12)))), copy.node, stage, row)
  } else {
    const x = platform === 'x'
    if (x) username.textContent = name
    box.append(avatar(x ? name.replace(/^@/u, '') : handle), el('div', { class: 'preview-body' },
      identity(username, x && profile.showHandle && el('span', { class: 'preview-handle' }, '@' + handle)),
      copy.node, stage, el('div', { class: 'preview-footer' }, row, copy.count)))
  }
  box.append(extras)
}

export function preview(platform, profile, post, files, onReady = () => {}) {
  const rules = PLATFORMS[platform]
  const title = rules.name
  const box = el('article', { class: `content-preview preview-${platform}`, 'aria-label': `${title} post preview` })
  const mediaWindow = el('div', { class: 'preview-media' })
  const stage = el('div', { class: 'preview-stage' }, mediaWindow)
  const status = el('p', { class: 'preview-status', role: 'status', hidden: true })
  const cropNotice = el('p', { class: 'preview-note', hidden: true })
  const extras = el('div', { class: 'preview-extras' }, cropNotice, status)
  const life = new AbortController()
  const display = profile?.display_name?.trim()
  const account = profile?.handle?.replace(/^@/u, '')
  const handle = account || display || 'Your account'
  const name = display || (account && platform === 'x' ? '@' + account : handle)
  const copy = captionBlock(platform, handle, life.signal)
  box.setDevice = device => { box.dataset.device = device === 'desktop' ? 'desktop' : 'phone' }
  box.setDevice('phone')
  const options = post.options ?? {}
  let readyImages = false
  let watched = false
  let failed = false
  let fullScreen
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

  box.dispose = () => {
    if (life.signal.aborted) return
    life.abort()
    removal.disconnect()
    for (const video of box.querySelectorAll('video')) {
      video.pause()
      video.removeAttribute('poster')
      video.removeAttribute('src')
      video.load()
    }
    if (fullScreen?.open) fullScreen.close()
  }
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
  const slideLabel = el('span', { class: 'preview-slide-label', 'aria-live': 'polite' })
  const dots = carousel ? media.map((_, index) => el('button', {
    type: 'button', class: 'preview-dot', 'aria-label': `Show photo ${index + 1}`,
    onclick: () => showSlide(index),
  })) : []
  const arrow = (name, step) => el('button', {
    type: 'button', class: 'preview-arrow preview-' + name.toLowerCase(), 'aria-label': name,
    onclick: () => showSlide(slide + step),
  }, mark(name.toLowerCase(), 16))
  const previous = arrow('Previous', -1)
  const next = arrow('Next', 1)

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

  async function showVideo() {
    stage.classList.add('preview-video-stage')
    const control = el('button', {
      type: 'button', class: 'preview-play', 'aria-label': 'Play video', disabled: true,
      onclick: () => {
        player.controls = true
        control.remove()
        stage.classList.add('preview-playing')
        player.focus()
        player.currentTime = 0
        player.play().catch(() => {}) // Native controls remain available if autoplay is blocked.
      },
    }, mark('play', 26))
    const player = el('video', {
      muted: true, playsInline: true, preload: 'metadata', 'aria-label': title + ' video',
      poster: cover ? source(cover) : undefined,
    })
    const { signal } = life
    player.addEventListener('ended', () => {
      // Seeking past part of the clip doesn't count as reviewing it.
      const ranges = player.played
      if (ranges.length === 1 && ranges.start(0) < 0.05 && ranges.end(0) >= player.duration - 0.05) {
        watched = true
        checked()
      } else if (!watched && !failed) {
        status.textContent = 'Play the whole video from the start to finish checking it.'
        status.hidden = false
      }
    }, { signal })
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) player.pause()
    }, { signal })
    mediaWindow.append(player, control)
    if (platform === 'instagram') {
      stage.append(el('span', { class: 'preview-reel' }, mark('reel', 18)))
      const crop = cover ? photo(cover, 'Centered 3:4 profile crop')
        : el('canvas', { width: 162, height: 216, role: 'img', 'aria-label': 'Centered 3:4 profile crop' })
      if (!cover) {
        // Metadata can arrive before the decoder has painted the first frame.
        const draw = () => {
          if (signal.aborted || failed) return
          const height = crop.width * player.videoHeight / player.videoWidth
          crop.getContext('2d').drawImage(player, 0, (crop.height - height) / 2, crop.width, height)
        }
        if (player.requestVideoFrameCallback) player.requestVideoFrameCallback(draw)
        else player.addEventListener('loadeddata', draw, { once: true, signal })
      }
      extras.append(el('div', { class: 'preview-profile-crop' }, crop, 'Profile crop'))
    }
    const openError = 'This video could not be opened. Try an MP4 with H.264 video and AAC audio.'
    function unavailable() {
      player.removeAttribute('src')
      player.load()
      mediaWindow.replaceChildren(el('p', { class: 'preview-placeholder' }, 'Video unavailable'))
      extras.querySelector('.preview-profile-crop')?.remove()
      issue(openError)
    }
    const metadata = watchMedia(player, 'loadedmetadata', openError, signal)
    player.src = source(clip)
    try {
      await metadata
    } catch {
      if (!signal.aborted) unavailable()
      return
    }
    if (signal.aborted) return
    try {
      checkVideo(player, platform, options)
    } catch (error) {
      control.remove()
      extras.querySelector('.preview-profile-crop')?.remove()
      issue(error.message)
      return
    }
    player.addEventListener('error', unavailable, { once: true, signal })
    if (platform === 'youtube' && player.videoWidth >= player.videoHeight) {
      box.classList.add('preview-wide')
      box.insertBefore(stage.querySelector('.preview-overlay'), extras)
    }
    if (options.frameMs) player.currentTime = options.frameMs / 1000
    control.disabled = false
  }

  if (selectionError) {
    mediaWindow.append(el('p', { class: 'preview-placeholder' }, 'Media unavailable'))
  } else if (clip) {
    showVideo()
  } else if (media.length && ['x', 'linkedin'].includes(platform)) {
    mediaWindow.classList.add('preview-x-grid', 'preview-x-grid-' + media.length)
    mediaWindow.append(...media.map((_, index) => photoButton(index)))
  } else if (media.length) {
    showSlide(slide)
    if (carousel) stage.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key) || event.target.closest('.preview-overlay')) return
      event.preventDefault()
      const movedPhoto = mediaWindow.contains(document.activeElement)
      showSlide(slide + (event.key === 'ArrowRight' ? 1 : -1))
      if (movedPhoto) mediaWindow.firstElementChild.focus()
    })
  } else if (rules.needsMedia) {
    mediaWindow.append(el('p', { class: 'preview-placeholder' },
      platform !== 'instagram' && mark('play', 40),
      platform === 'youtube' ? 'Add an MP4 video.' : 'Add a photo or video.'))
  } else {
    stage.hidden = true
  }

  if (carousel) {
    stage.append(previous, slideLabel, next)
    extras.prepend(el('div', { class: 'preview-dots' }, dots))
  }
  if (cover && platform === 'youtube') {
    extras.append(el('p', { class: 'preview-note' }, 'Shorts may show a different thumbnail.'))
  }
  const author = { name, handle, headline: profile?.headline, showHandle: Boolean(display && account) }
  layout(box, platform, author, stage, copy, extras, options)
  box.updateCaption = copy.update
  box.updateCaption(post.caption)

  // A video can continue to play after its page has been replaced.
  const removal = new MutationObserver(() => {
    if (!box.isConnected) box.dispose()
  })
  if (clip) removal.observe(document.body, { childList: true, subtree: true })

  // Report readiness after the caller has mounted the element.
  queueMicrotask(async () => {
    if (life.signal.aborted) return
    if (selectionError) {
      issue(selectionError.message)
      return
    }
    if (clip && media.length > 1) return issue('Choose a single video or photos.')
    if (!clip && media.length > rules.photos) {
      if (!rules.photos) return issue('Choose one MP4 video.')
      if (rules.photos === 1) return issue('Choose one photo for ' + title + '.')
      return issue('Choose up to ' + rules.photos + ' photos for ' + title + '.')
    }
    try {
      if (media.length) onReady(false, 'Checking the attached files.')
      const sizes = await inspectImages(platform, media, cover, life.signal)
      if (life.signal.aborted) return
      if (platform === 'instagram' && sizes[0]) {
        const first = aspect(sizes[0].width, sizes[0].height)
        const bounded = Math.min(1.91, Math.max(0.8, first))
        mediaWindow.dataset.ratio = String(bounded)
        if (Math.abs(first - bounded) > 0.02 || sizes.some((size) => Math.abs(aspect(size.width, size.height) - bounded) > 0.02)) {
          mediaWindow.classList.add('preview-cropped')
          cropNotice.textContent = 'The first photo sets the crop. Other shapes may be clipped.'
          cropNotice.hidden = false
        }
      }
      readyImages = true
      if (clip && !watched && !failed) {
        status.textContent = 'Watch the video to the end to finish checking it.'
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
