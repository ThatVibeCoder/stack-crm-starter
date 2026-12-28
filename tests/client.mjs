// What the tests for one client's page share.
import assert from 'node:assert/strict';
import { api } from './browser.mjs';

export const title = (page, name) => page.getByRole('heading', { name, level: 1, exact: true }).waitFor();
export const planned = (page) => page.locator('.next-up li').evaluateAll((all) => all.map((li) => [li.querySelector('strong').textContent, li.querySelector('.when').textContent]));
export const edit = (page) => page.getByRole('button', { name: 'Edit', exact: true }).click();
export const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
export const go = (page, address) => page.evaluate((hash) => { location.hash = hash; }, address);
export const comeBack = (page) => page.evaluate(() => dispatchEvent(new Event('focus')));
export const patch = async (page, table, id, changes) => {
  const { version } = (await api(page, 'GET', `/${table}`)).find((one) => one.id === id);
  return api(page, 'PATCH', `/${table}/${id}`, { version, changes });
};
// A lead that was won, which makes a client and links the two.
export async function won(page, name, more = {}) {
  const lead = await api(page, 'POST', '/leads', { name, ...more });
  await patch(page, 'leads', lead.id, { stage: 'Won' });
  const saved = (await api(page, 'GET', '/leads')).find((one) => one.id === lead.id);
  assert.ok(saved.client_id, 'winning a lead links a client');
  return { lead: saved, id: saved.client_id };
}
