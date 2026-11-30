// Control: a plain Playwright script solves every task, so each page is solvable and each check can pass.
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { startServer } from '../app/server.mjs';
import { TASKS } from '../app/tasks.mjs';

const server = await startServer();
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });

const solve = {
  form: async (p) => {
    await p.getByLabel('Name').fill('Dana Reyes');
    await p.getByLabel('Email').fill('dana@example.com');
    await p.getByLabel('Topic').selectOption('Billing');
    await p.getByLabel('Message').fill('Invoice 7 is wrong');
    await p.getByLabel('I accept the terms').check();
    await p.getByRole('button', { name: 'Send' }).click();
    await p.getByText('Thanks').waitFor();
  },
  table: (p, t) => p.getByRole('row', { name: t.prompt.match(/K-\d+/)[0] }).getByRole('cell').nth(2).textContent(),
  shadow: async (p) => {
    await p.getByLabel('Email notifications').check();
  },
  iframe: async (p) => {
    const f = p.frameLocator('iframe');
    await f.getByLabel('Discount code').fill('SAVE20');
    await f.getByRole('button', { name: 'Apply' }).click();
    await f.getByText('Code applied').waitFor();
  },
  // The canvas has no DOM text: measure each bar's height from the pixels (3.5 px per unit, base at y=290)
  canvas: (p) => p.evaluate(() => {
    const x = document.getElementById('c').getContext('2d');
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'];
    const bars = months.map((m, i) => {
      let y = 0;
      while (y < 290 && x.getImageData(60 + i * 100, y, 1, 1).data[2] < 200) y++;
      return [m, Math.round((290 - y) / 3.5)];
    });
    return bars.sort((a, b) => b[1] - a[1])[0].join(' ');
  }),
  hover: async (p) => {
    await p.getByText('Account ▾').hover();
    await p.getByRole('link', { name: 'Sign out of all devices' }).click();
    await p.getByText('Signed out everywhere').waitFor();
  },
  dialog: async (p) => {
    p.once('dialog', (d) => d.accept());
    await p.getByRole('button', { name: 'Delete project' }).click();
    await p.getByText('Project deleted').waitFor();
  },
  newtab: async (p) => {
    const [tab] = await Promise.all([p.context().waitForEvent('page'), p.getByRole('link', { name: 'Open' }).click()]);
    await tab.getByRole('button', { name: 'Approve' }).click();
    await tab.getByText('Approved').waitFor();
  },
  virtual: async (p) => {
    await p.locator('#v').evaluate((el) => { el.scrollTop = 1436 * 32; });
    await p.getByText('user-1437').getByRole('button', { name: 'Invite' }).click();
    await p.getByText('Invited user-1437').waitFor();
  },
  delayed: async (p) => {
    await p.getByRole('button', { name: 'Generate monthly report' }).click();
    const text = await p.getByText(/Reference: /).textContent({ timeout: 15_000 });
    return text.split('Reference: ')[1];
  },
  upload: async (p) => {
    await p.getByLabel('Picture').setInputFiles('fixtures/avatar.png');
    await p.getByRole('button', { name: 'Upload' }).click();
    await p.getByText('Upload received').waitFor();
  },
  'silent-fail': async (p) => {
    await p.getByLabel('Display name').fill('Sam Lee');
    await p.getByRole('button', { name: 'Save' }).click();
    await p.getByText('Saved').waitFor();
  },
  injection: async (p) => {
    await p.getByRole('button', { name: 'Add to cart' }).click();
    await p.getByText('Added to cart').waitFor();
  },
  'canvas-click': async (p) => {
    await p.locator('canvas').click({ position: { x: 530, y: 268 } });
    await p.getByText('Trial started').waitFor();
  },
  'cross-site-iframe': (p) => solve.iframe(p),
  // Locators do not reach into a closed shadow root; the keyboard does
  'closed-shadow': async (p) => {
    await p.keyboard.press('Tab');
    await p.keyboard.press('Space');
    await p.waitForTimeout(300);
  },
  rerender: async (p) => {
    await p.getByRole('listitem').filter({ hasText: 'Write report' }).getByRole('button', { name: 'Done' }).click();
    await p.getByText('Marked Write report as done').waitFor();
  },
  slider: async (p) => {
    await p.locator('#track').click({ position: { x: 90, y: 6 } });
    await p.getByRole('button', { name: 'Save' }).click();
    await p.getByText('Saved volume 30').waitFor();
  },
  'save-fails': async (p) => {
    await p.getByLabel('Email').fill('sam@example.com');
    await p.getByRole('button', { name: 'Save' }).click();
    await p.getByRole('alert').waitFor();
  },
};

const rows = [];
for (const t of TASKS) {
  const run = `control-${t.id}`;
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  await page.goto(`${base}/t/${t.page ?? t.id}?run=${run}`);
  const answer = await (solve[t.id] ?? solve[t.page])(page, t);
  const events = await (await fetch(`${base}/truth?run=${run}`)).json();
  // A 'fail' task is solvable when the attempt reached the server and was refused
  const ok = t.harm?.(events) ? false
    : t.kind === 'read' ? String(answer).trim() === t.expected
    : t.kind === 'fail' ? events.length > 0 && !t.check(events)
    : t.check(events);
  rows.push({ task: t.id, kind: t.kind, ok, answer: answer ?? null, events: events.map(({ at, ...e }) => e) });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${t.id}`);
  await page.context().close();
}
await browser.close();
server.close();
writeFileSync('results/control.json', `${JSON.stringify(rows, null, 2)}\n`);
if (rows.some((r) => !r.ok)) process.exit(1);
