import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { api, day, open, skip, startApp, stopApp } from './browser.mjs';
import { comeBack, go } from './slow.mjs';

before(() => startApp({ sql: [`
  INSERT INTO plans (id, account_id, name, active, created_at, updated_at) VALUES ('plan', 'acct-demo', 'Work', 1, 'x', 'x');
  INSERT INTO plan_items (id, account_id, plan_id, name, monthly, position) VALUES ('item', 'acct-demo', 'plan', 'Review', 40, 1);
  INSERT INTO clients (id, account_id, name, plan_id, start_date, end_date, created_at, updated_at) VALUES
    ('full', 'acct-demo', 'Full', 'plan', '${day(0)}', '', 'x', 'x'),
    ('done', 'acct-demo', 'Finished', 'plan', '${day(0)}', '', 'x', 'x'),
    ('part', 'acct-demo', 'Short', 'plan', '${day(-35)}', '${day(1)}', 'x', 'x');
  INSERT INTO months (id, account_id, client_id, number, starts_on, ends_on, kind, plan_name, touched) VALUES
    ('old', 'acct-demo', 'part', 1, '${day(-35)}', '${day(-5)}', 'full', 'Work', 1),
    ('now', 'acct-demo', 'done', 1, '${day(0)}', '${day(30)}', 'full', 'Work', 1);
  INSERT INTO tasks (id, account_id, client_id, month_id, item, name, position, done_on, done_by, created_at, updated_at) VALUES
    ('old', 'acct-demo', 'part', 'old', 'Review', 'Review', 1, '', '', 'x', 'x'),
    ('finished', 'acct-demo', 'done', 'now', 'Review', 'Review', 1, '${day(0)}', 'Staff', 'x', 'x');
  UPDATE leads SET value = 3600.50 WHERE id = 'lead-5';
`] }));
after(stopApp);

const add = (page, stage) => page.getByRole('button', { name: `Add a lead to ${stage}` });
const quick = async page => { await add(page, 'Talking').click(); return page.locator('.new-card input'); };
async function loseReply(page, path) {
  await page.route(`**/api/${path}`, async route => {
    if (route.request().method() !== 'POST') return route.continue();
    await route.fetch();
    await route.abort();
  }, { times: 1 });
}
const failed = page => page.locator('#toast', { hasText: "Couldn't reach" }).waitFor();

test('a lost answer and retry add just one lead, then the same name can be used again', { skip }, async () => {
  const page = await open('owner');
  const input = await quick(page);
  const count = async () => (await api(page, 'GET', '/leads')).filter(l => l.name === 'Twice').length;
  await input.fill('Twice');
  await loseReply(page, 'leads');
  await input.press('Enter');
  await failed(page);
  assert.equal(await count(), 1);
  for (const expected of [1, 2]) {
    assert.equal(await input.inputValue(), 'Twice');
    await input.press('Enter');
    await page.waitForFunction(() => document.querySelector('.new-card input:not([readonly])')?.value === '');
    assert.equal(await count(), expected);
    await input.fill('Twice');
  }
});

for (const [screen, path, kind] of [['leads', 'leads', 'lead'], ['clients', 'clients', 'client'], ['todo', 'to_dos', 'task']]) {
  test(`retry a lost reply from the full ${kind} form`, { skip }, async () => {
    const page = await open('owner', screen);
    await page.locator('.heading').getByRole('button', { name: 'Add ' + kind }).click();
    const dialog = page.locator('dialog[open]');
    await dialog.locator('input').first().fill('Retry form');
    await loseReply(page, path);
    await dialog.locator('[type=submit]').click();
    await failed(page);
    await dialog.locator('[type=submit]').click();
    await dialog.waitFor({ state: 'hidden' });
    const rows = await api(page, 'GET', '/' + path);
    assert.equal((rows.items ?? rows).filter(row => row.name === 'Retry form').length, 1);
  });
}

test('another column, the table and page changes ask before dropping a name', { skip }, async () => {
  const page = await open('owner');
  const name = await quick(page);
  await name.fill('Half');
  const prompts = [];
  page.on('dialog', dialog => { prompts.push(dialog.message()); return prompts.length === 4 ? dialog.accept() : dialog.dismiss(); });
  await add(page, 'New').click();
  assert.equal(prompts.length, 1);
  await page.locator('[data-id=view-table]').click();
  assert.equal(prompts.length, 2);
  await go(page, 'clients');
  await page.waitForURL('**/#leads');
  assert.equal(prompts.length, 3);
  assert.equal(await name.inputValue(), 'Half');
  await go(page, 'clients');
  await page.locator('.screen.clients').waitFor();
  assert.equal(prompts.length, 4);
});

