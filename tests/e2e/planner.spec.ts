import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

// Two "phones" (Pete and Sam) share one space and edit the same lists.
// fake backend: both phones are tabs in one browser profile (localStorage = the shared server).
// emulator backend: each phone gets its own browser profile, talking to the Firebase emulators.
const MODE = process.env.VITE_BACKEND || 'fake';
const SHOTS = 'test-results/screens';
mkdirSync(SHOTS, { recursive: true });
const run = Date.now().toString(36).slice(-5);
const PETE = `pete_${run}`;
const SAM = `sam_${run}`;
const PASS = 'hunter22';

let shared: BrowserContext | null = null;
async function phone(browser: Browser): Promise<Page> {
  let page: Page;
  if (MODE === 'fake') {
    shared ??= await browser.newContext(test.info().project.use);
    page = await shared.newPage();
  } else {
    page = await (await browser.newContext(test.info().project.use)).newPage();
  }
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`[browser ${m.type()}] ${m.text()}`); });
  return page;
}
const shot = (p: Page, name: string) => p.screenshot({ path: `${SHOTS}/${name}.png`, animations: 'disabled' });

async function signUp(p: Page, user: string) {
  await p.goto('/');
  await p.getByTestId('tab-signup').click();
  await p.getByTestId('username').fill(user);
  await p.getByTestId('password').fill(PASS);
  await p.getByTestId('auth-submit').click();
}
const card = (p: Page, name: string) => p.locator(`[data-testid="list-card"][data-name="${name}"]`);
const item = (p: Page, text: string) => p.locator(`[data-testid="item"][data-text="${text}"]`);

