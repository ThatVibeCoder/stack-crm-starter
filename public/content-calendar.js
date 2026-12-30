import { deliveryLabel } from './content-service.js';
import { addDays, clockLabel, instants, isOpening, local, openings, zoneLabel } from './content-rules.js';
import { button, el, toast } from './ui.js';

const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const dayLabel = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', year: 'numeric', weekday: 'long', month: 'short', day: 'numeric' });
const monthLabel = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const date = (day) => new Date(day + 'T00:00:00.000Z');
const monday = day => addDays(day, -((date(day).getUTCDay() + 6) % 7));
const monthStep = (month, step) => {
  const next = date(month + '-01');
  next.setUTCMonth(next.getUTCMonth() + step);
  return next.toISOString().slice(0, 7);
};
const timeOf = (post) => post.posted_at ?? post.slot_at ?? post.proposed_at;
const validMonth = (month) => /^[1-9][0-9]{3}-(0[1-9]|1[0-2])$/.test(month ?? '') && !month.startsWith('9999-');
const validDay = (day) => validMonth(day?.slice(0, 7)) && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
  !Number.isNaN(+date(day)) && date(day).toISOString().slice(0, 10) === day;
const undoByBrand = new Map();

export function calendar(ctx) {
  const { brand, profiles, posts, query, href, now } = ctx;
  const zone = brand.zone;
  const today = local(now, zone).day;
  const requestedDay = query.get('day');
  const selectedDay = validDay(requestedDay) ? requestedDay : '';
  const requestedMonth = query.get('month');
  const month = selectedDay ? selectedDay.slice(0, 7) : validMonth(requestedMonth) ? requestedMonth : today.slice(0, 7);
  const filter = ['scheduled', 'posted', 'attention'].includes(query.get('filter')) ? query.get('filter') : '';
  const requestedMode = query.get('mode');
  const compact = matchMedia('(max-width: 760px)').matches;
  const inMonth = compact && requestedMode === 'month' && !filter;
  const list = Boolean((selectedDay && !inMonth) || filter || requestedMode === 'list' ||
    (!requestedMode && compact));
  const mode = list ? 'list' : 'month';
  const first = month + '-01';
  const next = monthStep(month, 1) + '-01';
  // Month always shows the whole month. A list starts at today, with the days before it one click away.
  const fromToday = list && !selectedDay && !filter && !validMonth(requestedMonth);
  // The grid draws complete weeks. Use those very same bounds for cards and openings.
  // Lists stay within the requested day or month. The end is exclusive.
  const single = selectedDay && list;
  const startDay = single ? selectedDay : fromToday ? today : first;
  const start = list ? startDay : monday(startDay);
  const end = !list ? monday(addDays(next, 6)) : single ? addDays(selectedDay, 1) : next;
  const days = (date(end) - date(start)) / 86_400_000;
  const profileMap = new Map(profiles.map((profile) => [profile.id, profile]));
  const rulesFor = (profile) => typeof profile.weekly === 'string' ? JSON.parse(profile.weekly) : profile.weekly ?? [];
  const scope = brand.id + ':' + ctx.platform;
  ctx.rememberMove = (post, updated) => {
    if (post.slot_at !== updated.slot_at) undoByBrand.set(scope, { post: updated, before: post.slot_at, source: post.time_source });
  };
  const calendarLink = (params) => href('calendar', params);
  const dayLink = (day) => calendarLink({ month: day.slice(0, 7), mode: compact && !list ? 'month' : 'list', day });
  const create = (day, profile, at) => href('new', {
    ...(day && { day }), ...(profile && { profile }), ...(at && { at }),
  });
  const link = (label, target, className, extra) => el('a', { href: target, class: className, ...extra }, label);

  const slots = new Map();
  const unplaced = [];
  function put(day, entry) {
    if (!slots.has(day)) slots.set(day, []);
    slots.get(day).push(entry);
  }
  for (const post of posts) {
    if (filter && !ctx.matches(post, filter)) continue;
    const utc = timeOf(post);
    if (!utc) {
      unplaced.push(post);
      continue;
    }
    const { day } = local(utc, zone);
    if (filter || (day >= start && day < end)) put(day, { utc, post });
  }
  if (!filter) {
    for (const profile of profiles) {
      const busy = posts.filter((post) => post.profile_id === profile.id && post.slot_at).map((post) => post.slot_at);
      const weekly = rulesFor(profile);
      for (const utc of openings(weekly, zone, now, busy, start, days)) {
        put(local(utc, zone).day, { utc, profile });
      }
    }
  }
  for (const entries of slots.values()) entries.sort((left, right) => left.utc.localeCompare(right.utc));

  let dragging;
  let saving = false;
  let target;
  const canMove = (post) => !post.delivery && !post.restored && ctx.owner && post.state === 'scheduled' && post.slot_at && profileMap.has(post.profile_id);
  const when = (utc, source, profile) => ({ ...local(utc, zone), utc, source, ruleVersion: profile.rule_version });
  function clearDrag() {
    dragging = null;
    ctx.dragging = saving;
    target?.classList.remove('cc-drop-ready');
    target = null;
  }
  async function move(post, utc, source) {
    if (saving || utc === post.slot_at) return;
    if (utc <= now) throw new Error('Choose a future time.');
    if (posts.some((other) => other.id !== post.id && other.profile_id === post.profile_id && other.slot_at === utc)) {
      throw new Error('That account already has a post at this time.');
    }
    const profile = profileMap.get(post.profile_id);
    saving = true;
    ctx.dragging = true;
    try {
      await ctx.move(post, when(utc, source, profile));
    } finally {
      saving = false;
      clearDrag();
    }
    try { await ctx.refresh(); } catch { toast('Moved. Refresh the calendar to see the new time.', true); }
  }
  function dropOn(day, opening) {
    return {
      ondragover(event) {
        if (!dragging) return;
        // An opening belongs to one account. The day cell is a separate target.
        event.stopPropagation();
        if (opening && opening.profile.id !== dragging.profile_id) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        const here = event.currentTarget;
        if (target !== here) {
          target?.classList.remove('cc-drop-ready');
          target = here;
          here.classList.add('cc-drop-ready');
        }
      },
      ondragleave(event) {
        if (target === event.currentTarget && !target.contains(event.relatedTarget)) {
          target.classList.remove('cc-drop-ready');
          target = null;
        }
      },
      async ondrop(event) {
        if (!dragging) return;
        event.preventDefault();
        event.stopPropagation();
        const post = dragging;
        clearDrag();
        try {
          if (opening && opening.profile.id !== post.profile_id) throw new Error('Choose an opening for the same account.');
          let utc = opening?.utc;
          if (!utc) {
            const { time, offset } = local(post.slot_at, zone);
            const allowed = instants(day, time, zone);
            utc = allowed.length === 1 ? allowed[0] : allowed.find((one) => local(one, zone).offset === offset);
            if (!utc) throw new Error('Use Move to choose a time on this day because the clocks change.');
          }
          await move(post, utc, opening ? 'weekly' : 'custom');
        } catch (error) { toast(error.message, true); }
      },
    };
  }
  function postItem(post, utc) {
    const profile = profileMap.get(post.profile_id);
    const movable = canMove(post);
    const state = deliveryLabel(post,now) || (post.state === 'scheduled' && post.slot_at <= now ? 'Missed' :
      { scheduled: 'By hand', review: 'In review', rejected: 'Rejected', draft: 'Draft', posted: 'Posted' }[post.state]);
    return el('div', {
      class: 'cc-calendar-post', 'data-id': post.id, draggable: Boolean(movable),
      ondragstart: (event) => {
        if (!movable || saving) return event.preventDefault();
        dragging = post;
        ctx.dragging = true;
        event.dataTransfer.setData('text/plain', post.id);
        event.dataTransfer.effectAllowed = 'move';
      },
      ondragend: clearDrag,
    },
    el('a', { class: 'cc-calendar-card-link', draggable:'false', href: href('post/' + post.id) },
      ctx.thumb(post),
      el('span', { class: 'cc-calendar-card-text' },
        el('span', {}, utc && el('time', { dateTime: utc }, clockLabel(local(utc, zone).time)), profile && ' @' + profile.handle),
        el('strong', {}, post.options?.title || post.caption || 'Open post'),
        el('small', { class: 'quiet' }, state))),
    movable && button('Move', () => ctx.openMove(post), 'cc-calendar-move'));
  }
  function entryRow(day, entry) {
    if (entry.post) return postItem(entry.post, entry.utc);
    const { profile, utc } = entry;
    const clock = clockLabel(local(utc, zone).time);
    return link('Open ' + clock + ' @' + profile.handle, create(day, profile.id, utc), 'cc-calendar-opening', {
      title: 'Create for @' + profile.handle + ' at ' + clock,
      ...dropOn(day, entry),
    });
  }
  const previous = undoByBrand.get(scope);
  const undo = previous && posts.some(p=>p.id===previous.post.id && p.version===previous.post.version) && previous;
  const undoBar = ctx.owner && undo && el('div', { class: 'cc-calendar-undo', role: 'status' },
    el('span', {}, 'Post moved.'), button('Undo', async () => {
      if (undoByBrand.get(scope) !== undo) return;
      const profile = profileMap.get(undo.post.profile_id);
      if (!profile) throw new Error('Open the account’s calendar to undo this move.');
      const weekly = undo.source === 'weekly' && isOpening(rulesFor(profile), zone, now, [], undo.before);
      await ctx.move(undo.post, when(undo.before, weekly ? 'weekly' : 'custom', profile), true);
      undoByBrand.delete(scope);
      try { await ctx.refresh(); } catch { toast('Move undone. Refresh the calendar to see the original time.', true); }
    }));

  // The list of this month starts at today however you get to it.
  const go = (to) => calendarLink({ month: list && today.startsWith(to) ? '' : to, mode });
  const toolbar = el('div', { class: 'cc-calendar-toolbar' },
    el('div', { class: 'cc-calendar-nav' },
      link('‹', go(monthStep(month, -1)), 'cc-calendar-arrow', { 'aria-label': 'Previous month' }),
      el('strong', {}, monthLabel.format(date(first))),
      link('›', go(monthStep(month, 1)), 'cc-calendar-arrow', { 'aria-label': 'Next month' }),
      link('Today', calendarLink({ mode }), 'cc-calendar-button'),
      fromToday && today > first &&
        link('Show earlier', calendarLink({ month, mode }), 'cc-calendar-button')),
    el('div', { class: 'cc-calendar-nav' },
      link('Month', calendarLink({ month: fromToday ? '' : month, mode: 'month' }), 'cc-calendar-button', { 'aria-current': !list ? 'page' : null }),
      link('List', calendarLink({ month: today.startsWith(month) ? '' : month, mode: 'list' }), 'cc-calendar-button', { 'aria-current': list ? 'page' : null }),
      profiles.length > 0 && link('+ Create', create(selectedDay), 'cc-calendar-button cc-calendar-create')));

  function monthGrid() {
    const cells = [];
    for (let day = start; day < end; day = addDays(day, 1)) {
      const entries = slots.get(day) ?? [];
      const outside = !day.startsWith(month);
      const visible = entries.filter((entry, index) => index < 3 || entry.post?.slot_at);
      cells.push(el('section', { class: 'cc-calendar-day' + (outside ? ' cc-calendar-outside' : ''), 'aria-label': dayLabel.format(date(day)), ...dropOn(day) },
        el('div', { class: 'cc-calendar-day-head' },
          link(String(Number(day.slice(-2))), dayLink(day), 'cc-calendar-day-number', { 'aria-current': day === today ? 'date' : null }),
          profiles.length > 0 && link('+', create(day), 'cc-calendar-plus', { 'aria-label': 'Create on ' + dayLabel.format(date(day)) })),
        link(entries.length ? String(entries.length) : '+',entries.length ? dayLink(day) : create(day),'cc-calendar-count',{'aria-label':entries.length ? dayLabel.format(date(day))+', '+entries.length+' items' : 'Create for '+dayLabel.format(date(day))}),
        visible.map((entry) => entryRow(day, entry)),
        entries.length > visible.length && link((entries.length - visible.length) + ' more', dayLink(day), 'cc-calendar-more')));
    }
    return el('div', { class: 'cc-calendar-overflow', tabIndex: 0, 'aria-label': 'Month calendar' },
      el('div', { class: 'cc-calendar-grid' },
        weekdays.map((weekday) => el('div', { class: 'cc-calendar-weekday' }, weekday)), cells));
  }

  const listTitle = { scheduled: 'Scheduled', posted: 'Posted', attention: 'Needs attention' }[filter] ||
    (selectedDay && dayLabel.format(date(selectedDay)));
  if (list && fromToday && !slots.has(today)) slots.set(today, []);
  const groups = [...slots].sort(([left], [right]) => left.localeCompare(right));
  const showUnplaced = !selectedDay && unplaced.length > 0 && (!filter || filter === 'attention');
  const listView = () => el('div', { class: 'cc-calendar-list' },
    listTitle && el('h2', {}, listTitle),
    groups.map(([day, entries]) => el('section', { class: 'cc-calendar-group', ...dropOn(day) },
      el('h3', {}, day === today && 'Today · ', dayLabel.format(date(day))),
      !entries.length && link('Create on this day', create(day)),
      entries.map((entry) => entryRow(day, entry)))),
    showUnplaced && el('section', { class: 'cc-calendar-group' },
      el('h3', {}, 'No date chosen'), unplaced.map((post) => postItem(post))),
    !groups.length && !showUnplaced && el('p', { class: 'quiet' }, 'Nothing on the calendar here yet. ', link('Create a post',create(selectedDay))));
  const focusDay = selectedDay || (today.startsWith(month) ? today : first);
  const times = ctx.owner && !filter && profiles.length > 0 && profiles.every((profile) => !rulesFor(profile).length) &&
    link('Add posting times', '#settings/times', 'cc-calendar-times');
  if (inMonth && selectedDay) requestAnimationFrame(()=>toolbar.parentElement?.querySelector('.cc-calendar-mobile')?.scrollIntoView({block:'nearest'}));
  return el('div', { class: 'cc-calendar' }, toolbar, el('p', { class: 'cc-calendar-zone quiet' }, zoneLabel(zone), times), undoBar,
    list ? listView() : monthGrid(),
    !list && el('div',{class:'cc-calendar-mobile'},
      el('section',{class:'cc-calendar-group'},el('h3',{},dayLabel.format(date(focusDay))),
        (slots.get(focusDay) || []).map(entry=>entryRow(focusDay,entry)),
        link('Create on this day',create(focusDay),'cc-calendar-button'))));
}