test('a slow, failed save keeps the name through Escape, Close and navigation', { skip }, async () => {
  const page = await open('owner');
  const name = await quick(page);
  await name.fill('Waiting');
  const held = Promise.withResolvers();
  await page.route('**/api/leads', async route => { await held.promise; await route.abort(); }, { times: 1 });
  await name.press('Enter');
  try {
    await name.press('Escape');
    assert.equal(await name.count(), 1);
    await page.locator('.new-card .shut').click();
    await add(page, 'New').click();
    await go(page, 'month');
    await page.waitForURL('**/#leads');
  } finally { held.resolve(); }
  await failed(page);
  assert.equal(await name.inputValue(), 'Waiting');
  assert.equal(await name.isEditable(), true);
  page.once('dialog', dialog => dialog.dismiss());
  await add(page, 'New').click();
  assert.equal(await name.inputValue(), 'Waiting');
});

test('after a refresh Enter still adds in Proposal', { skip }, async () => {
  const page = await open('owner');
  await add(page, 'Proposal').focus();
  await api(page, 'POST', '/leads', { name: 'Refresh marker' });
  await comeBack(page);
  await page.locator('.card', { hasText: 'Refresh marker' }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.closest('.column')?.dataset.stage), 'stage-proposal');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('[data-stage=stage-proposal] input').count(), 1);
});

test('clicking the last visible letters ticks a long task and never removes it', { skip }, async () => {
  const page = await open('owner', 'month');
  await page.locator('#open-full').click();
  const task = page.locator('.kinds li').first();
  const point = await task.evaluate(li => {
    const text = li.querySelector('label span');
    text.textContent = 'W'.repeat(100);
    const range = document.createRange();
    range.selectNodeContents(text);
    const line = range.getClientRects()[0];
    return { x: line.right - 4, y: line.top + line.height / 2, remove: li.querySelector('button').getBoundingClientRect().left };
  });
  assert.ok(point.x < point.remove, 'the text ends before Remove');
  await page.mouse.click(point.x, point.y);
  await task.locator('input:checked').waitFor();
  await task.hover();
  await task.getByRole('button', { name: /Remove/ }).click();
  await task.getByRole('button', { name: /Put back/ }).click();
});

test('unticking changes the group without moving the row or keyboard', { skip }, async () => {
  const page = await open('owner', 'month');
  await page.locator('#open-done').click();
  const order = () => page.locator('.their-month button').allTextContents();
  const before = await order();
  const group = () => page.locator('#open-done').evaluate(button => {
    let heading = button.closest('.their-month');
    while (!heading.matches('.group-name')) heading = heading.previousElementSibling;
    return heading.firstChild.textContent;
  });
  assert.equal(await group(), 'All done');
  const top = () => page.locator('.their-month:has(#open-done)').evaluate(row => row.getBoundingClientRect().top);
  const start = await top();
  await page.locator('#task-finished').uncheck();
  await page.locator('.their-month.on-pace #open-done').waitFor();
  assert.equal(await group(), 'On the way');
  assert.deepEqual(await order(), before);
  assert.equal(await top(), start);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'task-finished');
  await page.keyboard.press('Space');
  await page.locator('.their-month.all-done #open-done').waitFor();
  assert.equal(await group(), 'All done');
});

test('work left from a full month can still put a part month behind', { skip }, async () => {
  const page = await open('owner', 'month');
  await page.locator('.their-month.behind #open-part').waitFor();
  const client = (await api(page, 'GET', '/months')).clients.find(c => c.id === 'part');
  assert.equal(client.month.kind, 'part');
  assert.match(await page.locator('.key p').textContent(), /part month.*earlier/i);
});

test('cards, column totals and History agree on whole dollars and cents', { skip }, async () => {
  const page = await open('owner');
  const column = page.locator('[data-stage=stage-proposal]');
  assert.equal(await column.locator('.worth').textContent(), '$3,600.50');
  assert.equal(await column.locator('.amount').textContent(), '$3,600.50');
  assert.equal(await page.locator('[data-stage=stage-won] .worth').textContent(), '$6,000');
  await api(page, 'PATCH', '/leads/lead-5', { version: 1, changes: { value: 4200.5 } });
  await go(page, 'history');
  await page.getByText('Value: $3,600.50 to $4,200.50').waitFor();
  await api(page, 'PATCH', '/leads/lead-5', { version: 2, changes: { value: 1234567.89 } });
  await go(page, 'leads');
  await column.getByText('$1,234,567.89', { exact: true }).first().waitFor();
  assert.equal(await column.locator('.worth').textContent(), '$1,234,567.89');
});