test('two people share, edit and complete the same lists', async ({ browser }) => {
  const pete = await phone(browser);
  const sam = await phone(browser);

  // ── accounts & space ──
  await pete.goto('/');
  await expect(pete.getByTestId('auth-submit')).toBeVisible();
  await shot(pete, '01-sign-in');
  await signUp(pete, PETE);
  await expect(pete.getByTestId('create-space')).toBeVisible();
  await shot(pete, '02-space-setup');
  await pete.getByTestId('space-name').fill('Home');
  await pete.getByTestId('create-space').click();
  await expect(pete.getByRole('heading', { name: 'Lists' })).toBeVisible();
  await shot(pete, '03-home-empty');

  await pete.getByTestId('nav-people').click();

  await pete.getByTestId('invite-show').click();

  const code = (await pete.getByTestId('invite-code').innerText()).trim();
  expect(code).toMatch(/^[A-Z2-9]{6}$/);

  await signUp(sam, SAM);
  await sam.getByTestId('join-code').fill('ZZZZZZ');
  await sam.getByTestId('join-space').click();
  await expect(sam.getByTestId('toast')).toContainText('invite code');
  await sam.getByTestId('join-code').fill(code);
  await sam.getByTestId('join-space').click();
  await expect(sam.getByRole('heading', { name: 'Lists' })).toBeVisible();
  await expect(pete.getByTestId('people')).toContainText(SAM);
  await expect(pete.getByTestId('space-full')).toBeVisible(); // both in: the invite code is gone
  await expect(pete.getByTestId('invite-code')).toHaveCount(0);
  await shot(pete, '04-sharing');

  // ── Pete creates a list and items ──
  await pete.getByTestId('nav-home').click();
  await pete.getByTestId('fab').click();
  await pete.getByTestId('new-list-name').fill('Groceries');
  await shot(pete, '05-new-list-sheet');
  await pete.getByTestId('create-list').click();
  await expect(pete.getByTestId('list-title')).toHaveText('Groceries');
  for (const t of ['Milk', 'Eggs', 'Bread']) {
    await pete.getByTestId('add-input').fill(t);
    await pete.getByTestId('add-input').press('Enter');
    await expect(item(pete, t)).toBeVisible();
  }

  // ── Sam sees it live and ticks Eggs ──
  await expect(card(sam, 'Groceries')).toBeVisible();
  await expect(card(sam, 'Groceries')).toHaveAttribute('data-name', 'Groceries');
  await expect(card(sam, 'Groceries').getByRole('img', { name: '0 of 3 done' })).toBeVisible();
  await shot(sam, '06-sam-home');
  await card(sam, 'Groceries').click();
  await item(sam, 'Eggs').getByTestId('check').click();
  await expect(sam.getByTestId('done')).toContainText('Eggs');

  // ── Pete sees Sam's tick ──
  await expect(pete.getByTestId('done')).toContainText(`Eggs✓ ${SAM}`);
  await shot(pete, '07-pete-list-after-sam-ticked');

  // ── Sam edits an item, Pete sees the edit ──
  await item(sam, 'Bread').getByTestId('item-text').click();
  await sam.getByTestId('edit-input').fill('Sourdough bread');
  await sam.getByTestId('edit-input').press('Enter');
  await expect(item(pete, 'Sourdough bread')).toBeVisible();

  // ── Pete renames the list; Sam sees the new name ──
  await pete.getByTestId('list-menu').click();
  await pete.getByTestId('menu-edit').click();
  await pete.getByTestId('new-list-name').fill('Shopping');
  await pete.getByTestId('create-list').click();
  await expect(sam.getByTestId('list-title')).toHaveText('Shopping');

  // ── Untick, delete, clear completed ──
  await item(pete, 'Eggs').getByTestId('check').click();
  await expect(sam.getByTestId('todo')).toContainText('Eggs');
  await item(pete, 'Eggs').getByTestId('check').click();
  await item(pete, 'Milk').getByTestId('item-text').click();
  await pete.getByTestId('delete-item').click();
  await expect(item(sam, 'Milk')).toHaveCount(0);
  await pete.getByTestId('list-menu').click();
  await pete.getByTestId('menu-clear').click();
  await expect(item(sam, 'Eggs')).toHaveCount(0);
  await expect(sam.getByTestId('item')).toHaveCount(1);

  // ── Sam makes a second list, Pete deletes it ──
  await sam.getByTestId('back').click();
  await sam.getByTestId('fab').click();
  await sam.getByTestId('new-list-name').fill('Weekend jobs');
  await sam.locator('.swatch').nth(1).click();
  await sam.getByTestId('create-list').click();
  for (const t of ['Mow lawn', 'Fix shed door']) {
    await sam.getByTestId('add-input').fill(t);
    await sam.getByTestId('add-btn').click();
  }
  await item(sam, 'Mow lawn').getByTestId('check').click();
  await pete.getByTestId('back').click();
  await expect(card(pete, 'Weekend jobs').getByRole('img', { name: '1 of 2 done' })).toBeVisible();
  await expect(card(pete, 'Shopping').getByRole('img', { name: '0 of 1 done' })).toBeVisible();
  await shot(pete, '08-home-two-lists');
  await card(pete, 'Weekend jobs').click();
  await shot(pete, '09-weekend-list');
  await pete.getByTestId('list-menu').click();
  await pete.getByTestId('menu-delete').click();
  await shot(pete, '10-delete-confirm');
  await pete.getByTestId('confirm-delete').click();
  await expect(card(pete, 'Weekend jobs')).toHaveCount(0);
  await expect(sam.getByTestId('list-title')).toHaveCount(0); // Sam was inside it; gets bounced home
  await expect(card(sam, 'Weekend jobs')).toHaveCount(0);

  // ── Accounts: sign out, wrong password, sign back in, data is still there ──
  await sam.getByTestId('nav-gear').click();
  await expect(sam.getByTestId('me')).toHaveText(SAM);
  await sam.getByTestId('sign-out').click();
  await sam.getByTestId('username').fill(SAM);
  await sam.getByTestId('password').fill('wrongpass');
  await sam.getByTestId('auth-submit').click();
  await expect(sam.getByTestId('toast')).toContainText('Wrong username or password');
  await sam.getByTestId('password').fill(PASS);
  await sam.getByTestId('auth-submit').click();
  await expect(card(sam, 'Shopping')).toBeVisible();

  // Username uniqueness
  const third = await phone(browser);
  await signUp(third, PETE);
  await expect(third.getByTestId('toast')).toContainText('taken');

  // ── Google sign-in: new Google user picks a username, can't take an existing one ──
  const GINA = `gina_${run}`;
  const gina = await phone(browser);
  await gina.addInitScript((sub) => { (window as any).__fakeGoogleAccount = { sub, email: `${sub}@example.com` }; }, `g${run}`);
  await gina.goto('/');
  await expect(gina.getByTestId('google-btn')).toBeVisible();
  await shot(gina, '12-sign-in-with-google');
  await gina.getByTestId('google-btn').click();
  await expect(gina.getByTestId('choose-username')).toBeVisible();
  await shot(gina, '13-pick-username');
  await gina.getByTestId('choose-username').fill(SAM);
  await gina.getByTestId('choose-submit').click();
  await expect(gina.getByTestId('toast')).toContainText('taken');
  await gina.getByTestId('choose-username').fill(GINA);
  await gina.getByTestId('choose-submit').click();
  await expect(gina.getByTestId('create-space')).toBeVisible();
  await expect(gina.getByRole('heading', { name: `Hi ${GINA}` })).toBeVisible();
  // Pete's space already has its two people: even with the right code, she can't get in
  await gina.getByTestId('join-code').fill(code);
  await gina.getByTestId('join-space').click();
  await expect(gina.getByTestId('toast')).toContainText('two people');
  await pete.getByTestId('nav-people').click();
  await expect(pete.getByTestId('people')).not.toContainText(GINA);
  await gina.getByTestId('space-name').fill('Gina home');
  await gina.getByTestId('create-space').click();
  await expect(gina.getByRole('heading', { name: 'Lists' })).toBeVisible();
  // signing in with Google again goes straight in (no username prompt)
  await gina.getByTestId('nav-gear').click();
  await expect(gina.getByTestId('me')).toHaveText(GINA);
  await gina.getByTestId('sign-out').click();
  await gina.getByTestId('google-btn').click();
  await expect(gina.getByRole('heading', { name: 'Lists' })).toBeVisible();

  // a password sign-up can't take a Google user's username either
  const fourth = await phone(browser);
  await signUp(fourth, GINA);
  await expect(fourth.getByTestId('toast')).toContainText('taken');
  await expect(fourth.getByTestId('auth-submit')).toBeVisible();

  await pete.getByTestId('nav-gear').click();
  await expect(pete.getByTestId('version')).toBeVisible();
  await expect(pete.getByTestId('check-update')).toBeVisible();
  await shot(pete, '11-settings');
});
