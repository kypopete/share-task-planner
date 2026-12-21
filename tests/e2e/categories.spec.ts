import { test, expect, type Browser, type BrowserContext, type Page, type Locator } from '@playwright/test';

// Priority panels (drag between them), "since you last looked", and nudges + inbox — two people.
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
/** To-do items in screen order, as "priority:text". */
const todo = (p: Page) => p.getByTestId('todo').locator('[data-testid="item"]')
  .evaluateAll((els) => els.map((e) => `${e.getAttribute('data-priority')}:${e.getAttribute('data-text')}`));

async function signUp(p: Page, user: string) {
  await p.goto('/');
  await p.getByTestId('tab-signup').click();
  await p.getByTestId('username').fill(user);
  await p.getByTestId('password').fill(PASS);
  await p.getByTestId('auth-submit').click();
}

/** Press and hold a row, then drag it so its centre lands at `toY`. */
async function holdDrag(p: Page, row: Locator, target: () => Promise<number>, shotName?: string) {
  await row.evaluate((el) => el.scrollIntoView({ block: 'center' })); // clear of the floating nav
  await p.waitForTimeout(150);
  const a = (await row.boundingBox())!;
  const toY = await target();
  const x = a.x + 30, y = a.y + a.height / 2;
  await p.mouse.move(x, y);
  await p.mouse.down();
  await p.waitForTimeout(500);
  for (let i = 1; i <= 14; i++) await p.mouse.move(x, y + ((toY - y) * i) / 14);
  await p.waitForTimeout(250);
  if (shotName) await shot(p, shotName);
  await p.mouse.up();
}