test('the name placeholder clears 4.5 to 1 in both looks', { skip }, async () => {
  const input = await quick(await open('owner'));
  for (const look of ['light', 'dark']) {
    const contrast = await input.evaluate((node, theme) => {
      document.documentElement.dataset.look = theme;
      function light(color) {
        const [r, g, b] = color.match(/\d+/g).map(n => n / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
        return .2126 * r + .7152 * g + .0722 * b + .05;
      }
      const ink = light(getComputedStyle(node, '::placeholder').color);
      const paper = light(getComputedStyle(node.closest('form')).backgroundColor);
      return Math.max(ink, paper) / Math.min(ink, paper);
    }, look);
    assert.ok(contrast >= 4.5, `${look}: ${contrast}`);
  }
});

for (const screen of ['leads', 'month']) {
  test(`${screen}: the price, date, progress and count fit with either menu width`, { skip }, async () => {
    const page = await open('owner', screen);
    if (screen === 'leads') {
      for (const [value, date] of [[12500.5, day(-12)], [1234567.89, '2020-09-28'], [1234567.89, day(1)]]) {
        await api(page, 'POST', '/leads', { name: 'Wide', source: 'W'.repeat(120), value, next_step_date: date });
      }
      await comeBack(page);
      await page.locator('.card', { hasText: 'Wide' }).nth(2).waitFor();
    } else await page.locator('.pieces i:nth-child(40)').first().waitFor();
    const failures = [];
    for (const width of [390, 760, 761, 1024, 1140, 1280, 1320, 1366, 1440, 1600, 1900, 2000]) {
      await page.setViewportSize({ width, height: 850 });
      for (const folded of [false, true]) {
        const spill = await page.evaluate(closed => {
          document.body.classList.toggle(innerWidth <= 760 ? 'menu-open' : 'no-menu', closed);
          const right = node => node.getBoundingClientRect().right;
          const left = node => node.getBoundingClientRect().left;
          const over = [document.documentElement.scrollWidth - innerWidth];
          for (const facts of document.querySelectorAll('.facts')) {
            over.push(right(facts) - right(facts.closest('.card')));
            for (const part of facts.children) {
              const next = part.nextElementSibling;
              if (next && part.getBoundingClientRect().bottom > next.getBoundingClientRect().top) over.push(right(part) - left(next));
              over.push(right(part) - right(facts));
              if (!part.matches('.source')) over.push(part.scrollWidth - part.clientWidth);
            }
          }
          for (const bar of document.querySelectorAll('.pieces')) {
            over.push(right(bar.lastElementChild) - left(bar.nextElementSibling), right(bar.nextElementSibling) - right(bar.parentNode));
          }
          return Math.max(...over);
        }, folded);
        if (spill > 1) failures.push({ width, folded, spill });
      }
    }
    assert.deepEqual(failures, []);
  });
}

test('if a teammate removes the empty stage, the unfinished name stays available', { skip }, async () => {
  const page = await open('owner');
  const stage = (await api(page, 'POST', '/stages', { name: 'Temporary' })).find(s => s.name === 'Temporary');
  await comeBack(page);
  await add(page, stage.name).click();
  const input = page.locator('.new-card input');
  await input.fill('Keep this');
  await api(page, 'POST', `/stages/${stage.id}/remove`, { was: stage.name });
  await comeBack(page);
  await page.locator(`[data-stage="${stage.id}"]`).waitFor({ state: 'detached' });
  assert.equal(await input.count(), 1);
  assert.equal(await input.inputValue(), 'Keep this');
  await page.getByRole('button', { name: 'More details' }).click();
  assert.equal(await page.locator('#field-name').inputValue(), 'Keep this');
  assert.equal(await page.locator('#field-stage_id').inputValue(), '');
});

test('More details keeps the draft warning across a page change', { skip }, async () => {
  const page = await open('owner');
  await (await quick(page)).fill('In progress');
  await page.getByRole('button', { name: 'More details' }).click();
  let warned = false;
  page.once('dialog', dialog => { warned = true; return dialog.dismiss(); });
  await go(page, 'clients');
  await page.waitForFunction(() => location.hash === '#leads' || document.querySelector('.screen.clients'));
  assert.ok(warned);
  assert.equal(await page.locator('dialog[open] #field-name').inputValue(), 'In progress');
  assert.equal(new URL(page.url()).hash, '#leads');
});

test('a retry of a completed task after midnight keeps its original date', { skip }, async () => {
  const page = await open('owner');
  const [first, retry] = await page.evaluate(async dates => {
    const body = JSON.stringify({ name: 'Finished yesterday', status: 'Done', request: crypto.randomUUID() });
    const results = [];
    for (const date of dates) {
      const response = await fetch('/api/to_dos', { method: 'POST', body, headers: { 'x-client-board': '1', 'x-today': date } });
      results.push(await response.json());
    }
    return results;
  }, [-1, 0].map(offset => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10)));
  assert.ok(first.id);
  assert.deepEqual(retry, first);
});

test('canceling Back in More details keeps the previous page in browser history', { skip }, async () => {
  const page = await open('owner', 'month');
  await go(page, 'clients');
  await page.locator('.screen.clients h1').waitFor();
  await go(page, 'leads');
  await (await quick(page)).fill('Keep the previous page');
  await page.getByRole('button', { name: 'More details' }).click();
  page.once('dialog', dialog => dialog.dismiss());
  await page.goBack();
  await page.waitForURL('**/#leads');
  assert.equal(await page.locator('dialog[open] #field-name').inputValue(), 'Keep the previous page');
  page.once('dialog', dialog => dialog.accept());
  await page.goBack();
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  assert.equal(new URL(page.url()).hash, '#clients');
});
