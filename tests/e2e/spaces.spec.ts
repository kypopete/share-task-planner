import { test, expect, type Browser, type BrowserContext, type Page, type Locator } from '@playwright/test';

// Several spaces: a private one of your own next to the shared one, switching, look, and deleting.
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
const card = (p: Page, n: string) => p.locator(`[data-testid="list-card"][data-name="${n}"]`);
const spaceCard = (p: Page, n: string) => p.locator(`[data-testid="space-card"][data-name="${n}"]`);

async function signUp(p: Page, user: string) {
  await p.goto('/');
  await p.getByTestId('tab-signup').click();
  await p.getByTestId('username').fill(user);
  await p.getByTestId('password').fill(PASS);
  await p.getByTestId('auth-submit').click();
}

async function dragToBin(p: Page, row: Locator) {
  await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await p.waitForTimeout(150);
  const a = (await row.boundingBox())!;
  const x = a.x + 40, y = a.y + 30;
  await p.mouse.move(x, y);
  await p.mouse.down();
  await p.waitForTimeout(500);
  await expect(p.getByTestId('fab')).toHaveClass(/bin/);
  const f = (await p.getByTestId('fab').boundingBox())!;
  const fx = f.x + f.width / 2, fy = f.y + f.height / 2;
  for (let i = 1; i <= 14; i++) await p.mouse.move(x + ((fx - x) * i) / 14, y + ((fy - y) * i) / 14);
  await expect(p.getByTestId('fab')).toHaveClass(/over/);
  await p.mouse.up();
}

test('a private space next to the shared one: switch, restyle, delete', async ({ browser }) => {
  const PETE = `ps_${run}`, SAM = `ss_${run}`;
  const pete = await phone(browser);
  const sam = await phone(browser);

  await signUp(pete, PETE);
  await pete.getByTestId('space-name').fill('Household');
  await pete.getByTestId('create-space').click();
  await expect(pete.getByTestId('space-chip')).toContainText('Household');
  await pete.getByTestId('nav-people').click();
  await expect(pete.getByRole('heading', { name: 'Spaces' })).toBeVisible();
  await expect(spaceCard(pete, 'Household')).toContainText('Only you can see this space');
  await pete.getByTestId('invite-show').click();
  const code = (await pete.getByTestId('invite-code').innerText()).trim();
  await signUp(sam, SAM);
  await sam.getByTestId('join-code').fill(code);
  await sam.getByTestId('join-space').click();
  await expect(sam.getByTestId('space-chip')).toContainText('Household');
  await expect(spaceCard(pete, 'Household').getByTestId('people')).toContainText(SAM);
  await expect(spaceCard(pete, 'Household').getByTestId('space-full')).toBeVisible();
  await pete.getByTestId('nav-home').click();
  await pete.getByTestId('fab').click();
  await pete.getByTestId('new-list-name').fill('Groceries');
  await pete.getByTestId('create-list').click();
  await expect(pete.getByTestId('list-title')).toHaveText('Groceries');
  await pete.getByTestId('back').click();

  // ── + on Spaces is blue and makes a new space, with its own icon and colour ──
  await pete.getByTestId('nav-people').click();
  await expect(pete.getByTestId('fab')).toHaveClass(/space/);
  await pete.getByTestId('fab').click();
  await pete.getByTestId('new-list-name').fill('Just mine');
  await pete.getByTestId('icon-option').nth(6).click();
  await pete.locator('.swatch').nth(1).click();
  await shot(pete, '40-new-space');
  await pete.getByTestId('create-list').click();
  await expect(pete.getByTestId('toast')).toContainText('Created “Just mine”');
  // now in the new space: its own (empty) lists
  await expect(pete.getByTestId('space-chip')).toContainText('Just mine');
  await expect(pete.getByTestId('space-chip')).toContainText('just you');
  await expect(card(pete, 'Groceries')).toHaveCount(0);
  await pete.getByTestId('fab').click();
  await pete.getByTestId('new-list-name').fill('Secret plans');
  await pete.getByTestId('create-list').click();
  await pete.getByTestId('back').click();
  await expect(card(pete, 'Secret plans')).toBeVisible();
  await shot(pete, '41-private-space-home');

  // Sam only ever sees the shared space and its lists
  await expect(card(sam, 'Groceries')).toBeVisible();
  await expect(card(sam, 'Secret plans')).toHaveCount(0);
  await sam.getByTestId('nav-people').click();
  await expect(sam.getByTestId('space-card')).toHaveCount(1);

  // ── switch from the Lists screen ──
  await pete.getByTestId('space-chip').click();
  await shot(pete, '42-switch-space');
  await pete.locator('[data-testid="space-option"][data-name="Household"]').click();
  await expect(pete.getByTestId('space-chip')).toContainText('Household');
  await expect(card(pete, 'Groceries')).toBeVisible();
  await expect(card(pete, 'Secret plans')).toHaveCount(0);

  // ── restyle a space from its panel; tap a panel to switch to it ──
  await pete.getByTestId('nav-people').click();
  await expect(pete.getByTestId('space-card')).toHaveCount(2);
  await spaceCard(pete, 'Household').getByTestId('space-edit').click();
  await pete.getByTestId('icon-option').nth(3).click();
  await pete.locator('.swatch').nth(2).click();
  await pete.getByTestId('create-list').click();
  await shot(pete, '43-spaces');
  await spaceCard(pete, 'Just mine').locator('h2').click();
  await expect(pete.getByTestId('space-chip')).toContainText('Just mine');

  // ── deleting: drag onto the bin, then type the name; until then nothing happens ──
  await pete.getByTestId('nav-people').click();
  await dragToBin(pete, spaceCard(pete, 'Just mine'));
  await expect(pete.getByTestId('delete-space-sheet')).toContainText('everything in it');
  await expect(pete.getByTestId('delete-space-sheet')).toContainText('1 list');
  await expect(pete.getByTestId('delete-space-confirm')).toBeDisabled();
  await pete.getByTestId('delete-space-name').fill('just');
  await expect(pete.getByTestId('delete-space-confirm')).toBeDisabled();
  await pete.getByTestId('delete-space-name').fill('Just mine');
  await shot(pete, '44-delete-space');
  await pete.getByTestId('delete-space-confirm').click();
  await expect(pete.getByTestId('toast')).toContainText('Deleted “Just mine”');
  // it was the current space, so Pete lands back on Household
  await expect(pete.getByTestId('space-chip')).toContainText('Household');
  await pete.getByTestId('nav-people').click();
  await expect(pete.getByTestId('space-card')).toHaveCount(1);

  // ── Sam deletes the shared space: it's called out that it goes for Pete too, and Pete's app copes ──
  await dragToBin(sam, spaceCard(sam, 'Household'));
  await expect(sam.getByTestId('delete-space-sheet')).toContainText(`deleted for ${PETE} too`);
  await sam.getByTestId('delete-space-name').fill('household');
  await sam.getByTestId('delete-space-confirm').click();
  await expect(sam.getByRole('heading', { name: `Hi ${SAM}` })).toBeVisible();
  await expect(pete.getByRole('heading', { name: `Hi ${PETE}` })).toBeVisible({ timeout: 15000 });
});