test('custom categories: add, drag between, edit, use with priorities, switch off and on', async ({ browser }) => {
  const PETE = `pc_${run}`, SAM = `sc_${run}`;
  const pete = await phone(browser);
  const sam = await phone(browser);
  /** Rows on screen in order: "# Heading" for panels, item text for tasks. */
  const rows = (p: Page) => p.getByTestId('todo').locator('> li')
    .evaluateAll((els) => els.map((e) => (e.getAttribute('data-testid') === 'category-section' ? `# ${e.getAttribute('data-name')}` : e.getAttribute('data-text'))));
  const editList = async () => { await pete.getByTestId('list-menu').click(); await pete.getByTestId('menu-edit').click(); };

  await signUp(pete, PETE);
  await pete.getByTestId('create-space').click();
  await expect(pete.getByRole('heading', { name: 'Lists' })).toBeVisible();
  await pete.getByTestId('nav-people').click();
  await pete.getByTestId('invite-show').click();
  const code = (await pete.getByTestId('invite-code').innerText()).trim();
  await signUp(sam, SAM);
  await sam.getByTestId('join-code').fill(code);
  await sam.getByTestId('join-space').click();
  await expect(sam.getByRole('heading', { name: 'Lists' })).toBeVisible();

  // ── New list with an existing-style flat task first ──
  await pete.getByTestId('nav-home').click();
  await pete.getByTestId('fab').click();
  await pete.getByTestId('new-list-name').fill('House jobs');
  await pete.getByTestId('create-list').click();
  const add = async (t: string, c?: string) => {
    if (c) await pete.locator(`[data-testid="category-option"][data-name="${c}"]`).click();
    await pete.getByTestId('add-input').fill(t);
    await pete.getByTestId('add-input').press('Enter');
    await expect(item(pete, t)).toBeVisible();
  };
  await add('Post letter');
  await expect(pete.getByTestId('category-manage')).toHaveCount(0); // hidden until turned on

  // ── Turn on and add two; Enter adds, and one left typed in the box is saved too ──
  await editList();
  await pete.getByTestId('categories-toggle').check();
  await pete.getByTestId('category-new').fill('Kitchen');
  await pete.getByTestId('category-new').press('Enter');
  await expect(pete.getByTestId('category-row')).toHaveCount(1);
  await pete.getByTestId('category-new').fill('Garden');
  await shot(pete, '50-category-editor');
  await pete.getByTestId('create-list').click();
  await expect.poll(() => rows(pete)).toEqual(['# Kitchen', '# Garden', '# No category', 'Post letter']);

  // ── The picked category sticks while adding several; tap again to clear ──
  await add('Fix tap', 'Kitchen');
  await add('Clean oven');
  await add('Mow lawn', 'Garden');
  await expect.poll(() => rows(pete)).toEqual(['# Kitchen', 'Fix tap', 'Clean oven', '# Garden', 'Mow lawn', '# No category', 'Post letter']);
  await shot(pete, '51-categories');

  // ── Drag into another category; Sam sees the same, and his activity says so ──
  await holdDrag(pete, item(pete, 'Post letter'), async () => { const b = (await item(pete, 'Mow lawn').boundingBox())!; return b.y + b.height + 4; });
  await expect.poll(() => rows(pete)).toEqual(['# Kitchen', 'Fix tap', 'Clean oven', '# Garden', 'Mow lawn', 'Post letter', '# No category']);
  await card(sam, 'House jobs').click();
  await expect.poll(() => rows(sam)).toEqual(['# Kitchen', 'Fix tap', 'Clean oven', '# Garden', 'Mow lawn', 'Post letter', '# No category']);
  await sam.getByTestId('back').click();
  await sam.getByTestId('nav-inbox').click();
  await sam.getByTestId('inbox-activity').click();
  await expect(sam.getByTestId('activity')).toContainText('moved “Post letter” to Garden');

  // ── Quick "New" from the list; then rename, reorder and remove ──
  await pete.getByTestId('category-manage').click();
  await expect(pete.getByTestId('category-new')).toBeFocused();
  await pete.getByTestId('category-new').fill('Bathroom');
  await pete.getByTestId('create-list').click();
  await expect.poll(async () => (await rows(pete)).filter((r) => r!.startsWith('#'))).toEqual(['# Kitchen', '# Garden', '# Bathroom', '# No category']);
  await editList();
  await pete.getByTestId('category-name').nth(1).fill('Outside');
  await pete.getByTestId('category-up').nth(1).click();
  await pete.getByTestId('category-remove').nth(1).click(); // Kitchen: its tasks stay
  await pete.getByTestId('create-list').click();
  await expect.poll(() => rows(pete)).toEqual(['# Outside', 'Mow lawn', 'Post letter', '# Bathroom', '# No category', 'Fix tap', 'Clean oven']);

  // ── A long list of categories: the sheet scrolls, so its top and Save are both reachable ──
  await editList();
  for (const n of ['Loft', 'Garage', 'Hall', 'Study', 'Shed']) { await pete.getByTestId('category-new').fill(n); await pete.getByTestId('category-add').click(); }
  await expect(pete.getByTestId('category-row')).toHaveCount(7);
  expect((await pete.locator('.sheet').boundingBox())!.y).toBeGreaterThanOrEqual(0);
  await pete.getByTestId('new-list-name').scrollIntoViewIfNeeded();
  await expect(pete.getByTestId('new-list-name')).toBeInViewport();
  await pete.getByTestId('create-list').scrollIntoViewIfNeeded();
  await expect(pete.getByTestId('create-list')).toBeInViewport();
  await shot(pete, '54-many-categories');
  await pete.locator('.sheet-wrap').click({ position: { x: 10, y: 4 } }); // tap outside: nothing saved
  await expect(pete.getByTestId('category-option')).toHaveCount(2);

  // ── With priorities on too: choose which makes the panels; the other shows as a tag ──
  await editList();
  await pete.getByTestId('priorities-toggle').check();
  await pete.getByTestId('create-list').click();
  await pete.getByTestId('prio-high').click();
  await pete.locator('[data-testid="category-option"][data-name="Bathroom"]').click();
  await add('Fix leak');
  await expect(item(pete, 'Fix leak').getByTestId('priority-tag')).toHaveText('High');
  await expect(item(pete, 'Fix leak')).toHaveAttribute('data-category', 'Bathroom');
  await shot(pete, '52-categories-and-priorities');
  await pete.getByTestId('group-priority').click();
  await expect(pete.getByTestId('section-high')).toBeVisible();
  await expect(item(pete, 'Fix leak').getByTestId('category-tag')).toHaveText('Bathroom');
  await shot(pete, '53-grouped-by-priority');

  // ── Off hides them; on again brings everything back ──
  await editList();
  await pete.getByTestId('categories-toggle').uncheck();
  await pete.getByTestId('create-list').click();
  await expect(pete.getByTestId('category-tag')).toHaveCount(0);
  await expect(pete.getByTestId('category-manage')).toHaveCount(0);
  await editList();
  await pete.getByTestId('categories-toggle').check();
  await pete.getByTestId('create-list').click();
  await expect(item(pete, 'Mow lawn').getByTestId('category-tag')).toHaveText('Outside');
});
