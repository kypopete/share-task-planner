import { test, expect, type Browser, type BrowserContext, type Page, type Locator } from '@playwright/test';

// Swipe, drag-to-reorder, undo, untick-all, activity feed, shared reminders and the sync pill —
// always with two people so every change is checked on the *other* phone too.
const MODE = process.env.VITE_BACKEND || 'fake';
const SHOTS = 'test-results/screens';
const run = Date.now().toString(36).slice(-5);
const PASS = 'hunter22';

let shared: BrowserContext | null = null;
async function phone(browser: Browser): Promise<Page> {
  const page = MODE === 'fake'
    ? await (shared ??= await browser.newContext(test.info().project.use)).newPage()
    : await (await browser.newContext(test.info().project.use)).newPage();
  page.on('console', (m) => { if (m.type() === 'error') console.log(`[browser error] ${m.text()}`); });
  return page;
}
const shot = (p: Page, n: string) => p.screenshot({ path: `${SHOTS}/${n}.png`, animations: 'disabled' });
const item = (p: Page, t: string) => p.locator(`[data-testid="item"][data-text="${t}"]`);
const card = (p: Page, n: string) => p.locator(`[data-testid="list-card"][data-name="${n}"]`);
const texts = (p: Page, section: 'todo' | 'done') => p.getByTestId(section).locator('[data-testid="item"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-text')));

async function signUp(p: Page, user: string) {
  await p.goto('/');
  await p.getByTestId('tab-signup').click();
  await p.getByTestId('username').fill(user);
  await p.getByTestId('password').fill(PASS);
  await p.getByTestId('auth-submit').click();
}

/** Horizontal drag with the mouse (pointer events), like a finger swipe. */
const centre = async (row: Locator) => { await row.evaluate((el) => el.scrollIntoView({ block: 'center' })); await row.page().waitForTimeout(100); };
async function swipe(p: Page, row: Locator, dx: number, scroll = true) {
  if (scroll) await centre(row);
  const b = (await row.boundingBox())!;
  const y = b.y + b.height / 2, x = b.x + b.width / 2;
  await p.mouse.move(x, y);
  await p.mouse.down();
  for (let i = 1; i <= 10; i++) await p.mouse.move(x + (dx * i) / 10, y + 1);
  await p.mouse.up();
}

/** Press and hold, then drag vertically to the target row's position. */
async function longPressDrag(p: Page, row: Locator, target: Locator) {
  await centre(row);
  const a = (await row.boundingBox())!, t = (await target.boundingBox())!;
  const x = a.x + 30, y = a.y + a.height / 2, ty = t.y + t.height / 2 + (t.y > a.y ? 6 : -6);
  await p.mouse.move(x, y);
  await p.mouse.down();
  await p.waitForTimeout(500);
  for (let i = 1; i <= 12; i++) await p.mouse.move(x, y + ((ty - y) * i) / 12);
  await p.mouse.up();
}

/** Press and hold, then drag onto the bin (the + button turns into it). */
async function dragToBin(p: Page, row: Locator) {
  await centre(row);
  const a = (await row.boundingBox())!;
  const x = a.x + 40, y = a.y + a.height / 2;
  await p.mouse.move(x, y);
  await p.mouse.down();
  await p.waitForTimeout(500);
  await expect(p.getByTestId('fab')).toHaveClass(/bin/);
  const f = (await p.getByTestId('fab').boundingBox())!;
  const fx = f.x + f.width / 2, fy = f.y + f.height / 2;
  for (let i = 1; i <= 14; i++) await p.mouse.move(x + ((fx - x) * i) / 14, y + ((fy - y) * i) / 14);
  await expect(p.getByTestId('fab')).toHaveClass(/over/);
  await shot(p, '24-drag-to-bin');
  await p.mouse.up();
  await expect(p.getByTestId('fab')).not.toHaveClass(/bin/);
}

