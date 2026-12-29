// Right after publishing, a page can get new and old files together. It must open by itself, or say what to do.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { base, newWindow, open, skip, startApp, stopApp } from './browser.mjs';

before(startApp);
after(stopApp);

// The first `times` answers for one file are what an older version of the app had there.
async function mixed(file, times, answer) {
  const page = await newWindow();
  await page.goto(`${base}/made-up-login?as=owner`);
  await page.locator('h1').waitFor();
  let asked = 0;
  await page.route(`**/${file}`, (route) => (asked++ < times ? route.fulfill(answer) : route.continue()));
  await page.goto(`${base}/?fresh=1#dashboard`);
  return { page, asked: () => asked };
}
const OLD = { contentType: 'text/javascript', body: 'export function historyScreen() {}\nexport function reload() {}\nexport function historyList() {}' };

test('an old file among the new ones: the page opens by itself', { skip }, async () => {
  const { page, asked } = await mixed('history.js', 1, OLD);
  await page.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor();
  assert.equal(asked(), 2);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('start-tries')), null, 'the next time starts counting from zero');
});

test('a file that is not there yet: the page opens by itself', { skip }, async () => {
  const { page } = await mixed('dashboard.js', 1, { status: 404, body: '' });
  await page.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor();
});

test('it keeps failing: it stops after three more tries and says what to do', { skip }, async () => {
  const { page, asked } = await mixed('history.js', 4, OLD);
  await page.getByText("The app couldn't start.").waitFor({ timeout: 30_000 });
  assert.equal(asked(), 4);
  await new Promise((resolve) => setTimeout(resolve, 3000));
  assert.equal(asked(), 4, 'no more reloading by itself');
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor();
});

test('an error once the app is open never reloads the page', { skip }, async () => {
  const page = await open('owner', 'dashboard');
  await page.evaluate(() => { window.stillHere = true; setTimeout(() => { throw new Error('made up'); }, 0); });
  await new Promise((resolve) => setTimeout(resolve, 3000));
  assert.equal(await page.evaluate(() => window.stillHere), true);
});

test('neither file arrives: there is still a link to try again', { skip }, async () => {
  const page = await newWindow();
  await page.goto(`${base}/made-up-login?as=owner`);
  await page.locator('h1').waitFor();
  let broken = true;
  for (const file of ['start-check.js', 'app.js']) await page.route(`**/${file}`, (route) => (broken ? route.abort() : route.continue()));
  await page.goto(`${base}/?fresh=2#dashboard`);
  const link = page.getByRole('link', { name: 'Try again' });
  assert.equal(await link.isVisible(), false, 'not shown while the app may still be opening');
  await link.waitFor();
  broken = false;
  await link.click();
  await page.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor();
});

test('the helper never answers: the page still shows, with the link', { skip }, async () => {
  const page = await newWindow();
  await page.goto(`${base}/made-up-login?as=owner`);
  await page.locator('h1').waitFor();
  await page.route('**/start-check.js', () => {}); // held forever
  await page.goto(`${base}/?fresh=4#dashboard`, { waitUntil: 'commit' });
  await page.getByRole('link', { name: 'Try again' }).waitFor();
});

test('nowhere to count the tries: it never reloads by itself', { skip }, async () => {
  const page = await newWindow();
  await page.goto(`${base}/made-up-login?as=owner`);
  await page.locator('h1').waitFor();
  await page.addInitScript(() => { Storage.prototype.setItem = () => { throw new Error('full'); }; });
  let asked = 0;
  await page.route('**/history.js', (route) => { asked++; return route.fulfill(OLD); });
  await page.goto(`${base}/?fresh=3#dashboard`);
  await page.getByText("The app couldn't start.").waitFor();
  await new Promise((resolve) => setTimeout(resolve, 3000));
  assert.equal(asked, 1);
});

test('the internet drops while it waits: it says so, and stays on our page', { skip }, async () => {
  const { page } = await mixed('history.js', 1, OLD);
  await page.context().setOffline(true);
  await page.getByText("You're offline").waitFor();
  await page.getByRole('button', { name: 'Try again' }).click(); // still offline: our page stays
  await page.getByText("You're offline").waitFor();
  await page.context().setOffline(false);
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor();
});
