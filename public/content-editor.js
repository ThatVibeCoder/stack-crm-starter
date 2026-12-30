import { getFresh, patch, post as savePost } from './server.js'
import { el, toast } from './ui.js'
import {
  addDays, clockLabel, dateLabel, zoneLabel, captionLength, COVER_BYTES, OPTION_NAMES as labels, instants, isOpening, local, openings, PHOTO_BYTES, PLATFORMS, validatePost, VIDEO_BYTES, xLength,
} from './content-rules.js'
import { inspectMedia, preview } from './content-preview.js'
import { icon } from './icons.js'

const option = (value, label) => el('option', { value }, label)
const label = (title, field, className) => el('label', { class: className }, el('span', {}, title), field)
const action = (title, run, props) => el('button', { type: 'button', onclick: run, ...props }, title)
const handle = (profile) => '@' + (profile?.handle ?? '').replace(/^@/, '')
const ruleSet = (profile) => Array.isArray(profile.weekly) ? profile.weekly : JSON.parse(profile.weekly || '[]')
// Picking and dropping share the same validation and preview.
function dropArea(picker, title) {
  const box = el('label', { class: 'editor-drop' }, picker, el('span', {}, title))
  box.ondragover = event => {
    event.preventDefault()
    if (!picker.matches(':disabled')) box.classList.add('ready')
  }
  box.ondragleave = () => box.classList.remove('ready')
  box.ondrop = event => {
    event.preventDefault()
    box.classList.remove('ready')
    if (picker.matches(':disabled') || !event.dataTransfer.files.length) return
    picker.files = event.dataTransfer.files
    picker.dispatchEvent(new Event('change', { bubbles: true }))
  }
  return box
}

function requestedTime(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00(?:\.000)?Z$/.test(value ?? '')) return ''
  const parsed = new Date(value)
  const canonical = value.endsWith('.000Z') ? value : value.replace(/Z$/, '.000Z')
  return Number.isFinite(+parsed) && parsed.toISOString() === canonical ? canonical : ''
}