test('swipe, reorder, undo, untick all, activity and reminders across two phones', async ({ browser }) => {
  const PETE = `pf_${run}`, SAM = `sf_${run}`;
  const pete = await phone(browser);
  const sam = await phone(browser);

  await signUp(pete, PETE);
  await pete.getByTestId('create-space').click();
  await expect(pete.getByRole('heading', { name: 'Lists' })).toBeVisible();
  await expect(pete.getByTestId('live')).toHaveText('Live');
  await pete.getByTestId('nav-people').click();
  await pete.getByTestId('invite-show').click();
  const code = (await pete.getByTestId('invite-code').innerText()).trim();
  await signUp(sam, SAM);
  await sam.getByTestId('join-code').fill(code);
  await sam.getByTestId('join-space').click();
  await expect(sam.getByRole('heading', { name: 'Lists' })).toBeVisible();

  // ── Pete builds a packing list ──
  await pete.getByTestId('nav-home').click();
  await pete.getByTestId('fab').click();
  await pete.getByTestId('new-list-name').fill('Packing');
  await pete.getByTestId('create-list').click();
  for (const t of ['Passports', 'Chargers', 'Sun cream', 'Snacks']) {
    await pete.getByTestId('add-input').fill(t);
    await pete.getByTestId('add-input').press('Enter');
  }
  await expect(pete.getByTestId('todo').locator('[data-testid="item"]')).toHaveCount(4);

  // ── Swipe right ticks; Sam sees it ──
  await swipe(pete, item(pete, 'Chargers'), 160);
  await expect(pete.getByTestId('done')).toContainText('Chargers');
  await card(sam, 'Packing').click();
  await expect(sam.getByTestId('done')).toContainText(`Chargers✓ ${PETE}`);

  // ── A small swipe does nothing ──
  await swipe(pete, item(pete, 'Snacks'), 40);
  await expect(item(pete, 'Snacks')).toBeVisible();
  await expect(pete.getByTestId('todo')).toContainText('Snacks');

  // ── Swipe left deletes, Undo brings it back (on both phones) ──
  await swipe(sam, item(sam, 'Sun cream'), -160);
  await expect(item(sam, 'Sun cream')).toHaveCount(0);
  await expect(item(pete, 'Sun cream')).toHaveCount(0);
  await expect(sam.getByTestId('undo-bar')).toContainText('Deleted “Sun cream”');
  await shot(sam, '20-undo-bar');
  await sam.getByTestId('undo').click();
  await expect(item(pete, 'Sun cream')).toBeVisible();
  await expect(item(sam, 'Sun cream')).toBeVisible();

  // ── Tick then delete straight away: the delayed save must not hit the deleted item ──
  await pete.getByTestId('add-input').fill('Gum');
  await pete.getByTestId('add-input').press('Enter');
  await centre(item(pete, 'Gum')); // scroll first: the swipe must land within the tick's 0.7s delay
  await item(pete, 'Gum').getByTestId('check').click();
  await swipe(pete, item(pete, 'Gum'), -160, false);
  await expect(item(sam, 'Gum')).toHaveCount(0);
  await pete.waitForTimeout(1200);
  await expect(pete.getByTestId('toast')).toHaveCount(0);

  // ── Press-and-hold drag: move Snacks to the top; Sam sees the new order ──
  expect(await texts(pete, 'todo')).toEqual(['Passports', 'Sun cream', 'Snacks']);
  await longPressDrag(pete, item(pete, 'Snacks'), item(pete, 'Passports'));
  await expect.poll(() => texts(pete, 'todo')).toEqual(['Snacks', 'Passports', 'Sun cream']);
  await expect.poll(() => texts(sam, 'todo')).toEqual(['Snacks', 'Passports', 'Sun cream']);

  // ── Shared reminder: Pete sets one, Sam's phone shows it ──
  await item(pete, 'Passports').getByTestId('item-bell').click(); // no need to edit the item first
  await expect(pete.getByTestId('reminder-option').first()).toBeVisible();
  await shot(pete, '21-reminder-sheet');
  await pete.getByTestId('reminder-option').filter({ hasText: 'Tomorrow morning' }).click();
  await expect(item(pete, 'Passports').getByTestId('reminder-chip')).toContainText('Tomorrow 09:00');
  await expect(item(sam, 'Passports').getByTestId('reminder-chip')).toContainText('Tomorrow 09:00');
  // ticking it clears the reminder
  await item(sam, 'Passports').getByTestId('check').click();
  await expect(item(pete, 'Passports').getByTestId('reminder-chip')).toHaveCount(0);

  // ── Untick everything (reuse the list) ──
  await pete.getByTestId('list-menu').click();
  await pete.getByTestId('menu-uncheck').click();
  await expect(pete.getByTestId('done')).toHaveCount(0);
  await expect(sam.getByTestId('todo').locator('[data-testid="item"]')).toHaveCount(4);

  // ── Clear completed + undo ──
  await item(sam, 'Snacks').getByTestId('check').click();
  await item(sam, 'Chargers').getByTestId('check').click();
  await sam.getByTestId('list-menu').click();
  await sam.getByTestId('menu-clear').click();
  await expect(sam.getByTestId('undo-bar')).toContainText('Cleared 2 completed');
  await expect(pete.getByTestId('item')).toHaveCount(2);
  await sam.getByTestId('undo').click();
  await expect(pete.getByTestId('item')).toHaveCount(4);

  // ── Delete the whole list + undo ──
  await pete.getByTestId('list-menu').click();
  await pete.getByTestId('menu-delete').click();
  await pete.getByTestId('confirm-delete').click();
  await expect(card(pete, 'Packing')).toHaveCount(0);
  await expect(card(sam, 'Packing')).toHaveCount(0);
  await expect(pete.getByTestId('undo-bar')).toContainText('Deleted “Packing”');
  await pete.getByTestId('undo').click();
  await expect(card(sam, 'Packing')).toBeVisible();
  await expect(card(pete, 'Packing').getByRole('img', { name: '2 of 4 done' })).toBeVisible();

  // ── Reorder lists on the home screen ──
  await pete.getByTestId('fab').click();
  await pete.getByTestId('new-list-name').fill('Shopping');
  await pete.getByTestId('create-list').click();
  await pete.getByTestId('back').click();
  const cardNames = (p: Page) => p.getByTestId('lists').locator('[data-testid="list-card"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-name')));
  await expect.poll(() => cardNames(pete)).toEqual(['Packing', 'Shopping']);
  await longPressDrag(pete, card(pete, 'Shopping'), card(pete, 'Packing'));
  await expect.poll(() => cardNames(pete)).toEqual(['Shopping', 'Packing']);
  await expect.poll(() => cardNames(sam)).toEqual(['Shopping', 'Packing']);

  // ── Drag a list onto the bin → gone on both phones → Undo brings it back ──
  await dragToBin(pete, card(pete, 'Shopping'));
  await expect(card(pete, 'Shopping')).toHaveCount(0);
  await expect(card(sam, 'Shopping')).toHaveCount(0);
  await expect(pete.getByTestId('undo-bar')).toContainText('Deleted “Shopping”');
  await pete.getByTestId('undo').click();
  await expect(card(sam, 'Shopping')).toBeVisible();

  // ── Edit list: new name, icon and colour, synced to Sam ──
  await card(pete, 'Shopping').click();
  await pete.getByTestId('list-menu').click();
  await pete.getByTestId('menu-edit').click();
  await pete.getByTestId('new-list-name').fill('Big shop');
  await pete.getByTestId('icon-option').filter({ hasText: '🛒' }).click();
  await pete.locator('.swatch').nth(2).click();
  await shot(pete, '25-edit-list');
  await pete.getByTestId('create-list').click();
  await expect(pete.getByTestId('list-title')).toHaveText('Big shop');
  await expect(card(sam, 'Big shop').getByTestId('list-icon')).toHaveText('🛒');
  await expect(card(sam, 'Big shop')).toHaveClass(/grad-magenta/);

  // ── List reminder, shown on both phones' cards ──
  await pete.getByTestId('list-menu').click();
  await pete.getByTestId('menu-reminder').click();
  await pete.getByTestId('reminder-option').filter({ hasText: 'Tomorrow morning' }).click();
  await expect(pete.getByTestId('list-reminder')).toContainText('Tomorrow 09:00');
  await expect(card(sam, 'Big shop').getByTestId('list-reminder')).toContainText('Tomorrow 09:00');

  // ── Drag an item onto the bin ──
  await pete.getByTestId('add-input').fill('Bin bags');
  await pete.getByTestId('add-input').press('Enter');
  await dragToBin(pete, item(pete, 'Bin bags'));
  await expect(item(pete, 'Bin bags')).toHaveCount(0);
  await expect(pete.getByTestId('undo-bar')).toContainText('Deleted “Bin bags”');
  await pete.getByTestId('back').click();
  await shot(pete, '26-home-slim-cards');

  // ── Finished lists look finished ──
  await card(sam, 'Packing').click();
  for (const t of ['Passports', 'Sun cream']) await item(sam, t).getByTestId('check').click();
  await sam.getByTestId('back').click();
  await expect(card(pete, 'Packing')).toContainText('All done');

  // ── Activity: Pete sees what Sam did, with a badge until he looks ──
  await expect(pete.getByTestId('badge-inbox')).toBeVisible();
  await pete.getByTestId('nav-inbox').click();
  await pete.getByTestId('inbox-activity').click();
  const feed = pete.getByTestId('activity');
  await expect(feed).toContainText(`${SAM} ticked “Sun cream”`);
  await expect(feed).toContainText(`${SAM} deleted 2 items`);
  await expect(feed).toContainText(`${SAM} brought back 2 items`);
  await expect(feed).toContainText('You set a reminder for “Passports”');
  await expect(feed).toContainText('You deleted the list');
  await expect(feed).toContainText('You brought back the list');
  await shot(pete, '23-activity');
  await expect(pete.getByTestId('badge-inbox')).toHaveCount(0);
  // tapping an entry opens that list
  await feed.getByTestId('activity-entry').filter({ hasText: 'Sun cream' }).first().click();
  await expect(pete.getByTestId('list-title')).toHaveText('Packing');
});
