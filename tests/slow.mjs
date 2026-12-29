// What the tests for slow connections share: holding a request back, and dragging while one is held.
import { api } from './browser.mjs';

export const title = (page, name) => page.getByRole('heading', { name, level: 1, exact: true }).waitFor();
export const go = (page, address) => page.evaluate((hash) => { location.hash = hash; }, address);
export const comeBack = (page) => page.evaluate(() => dispatchEvent(new Event('focus')));
export const focused = (page) => page.evaluate(() => document.activeElement.id);
export const lead = async (page, id) => (await api(page, 'GET', '/leads')).find((one) => one.id === id);
export const change = async (page, id, changes) => api(page, 'PATCH', `/leads/${id}`, { version: (await lead(page, id)).version, changes });
export const save = (page) => page.getByRole('button', { name: 'Save', exact: true }).click();
// Holds one kind of request until told to let go.
export async function hold(page, url, method) {
  let letGo, got;
  const until = new Promise((done) => { letGo = done; });
  const taken = new Promise((done) => { got = done; });
  await page.route(url, async (route) => {
    if (route.request().method() !== method) { await route.fallback(); return; }
    got();
    await until;
    await route.continue();
  });
  return { taken, letGo: async () => { letGo(); await page.unrouteAll({ behavior: 'wait' }); } };
}
export async function drag(page, name, stage) {
  const card = page.locator('.card', { hasText: name });
  // The board can redraw its cards just before the drag starts, for example after a save. Then find the card again.
  let from;
  for (let tries = 0; !from; tries++) {
    try {
      await card.scrollIntoViewIfNeeded();
      from = await card.boundingBox();
    } catch (error) {
      if (tries === 4 || !/not attached/.test(error.message)) throw error;
    }
  }
  const to = await page.locator(`.column[aria-label="${stage}"]`).boundingBox();
  await page.mouse.move(from.x + 40, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(to.x + 60, from.y + 20, { steps: 8 });
  await page.mouse.up();
}

// A client with one lead still open, and the board showing it.
let made = 0;
export async function clientWithLead(page, name, step = {}) {
  const email = `slow${++made}@example.com`;
  const { id } = await api(page, 'POST', '/leads', { name, email });
  await change(page, id, { stage_id: 'stage-won' });
  const { client_id: client } = await lead(page, id);
  await change(page, id, { stage_id: 'stage-new', ...step });
  await go(page, 'leads');
  await page.reload();
  await page.locator('.card', { hasText: name }).waitFor();
  return { id, client };
}