function schedule(profile, zone, { now, busy, prior, day: date, at, refresh, changed }) {
  const validDay = (() => {
    try { return addDays(date, 0) } catch { return '' }
  })()
  const existing = requestedTime(prior?.proposed_at)
  const requested = requestedTime(at)
  const unavailable = existing && (existing <= now() || busy.includes(existing))
  const initial = unavailable ? '' : existing || requested
  const parts = initial ? local(initial, zone) : null
  let rules = ruleSet(profile)
  let ruleVersion = profile.rule_version
  let occupied = busy
  let opening = openings(rules, zone, now(), occupied)[0]
  // A brand clock change keeps the instant but can move it off the weekly schedule.
  const weeklyChoice = initial && (!existing || prior.time_source === 'weekly')
  const useOpening = weeklyChoice && isOpening(rules, zone, now(), occupied, initial)
  if (useOpening) opening = initial
  const mode = el('select', { 'aria-label': `Time choice for ${handle(profile)}` },
    option('none', 'Choose later'), option('weekly', 'Use an opening'), option('custom', 'Pick day and time'),
  )
  if (useOpening) mode.value = 'weekly'
  else if (parts || validDay) mode.value = 'custom'
  else mode.value = opening && (!prior || unavailable) ? 'weekly' : 'none'
  const day = el('input', { type: 'date', value: parts?.day || validDay, 'aria-label': `Day for ${handle(profile)}` })
  const clock = el('input', { type: 'time', value: parts?.time || '', 'aria-label': `Time for ${handle(profile)}` })
  const offset = el('select', { 'aria-label': `Which time for ${handle(profile)}` })
  const offsetField = label('Which time?', offset)
  const dateFields = el('div', { class: 'editor-date-fields' }, label('Day', day), label('Time', clock), offsetField)
  const status = el('p', { class: 'quiet', 'aria-live': 'polite' })
  let candidates = []

  function render() {
    show()
    changed()
  }
  function show() {
    dateFields.hidden = mode.value !== 'custom'
    offsetField.hidden = true
    status.textContent = ''
    if (mode.value === 'weekly') {
      if (!opening) status.textContent = 'No openings in the next 90 days. Pick a day and time.'
      else status.textContent = dateLabel(opening, zone, true) + repeatedHour(opening, zone)
    }
    if (mode.value !== 'custom' || !day.value || !clock.value) return
    try {
      candidates = instants(day.value, clock.value, zone)
    } catch (error) {
      candidates = []
      status.textContent = error.message
      return
    }
    if (!candidates.length) {
      status.textContent = 'That local time is skipped when the clocks change. Pick another time.'
    } else if (candidates.length === 1) {
      status.textContent = zoneLabel(zone)
    } else {
      const previous = offset.value
      offsetField.hidden = false
      offset.replaceChildren(option('', 'Choose an offset'), ...candidates.map((utc, index) =>
        option(utc, `${index ? 'Second' : 'First'} ${clockLabel(local(utc, zone).time)} (${local(utc, zone).offset})`)))
      if (candidates.includes(previous)) offset.value = previous
    }
  }

  const refreshButton = action('Check next opening', async () => {
    refreshButton.disabled = true
    try {
      const fresh = await refresh(profile.id)
      rules = ruleSet(fresh.profile)
      ruleVersion = fresh.profile.rule_version
      occupied = fresh.busy
      opening = openings(rules, zone, now(), occupied)[0]
      render()
    } catch (err) {
      status.textContent = err.message
    } finally {
      refreshButton.disabled = false
    }
  })
  const node = el('fieldset', { class: 'editor-schedule' }, el('legend', {}, handle(profile)),
    mode, dateFields, status, refreshButton)
  const update = () => {
    refreshButton.hidden = mode.value !== 'weekly'
    render()
  }
  mode.addEventListener('change', update)
  day.addEventListener('input', render)
  clock.addEventListener('input', render)
  offset.addEventListener('change', changed)
  update()
  if (candidates.includes(initial)) offset.value = initial
  const chosen = () => mode.value === 'weekly' ? opening : mode.value === 'custom' && day.value && clock.value
    ? candidates.length === 1 ? candidates[0] : candidates.includes(offset.value) && offset.value : ''
  return {
    node,
    // What the button at the bottom says.
    summary: () => mode.value === 'none' ? 'Choose a time' : chosen() ? dateLabel(chosen(), zone, true) : 'Pick a day and time',
    value() {
      if (mode.value === 'none') return null
      const weekly = mode.value === 'weekly'
      if (!weekly && (!day.value || !clock.value)) throw new Error(`Pick a day and time for ${handle(profile)}.`)
      const utc = weekly ? opening : candidates.length === 1 ? candidates[0] : offset.value
      if (!utc) throw new Error(weekly ? `Pick a day and time for ${handle(profile)}.`
        : candidates.length ? `Choose which offset to use for ${handle(profile)}.`
          : `Pick a local time that exists for ${handle(profile)}.`)
      if (utc <= now()) throw new Error(`Pick a future time for ${handle(profile)}.`)
      if (occupied.includes(utc)) throw new Error(`That time is taken for ${handle(profile)}. Pick another time.`)
      return { ...local(utc, zone), utc, source: weekly ? 'weekly' : 'custom', ruleVersion: weekly ? ruleVersion : null }
    },
  }
}

// The offset only matters in the one hour a year that comes twice.
function repeatedHour(utc, zone) {
  const { day, time, offset } = local(utc, zone)
  return instants(day, time, zone).length > 1 ? ' (' + offset + ')' : ''
}

function platformFields(rules, platform, previous, updatePreview) {
  const fields = new Map()
  const rows = Object.entries(rules.choices ?? {}).map(([key, values]) => {
    const control = el('select', {}, option('', 'Choose…'), ...values.map(value => option(value, value[0].toUpperCase() + value.slice(1))))
    control.value = previous[key] ?? ''
    fields.set(key, control)
    return label(labels[key], control)
  })
  for (const key of rules.flags ?? []) {
    const control = el('select', {}, option('', 'Choose…'), option('true', 'Yes'), option('false', 'No'))
    if (Object.hasOwn(previous, key)) control.value = String(previous[key])
    fields.set(key, control)
    rows.push(label(labels[key], control))
  }
  if (platform === 'youtube') {
    const title = el('input', { value: previous.title ?? '', oninput: updatePreview })
    fields.set('title', title)
    rows.unshift(label('Video title', title))
  }
  return {
    rows,
    left: () => [...fields.values()].filter(control => !control.value.trim()).length,
    values() {
      const options = {}
      for (const [key, control] of fields) {
        if (!control.value) continue
        options[key] = rules.flags?.includes(key) ? control.value === 'true' : control.value
      }
      return options
    },
  }
}

export function editor(ctx, prior = null) {
  const { platform, brand, brands, query, files, storage, now, me, owner, href } = ctx
  const profiles = ctx.allProfiles ?? ctx.profiles
  const posts = ctx.allPosts ?? ctx.posts
  const rules = PLATFORMS[platform]
  const profileList = profiles.filter(row => row.brand_id === brand?.id && row.platform === platform && !row.archived)
  const picked = prior?.profile_id ?? query.get('profile') ?? (profileList.length === 1 ? profileList[0].id : null)
  const byId = new Map(profileList.map(profile => [profile.id, profile]))
  const zone = brand?.zone
  const base = performance.now()
  let serverTime = Date.parse(now)
  let sampleAt = base
  const serverNow = () => new Date(serverTime + (performance.now() - sampleAt)).toISOString()
  const path = (card) => href(`post/${card.id}`, { brand: brand.id, profile: card.profile_id })
  const form = el('form', { class: 'content-editor' })
  let dirty = false
  let disposed = false
  let updating = false
  let currentPreview
  let recoveryPayload
  let transfer = new AbortController()
  const objectURLs = new Set()
  form.dirty = () => dirty
  form.signedOut = () => {
    transfer.abort()
    currentPreview?.dispose()
    savedPreview?.dispose()
  }
  form.signedIn = () => {
    if (!disposed && !unavailable) showPreview()
  }
  form.dispose = () => {
    disposed = true
    form.signedOut()
    objectURLs.forEach(url => URL.revokeObjectURL(url))
  }
  let savedPreview
  const unavailable = !brand || !profileList.length || (prior && !byId.has(picked))
  if (unavailable) {
    form.append(el('h2', {}, prior ? 'Account unavailable' : `Create ${rules.name} post`),
      el('p', {}, owner ? 'Add or restore a brand and account first.' : 'Ask an owner to set up an account for this brand.'),
      owner && el('a', { href: brand ? '#settings/profiles' : '#settings/brands' }, brand ? 'Connected accounts' : 'Workspace and brands'),
    )
    return form
  }
  const optionsBefore = prior?.options ?? {}
  const fileMap = new Map(files.filter(row => !row.brand_id || row.brand_id === brand.id).map(row => [row.id, row]))
  let attachments = (prior?.media ?? []).map((id, index) => ({
    ...(fileMap.get(id) ?? { id }), name: `Attachment ${index + 1}`,
  }))
  let cover = optionsBefore.coverId ? { ...(fileMap.get(optionsBefore.coverId) ?? { id: optionsBefore.coverId }), name: 'Saved cover' } : null
  let coverPhoto = attachments[optionsBefore.coverIndex]?.id ?? ''
  const frame = el('input', { type: 'number', min: 0, max: 59.999, step: 0.001, value: typeof optionsBefore.frameMs === 'number' ? optionsBefore.frameMs / 1000 : '' })
  const active = new Set(byId.has(picked) ? [picked] : [])
  const timelines = new Map()
  const warnings = el('p', { class: 'editor-error', role: 'alert', tabIndex: -1, hidden: true })
  const outcome = el('div', { class: 'editor-outcome', role: 'status', hidden: true })
  const savedArea = el('aside', { class: 'editor-conflict', hidden: true })
  function error(message) {
    warnings.textContent = message
    warnings.hidden = !message
    if (message && form.isConnected) warnings.focus()
  }
  function note(...children) {
    outcome.replaceChildren(...children)
    outcome.hidden = !children.length
  }
  function change() {
    dirty = true
    warnings.hidden = true
  }

  const brandChoice = el('select', { onchange: () => {
    const id = brandChoice.value
    brandChoice.value = brand.id
    if (id !== brand.id) location.hash = href('new', { brand: id, profile: '' })
  } }, brands.filter(row => !row.archived).map(row => option(row.id, row.name)))
  brandChoice.value = brand.id
  const accounts = el('fieldset', { class: 'editor-accounts' }, el('legend', {}, prior ? 'Account' : 'Accounts'),
    prior ? el('span', {}, handle(byId.get(picked))) : profileList.map(profile => {
      const check = el('input', { type: 'checkbox', checked: active.has(profile.id), onchange: () => {
        if (check.checked && active.size >= 5) {
          check.checked = false
          error('Choose up to five accounts per save.')
          return
        }
        if (check.checked) active.add(profile.id)
        else active.delete(profile.id)
        change()
        showAccounts()
      } })
      return el('label', { class: 'editor-check' }, check, el('span', {}, handle(profile), el('small', { class: 'quiet' }, profile.display_name)))
    }),
  )
  const accountHint = el('p', { class: 'quiet' })
  const timeGroup = el('div', { class: 'editor-times' })
  const caption = el('textarea', { placeholder: 'What’s this post about?', rows: 7, value: prior?.caption ?? '', 'aria-describedby': 'editor-caption-count' })
  const counter = el('p', { class: 'editor-count quiet', id: 'editor-caption-count' })
  const previewAccount = el('select', { onchange: showPreview })
  const previewLabel = label('Preview as', previewAccount)
  const previewArea = el('div', { class: 'editor-preview-area' })
  const extras = platformFields(rules, platform, optionsBefore, showPreview)
  const optionsLeft = el('span', { class: 'editor-left' })
  const optionsBox = extras.rows.length > 0 && el('details', { class: 'editor-fold', onchange: countOptions, oninput: countOptions },
    el('summary', {}, el('span', {}, `${rules.name} settings`), optionsLeft), el('div', { class: 'editor-options' }, extras.rows))
  function countOptions() {
    const left = extras.left()
    optionsLeft.textContent = left ? `${left} to choose` : 'All set'
    optionsLeft.classList.toggle('done', !left)
  }
  const whenText = el('span', {})
  const whenBox = el('details', { class: 'editor-when' }, el('summary', {}, icon('month'), whenText),
    el('fieldset', { class: 'editor-posting-time' }, el('legend', {}, 'Posting time'), el('p', { class: 'quiet' }, zoneLabel(zone)), timeGroup))
  function countTimes() {
    const all = [...active].map(id => timelines.get(id)?.summary()).filter(Boolean)
    whenText.textContent = all.length > 1 && new Set(all).size > 1 ? `${all.length} times` : all[0] ?? 'Choose a time'
  }
  const inside = event => event.target instanceof Node && whenBox.contains(event.target)
  form.addEventListener('pointerdown', event => { if (!inside(event)) whenBox.open = false })
  whenBox.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !whenBox.open) return
    whenBox.open = false
    whenBox.firstChild.focus()
  })
  const existingRows = () => [...attachments, ...(cover ? [cover] : [])].map(row => ({
    ...row, ...(row.url ? { url: row.url } : {}),
  }))

  function input() {
    const options = extras.values()
    if (cover) options.coverId = cover.uploaded ?? cover.id
    if (coverPhoto && attachments.some(row => row.id === coverPhoto)) {
      options.coverIndex = attachments.findIndex(row => row.id === coverPhoto)
    }
    if (frame.value !== '' && attachments[0]?.mime === 'video/mp4') {
      options.frameMs = Math.round(Number(frame.value) * 1000)
    }
    return { caption: caption.value, media: attachments.map(row => row.uploaded ?? row.id), options }
  }

  function rowsForCurrentInput() {
    return existingRows().filter(row => row.mime).map(row => ({ ...row, id: row.uploaded ?? row.id }))
  }

  let device = 'phone'
  const devices = el('div', { class: 'editor-devices', role: 'group', 'aria-label': 'Preview size' }, ['phone', 'desktop'].map(name => {
    const pick = action(icon(name), () => {
      device = name
      for (const other of devices.children) other.setAttribute('aria-pressed', String(other === pick))
      currentPreview?.setDevice?.(name)
    }, { 'aria-label': name === 'phone' ? 'Phone' : 'Desktop', title: name === 'phone' ? 'Phone' : 'Desktop', 'aria-pressed': String(name === device) })
    return pick
  }))
  function showPreview() {
    currentPreview?.dispose()
    currentPreview = preview(platform, byId.get(previewAccount.value), input(), rowsForCurrentInput())
    currentPreview.setDevice?.(device)
    previewArea.replaceChildren(currentPreview)
  }

  const count = () => {
    const length = captionLength(caption.value)
    const approximate = platform === 'x' ? xLength(caption.value) : null
    counter.textContent = `${length} / ${rules.limit.toLocaleString('en-US')}`
      + (approximate === null ? '' : ` · ${approximate} estimated for X. X may count differently.`)
    counter.classList.toggle('editor-over-limit', Math.max(length, approximate ?? 0) > rules.limit)
  }
  caption.addEventListener('input', () => {
    count()
    currentPreview?.updateCaption(caption.value)
  })

  const heldFor = (id, records = posts) => records
    .filter(row => (!prior || row.id !== prior.id) && row.profile_id === id && (row.slot_at || row.utc))
    .map(row => row.slot_at || row.utc)
  async function freshTimes(id) {
    const [setup, held] = await getFresh('/content/setup', '/content/busy')
    const freshBrand = setup.brands.find(row => row.id === brand.id && !row.archived)
    const profile = setup.profiles.find(row => row.id === id && !row.archived)
    if (!profile || freshBrand?.zone !== zone) throw new Error('The brand or account changed. Open this form again to use the new settings.')
    serverTime = Date.parse(setup.now)
    sampleAt = performance.now()
    return { profile, busy: heldFor(id, held) }
  }

  function showAccounts() {
    const previous = previewAccount.value
    const selected = profileList.filter(profile => active.has(profile.id))
    previewAccount.replaceChildren(...selected.map(profile => option(profile.id, handle(profile))))
    if (active.has(previous)) previewAccount.value = previous
    previewLabel.hidden = selected.length <= 1
    accountHint.textContent = prior ? '' : selected.length > 1
      ? `This creates ${selected.length} separate posts, one for each account.`
      : profiles.length > 1 ? 'Choose up to five. Each account gets its own post.' : ''
    timeGroup.replaceChildren(...selected.map(profile => {
      if (!timelines.has(profile.id)) timelines.set(profile.id, schedule(profile, zone, {
        now: serverNow, busy: heldFor(profile.id), prior,
        day: query.get('day'), at: profile.id === picked ? query.get('at') : null, refresh: freshTimes, changed: countTimes,
      }))
      return timelines.get(profile.id).node
    }))
    countTimes()
    showPreview()
  }

  const fileList = el('ol', { class: 'editor-files' })
  const filePick = el('input', {
    type: 'file', 'aria-label':'Add photos or video', multiple: rules.photos > 0,
    accept: [rules.photos && 'image/jpeg', rules.png && 'image/png', 'video/mp4'].filter(Boolean).join(','),
    disabled: !storage,
  })
  const fileArea = dropArea(filePick, rules.photos ? 'Add photos or video' : 'Add a video')
  const coverPick = el('input', { type: 'file', accept: 'image/jpeg', disabled: !storage })
  const coverArea = dropArea(coverPick, platform === 'youtube' ? 'Drop or choose a JPEG thumbnail (optional)' : 'Drop or choose a JPEG cover (optional)')
  const coverChoice = el('select')
  const coverOptions = el('div', { class: 'editor-cover' })
  const newFile = (file) => {
    const url = URL.createObjectURL(file)
    objectURLs.add(url)
    return { id: crypto.randomUUID(), name: file.name, mime: file.type, bytes: file.size, file, url }
  }
  function revoke(row) {
    if (!row?.url || !objectURLs.delete(row.url)) return
    URL.revokeObjectURL(row.url)
  }
  function findButton(id, choice) {
    return [...fileList.querySelectorAll('button')].find(node => node.dataset.id === id && node.dataset.choice === choice)
  }
  function reorder(index, direction) {
    const destination = index + direction
    if (destination < 0 || destination >= attachments.length) return
    const id = attachments[index].id
    const moved = attachments[index]
    attachments[index] = attachments[destination]
    attachments[destination] = moved
    changedMedia()
    const focus = findButton(id, direction < 0 ? 'earlier' : 'later')
    if (!focus?.disabled) focus?.focus()
    else findButton(id, direction < 0 ? 'later' : 'earlier')?.focus()
  }

  function thumbnail(row) {
    const src = row.url || '/api/content/files/' + row.id
    if (row.mime === 'video/mp4') return el('video', { class:'editor-mini', muted:true, playsInline:true, preload:'metadata', src:src+'#t=0.001' })
    if (row.mime?.startsWith('image/')) return el('img', { class:'editor-mini', alt:'', src })
  }
  function showMedia() {
    fileList.replaceChildren(...attachments.map((row, index) => el('li', {},
      thumbnail(row),
      attachments.length > 1 && el('span', { class: 'editor-file-name' }, `${index + 1} of ${attachments.length}`),
      el('div', { class: 'editor-file-actions' },
        attachments.length > 1 && action(icon('earlier'), () => reorder(index, -1), {
          disabled: index === 0, title: 'Move earlier', 'data-id': row.id, 'data-choice': 'earlier', 'aria-label': `Move attachment ${index + 1} earlier`,
        }),
        attachments.length > 1 && action(icon('later'), () => reorder(index, 1), {
          title: 'Move later', disabled: index === attachments.length - 1, 'data-id': row.id, 'data-choice': 'later', 'aria-label': `Move attachment ${index + 1} later`,
        }),
        action(icon('close'), () => {
          revoke(row)
          attachments = attachments.filter(item => item !== row)
          if (coverPhoto === row.id) coverPhoto = ''
          if (row.mime === 'video/mp4') {
            revoke(cover)
            cover = null
            frame.value = ''
          }
          changedMedia()
          const remaining = attachments[Math.min(index, attachments.length - 1)]
          if (remaining) findButton(remaining.id, 'remove')?.focus()
          else filePick.focus()
        }, { title: 'Remove', 'data-id': row.id, 'data-choice': 'remove', 'aria-label': `Remove attachment ${index + 1}` }),
      ),
    )))
    fileArea.hidden = attachments[0]?.mime === 'video/mp4' || (rules.photos > 0 && attachments.length >= rules.photos)
    coverOptions.replaceChildren()
    if (attachments[0]?.mime === 'video/mp4') {
      if (rules.cover === 'jpeg') coverOptions.append(
        coverArea,
        ...(cover ? [el('div', { class: 'editor-file-actions' }, thumbnail(cover), el('span', {}, cover.name),
          action('Remove cover', () => { revoke(cover); cover = null; changedMedia(); coverPick.focus() }))] : []),
      )
      if (rules.cover === 'tiktok') coverOptions.append(label('Cover frame in seconds (optional)', frame))
    } else if (rules.cover === 'tiktok' && attachments.length) {
      coverChoice.replaceChildren(option('', 'First photo'), ...attachments.map((row, index) => option(row.id, `Photo ${index + 1}`)))
      coverChoice.value = coverPhoto
      coverOptions.append(label('Cover photo', coverChoice))
    }
  }

  function changedMedia() {
    change()
    showMedia()
    showPreview()
  }

  frame.addEventListener('change', showPreview)
  coverChoice.addEventListener('change', () => {
    coverPhoto = coverChoice.value
    showPreview()
  })
  coverPick.addEventListener('change', () => {
    const [file, extra] = coverPick.files
    coverPick.value = ''
    if (!file) return
    if (extra || file.type !== 'image/jpeg' || !file.size || file.size > COVER_BYTES) {
      error('Choose a JPEG cover up to 2 MB.')
      return
    }
    revoke(cover)
    cover = newFile(file)
    changedMedia()
  })
  filePick.addEventListener('change', () => {
    const chosen = [...filePick.files]
    filePick.value = ''
    if (!chosen.length) return
    const incoming = [...attachments, ...chosen.map(file => ({ mime: file.type, bytes: file.size }))]
    const video = incoming.some(file => file.mime === 'video/mp4')
    const types = ['image/jpeg', ...(rules.png ? ['image/png'] : [])]
    if (video ? incoming.length !== 1 : incoming.length > rules.photos || incoming.some(file => !types.includes(file.mime))) {
      error(rules.photos ? `Choose one MP4 or up to ${rules.photos} ${rules.png ? 'JPEG or PNG' : 'JPEG'} photos. Remove any files you want to replace.` : 'Choose one MP4 video.')
      return
    }
    if (chosen.some(file => !file.size || file.size > (video ? VIDEO_BYTES : PHOTO_BYTES))) {
      error(video ? 'Choose a video up to 50 MB.' : 'Choose photos up to 5 MB each.')
      return
    }
    attachments.push(...chosen.map(newFile))
    changedMedia()
  })

  const storeKey = `content-save:${ctx.person}:${me?.role ?? ''}:${brand.id}:${platform}`
  const memoryKey = () => {
    try { return sessionStorage.getItem(storeKey) } catch { return null }
  }
  let batch = prior ? null : memoryKey()
  let savedCards
  function remember(id) {
    batch = id
    try {
      if (id) sessionStorage.setItem(storeKey, id)
      else sessionStorage.removeItem(storeKey)
    } catch { /* This tab can still retry with its in-memory ID. */ }
  }

  const draft = el('button', { type: 'submit', value: 'draft' }, 'Save draft')
  const send = el('button', { type: 'submit', value: 'review', class: 'main' }, 'Send to Review')
  const write = el('div', { class: 'editor-write' },
    label(platform === 'youtube' ? 'Description' : 'Caption', caption, 'editor-caption'),
    el('fieldset', { class: 'editor-media-options' }, el('legend', {}, rules.photos ? 'Photos or video' : 'Video'),
      storage ? el('div', { class: 'editor-strip' }, fileList, fileArea) : el('p', { class: 'quiet' }, 'File storage is unavailable on this copy.'),
      coverOptions),
    el('div', { class: 'editor-tools' },
      storage && action(icon('content'), () => filePick.click(), { 'aria-label': rules.photos ? 'Choose photos or a video' : 'Choose a video', title: rules.photos ? 'Add photos or a video' : 'Add a video' }),
      storage && el('span', { class: 'quiet' }, rules.photos
        ? `Up to ${rules.photos} ${rules.png ? 'JPEG or PNG' : 'JPEG'} photos (5 MB each), or one MP4 (50 MB, 3–60 seconds)`
        : 'One MP4 up to 50 MB, 3–60 seconds'), counter))
  // A file can land anywhere in the writing box, not only on its own square.
  write.ondragover = event => { if (event.dataTransfer?.types.includes('Files') && storage) { event.preventDefault(); write.classList.add('ready') } }
  write.ondragleave = event => { if (!write.contains(event.relatedTarget)) write.classList.remove('ready') }
  write.ondrop = event => {
    write.classList.remove('ready')
    if (event.defaultPrevented || !event.dataTransfer?.files.length) return
    event.preventDefault()
    if (filePick.matches(':disabled')) return
    filePick.files = event.dataTransfer.files
    filePick.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const details = el('fieldset', { class: 'editor-fields' },
    el('div', { class: 'editor-who' }, !prior && brands.filter(row => !row.archived).length > 1 && label('Brand', brandChoice, 'editor-brand'), accounts), accountHint,
    write, optionsBox,
  )
  const timing = el('fieldset', { class: 'editor-timing' }, whenBox)

  function busy(value) {
    updating = value
    details.disabled = timing.disabled = value || Boolean(recoveryPayload || savedCards)
    draft.disabled = value || Boolean(recoveryPayload || savedCards)
    send.disabled = value
    send.textContent = savedCards ? 'Open saved posts' : recoveryPayload ? 'Retry earlier save' : 'Send to Review'
  }

  function done(cards) {
    if (!cards.length) throw new Error('The app did not return a saved post. Check the save before trying again.')
    if (disposed || document.querySelector('.signed-out')) return
    dirty = false
    if (!prior) remember(null)
    toast(cards.length === 1 ? 'Post saved.' : `${cards.length} posts saved.`)
    location.hash = cards.length === 1 ? path(cards[0]) : href('review', { brand: brand.id, profile: '', filter: cards[0].state })
  }

  async function checkSave() {
    if (!batch || disposed || updating) return
    busy(true)
    try {
      const found = await getFresh(`/content/batches/${encodeURIComponent(batch)}`)
      if (!form.isConnected || disposed) return
      if (found.length) {
        savedCards = found
        note('Your earlier save is complete. ', action('Open saved posts', () => done(savedCards)))
        return
      }
      note('The earlier save has not appeared yet. Saving again uses the same request. ',
        action('Check save again', checkSave))
    } catch (err) {
      if (form.isConnected && !disposed) {
        note(err.message, ' ', action('Check save again', checkSave))
      }
    } finally {
      busy(false)
    }
  }

  async function describeConflict() {
    try {
      const [latest, setup] = await getFresh(`/content/posts/${prior.id}`, '/content/setup')
      if (disposed || !form.isConnected || document.querySelector('.signed-out')) return
      savedPreview?.dispose()
      savedPreview = preview(platform, byId.get(picked), latest, setup.files.filter(file => file.brand_id === brand.id))
      savedArea.hidden = false
      savedArea.replaceChildren(el('h2', {}, 'Saved version'), savedPreview,
        el('a', { href: path(latest) }, 'Open saved post'))
    } catch (err) {
      if (!disposed) note(err.message)
    }
  }

  async function upload(row, signal) {
    if (!row.file || row.uploaded) return
    let response
    try {
      response = await fetch(`/api/content/files?${new URLSearchParams({ brand: brand.id })}`, {
        method: 'POST', redirect: 'manual', headers: { 'content-type': row.mime, 'x-client-board': '1' },
        body: row.file, signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
      })
    } catch {
      throw new Error('The upload did not finish. Check the connection before trying again.')
    }
    if (response.status === 401 || response.type === 'opaqueredirect') throw new Error('Sign in again before uploading.')
    const result = await response.json().catch(() => null)
    if (!response.ok || !result?.file?.id) throw new Error(result?.error ?? 'Could not save this file. Check file storage.')
    row.uploaded = result.file.id
    fileMap.set(result.file.id, result.file)
  }

  form.addEventListener('input', change)
  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    if (updating || disposed || document.querySelector('.signed-out')) return
    if (savedCards) {
      done(savedCards)
      return
    }
    if (transfer.signal.aborted) transfer = new AbortController()
    const { signal } = transfer
    const intent = event.submitter?.value === 'review' ? 'review' : 'draft'
    busy(true)
    warnings.hidden = true
    let sent = false
    let payload = recoveryPayload
    try {
      if (!payload) {
        if (!active.size) throw new Error('Choose at least one account.')
        if (frame.validity.badInput || !frame.validity.valid) throw new Error('Choose a cover frame from 0 to 59.999 seconds.')
        const choices = [...active].map(profile => ({ profile, when: timelines.get(profile).value() }))
        const prepared = validatePost(platform, input(), rowsForCurrentInput(), intent === 'review')
        if (prepared.media.length || prepared.options.coverId) {
          note('Checking media…')
          await inspectMedia(platform, prepared, rowsForCurrentInput(), { signal })
          const uploads = [...attachments, ...(cover ? [cover] : [])].filter(row => row.file && !row.uploaded)
          for (const [index, row] of uploads.entries()) {
            signal.throwIfAborted()
            note(`Uploading file ${index + 1} of ${uploads.length}…`)
            await upload(row, signal)
          }
        }
        const values = validatePost(platform, input(), rowsForCurrentInput(), intent === 'review')
        payload = prior ? { ...values, intent, version: prior.version, when: choices[0].when }
          : { ...values, intent, brand: brand.id, platform, choices }
        if (!prior) {
          if (!batch) remember(crypto.randomUUID())
          payload.batch = batch
        }
      }
      signal.throwIfAborted()
      note('Saving…')
      sent = true
      const result = prior ? await patch(`/content/posts/${prior.id}`, payload) : await savePost('/content/posts', payload)
      if (!signal.aborted && form.isConnected) done(prior ? [result] : result)
    } catch (err) {
      if (disposed || signal.aborted) return
      note()
      error(err.message)
      // Open the part the message is about.
      if (!sent && /day and time|offset|local time|future time|time is taken/.test(err.message)) whenBox.open = true
      else if (!sent && optionsBox && extras.left()) optionsBox.open = true
      const uncertain = !err.status || err.status >= 500 || err.status === 200
      if (!prior && sent && uncertain) {
        recoveryPayload = payload
        note('Check whether your earlier save finished, or save again with the same request. ',
          action('Check save', checkSave))
      }
      if (!prior && sent && !uncertain) recoveryPayload = null
      if (prior && sent && (err.status === 409 || uncertain)) {
        note('Your changes are still here. ', action('Show saved version', describeConflict))
      }
    } finally {
      if (!disposed) busy(false)
    }
  })

  const switcher = el('div',{class:'editor-switch'})
  for (const view of ['Write','Preview']) {
    const tab = action(view,()=>{
      form.classList.toggle('view-preview',view==='Preview')
      for (const b of switcher.children) b.setAttribute('aria-pressed', String(b===tab))
    },{'aria-pressed':String(view==='Write')})
    switcher.append(tab)
  }
  const away = prior ? path(prior) : href(query.has('day') || query.has('at') ? 'calendar' : '')
  form.classList.add('editor-page')
  form.setAttribute('aria-label', prior ? `Edit ${rules.name} post` : `Create ${rules.name} post`)
  form.append(
    el('header', { class: 'editor-top' }, el('h1', {}, prior ? 'Edit post' : 'Create post'),
      el('span', { class: 'editor-pill' }, icon(platform), `${rules.name} · ${brand.name}`), switcher,
      el('a', { class: 'editor-close', href: away }, icon('close'), 'Close')),
    el('div', { class: 'editor-layout' }, el('div', { class: 'editor-main' }, warnings, outcome, details, savedArea),
      el('aside', { class: 'editor-preview', 'aria-label': 'Preview' }, el('div', { class: 'editor-preview-top' }, el('h2', {}, 'Preview'), previewLabel, devices), previewArea,
        el('p', { class: 'quiet' }, `Close to how ${rules.name} shows it. Lines can wrap a little differently on each device.`))),
    el('footer', { class: 'editor-submit' }, el('a', { class: 'editor-cancel', href: away }, 'Cancel'), timing, draft, send),
  )
  countOptions()
  count()
  showMedia()
  showAccounts()
  if (batch) queueMicrotask(checkSave)
  return form
}
