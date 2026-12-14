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

test('priority panels, what changed, and nudges between two phones', async ({ browser }) => {
  const PETE = `pn_${run}`, SAM = `sn_${run}`;
  const pete = await phone(browser);
  const sam = await phone(browser);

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

  // ── Pete adds items with a priority; they land in the right panel, High at the top ──
  await pete.getByTestId('nav-home').click();
  await pete.getByTestId('fab').click();
  await pete.getByTestId('new-list-name').fill('Shopping');
  await pete.getByTestId('create-list').click();
  const add = async (t: string, prio?: 'high' | 'low') => {
    if (prio) await pete.getByTestId(`prio-${prio}`).click();
    await pete.getByTestId('add-input').fill(t);
    await pete.getByTestId('add-input').press('Enter');
    await expect(item(pete, t)).toBeVisible();
  };
  // priorities are off until turned on for the list
  await expect(pete.getByTestId('section-high')).toHaveCount(0);
  await expect(pete.getByTestId('prio-high')).toHaveCount(0);
  await pete.getByTestId('list-menu').click();
  await pete.getByTestId('menu-edit').click();
  await pete.getByTestId('priorities-toggle').check();
  await pete.getByTestId('create-list').click();
  // all three panels show even when empty
  for (const p of ['high', 'normal', 'low']) await expect(pete.getByTestId(`section-${p}`)).toBeVisible();
  await add('Milk');
  await add('Batteries', 'high');
  await add('Magazine', 'low');
  await add('Bread');
  await expect(pete.getByTestId('prio-normal')).toHaveAttribute('aria-checked', 'true'); // back to Normal after adding
  await expect.poll(() => todo(pete)).toEqual(['high:Batteries', 'normal:Milk', 'normal:Bread', 'low:Magazine']);
  await shot(pete, '30-priority-panels');

  // ── Sam sees the same panels, then leaves the list (so later changes count as new for him) ──
  await card(sam, 'Shopping').click();
  await expect.poll(() => todo(sam)).toEqual(['high:Batteries', 'normal:Milk', 'normal:Bread', 'low:Magazine']);
  await sam.getByTestId('back').click();

  // ── Drag Magazine from Low up into High (below Batteries); Sam's phone agrees ──
  const below = (l: Locator, dy: number) => async () => { const b = (await l.boundingBox())!; return b.y + b.height + dy; };
  await holdDrag(pete, item(pete, 'Magazine'), below(item(pete, 'Batteries'), 4), '31-drag-between-panels');
  await expect.poll(() => todo(pete)).toEqual(['high:Batteries', 'high:Magazine', 'normal:Milk', 'normal:Bread']);
  // and reorder within a panel: Bread above Milk
  await holdDrag(pete, item(pete, 'Bread'), async () => { const b = (await item(pete, 'Milk').boundingBox())!; return b.y + b.height / 2 - 6; });
  await expect.poll(() => todo(pete)).toEqual(['high:Batteries', 'high:Magazine', 'normal:Bread', 'normal:Milk']);
  // drag down into the empty Low panel
  await holdDrag(pete, item(pete, 'Milk'), below(pete.getByTestId('section-low'), 20));
  await expect.poll(() => todo(pete)).toEqual(['high:Batteries', 'high:Magazine', 'normal:Bread', 'low:Milk']);

  // ── More changes by Pete while Sam is away ──
  await add('Eggs');
  await item(pete, 'Bread').getByTestId('check').click();
  await expect(pete.getByTestId('done')).toContainText('Bread');

  // ── Sam: the card is flagged, and the list says what changed ──
  await expect(card(sam, 'Shopping').getByTestId('changed-dot')).toBeVisible();
  await card(sam, 'Shopping').click();
  await expect.poll(() => todo(sam)).toEqual(['high:Batteries', 'high:Magazine', 'normal:Eggs', 'low:Milk']);
  const summary = sam.getByTestId('changes-summary');
  await expect(summary).toContainText(`${PETE} added 1, ticked 1, changed 2`);
  await expect(item(sam, 'Eggs').getByTestId('fresh-tag')).toHaveText('new');
  await expect(item(sam, 'Magazine').getByTestId('fresh-tag')).toHaveText('changed');
  await sam.getByTestId('changes').locator('.changes-head').click();
  await expect(sam.getByTestId('changes')).toContainText(`made “Magazine” high priority`);
  await shot(sam, '32-since-you-last-looked');
  await sam.getByTestId('back').click();
  await expect(card(sam, 'Shopping').getByTestId('changed-dot')).toHaveCount(0);

  // ── Sam nudges Pete about the list ──
  await pete.getByTestId('back').click();
  await card(sam, 'Shopping').click();
  await sam.getByTestId('nudge-btn').click();
  await sam.getByTestId('nudge-quick').first().click();
  await sam.getByTestId('nudge-text').fill('Can you grab these on the way home?');
  await shot(sam, '33-nudge-compose');
  await sam.getByTestId('nudge-send').click();
  await expect(sam.getByTestId('toast')).toContainText(`Nudge sent to ${PETE}`);

  // ── Pete: banner + inbox badge; opening shows the message and jumps to the list ──
  await expect(pete.getByTestId('nudge-arrival')).toContainText(`${SAM} nudged you`);
  await expect(pete.getByTestId('badge-inbox')).toBeVisible();
  await shot(pete, '34-nudge-arrives');
  await pete.getByTestId('nudge-arrival').click();
  await expect(pete.getByTestId('nudge-message')).toHaveText('Can you grab these on the way home?');
  await shot(pete, '35-nudge-open');
  await pete.getByTestId('nudge-open-list').click();
  await expect(pete.getByTestId('list-title')).toHaveText('Shopping');
  await expect(pete.getByTestId('badge-inbox')).toHaveCount(0);

  // ── Sam's inbox shows it was seen; Pete nudges back from his inbox ──
  await sam.getByTestId('back').click();
  await sam.getByTestId('nav-inbox').click();
  await expect(sam.getByTestId('nudge-entry').first()).toContainText('seen');
  await pete.getByTestId('nav-inbox').click();
  await expect(pete.getByTestId('nudge-entry')).toHaveCount(1);
  await pete.getByTestId('nudge-entry').click();
  await pete.getByTestId('nudge-reply').click();
  await pete.getByTestId('nudge-send').click(); // no message: just a nudge
  await expect(sam.getByTestId('nudge-arrival')).toContainText(`${PETE} nudged you`);
  await expect(sam.getByTestId('nudge-entry').filter({ hasText: 'nudged you' })).toHaveCount(1);
  await shot(sam, '36-inbox');
  // ── Turning priorities off asks first, then everything goes back to one list at Normal ──
  await pete.getByTestId('nudge-open-list').waitFor({ state: 'detached' }).catch(() => {});
  await pete.getByTestId('nav-home').click();
  await card(pete, 'Shopping').click();
  await pete.getByTestId('list-menu').click();
  await pete.getByTestId('menu-edit').click();
  await pete.getByTestId('priorities-toggle').uncheck();
  await pete.getByTestId('create-list').click();
  await expect(pete.getByTestId('confirm-priorities-off')).toBeVisible();
  await shot(pete, '37-priorities-off-confirm');
  await pete.getByTestId('confirm-priorities-off').click();
  await expect(pete.getByTestId('section-high')).toHaveCount(0);
  await expect.poll(async () => (await todo(pete)).every((t) => t.startsWith('normal:'))).toBe(true);

  // ── End date: a countdown on the card, and the date in the list ──
  await pete.getByTestId('list-menu').click();
  await pete.getByTestId('menu-edit').click();
  await pete.getByTestId('due-chip').first().click(); // 1 week
  await shot(pete, '39-edit-list-sheet');
  await pete.getByTestId('create-list').click();
  await expect(pete.getByTestId('due-line')).toContainText('7 days left');
  await pete.getByTestId('back').click();
  await expect(card(pete, 'Shopping').getByTestId('countdown')).toHaveAttribute('aria-label', '7 days left');
  await shot(pete, '38-countdown');
  await sam.getByTestId('nav-home').click();
  await expect(card(sam, 'Shopping').getByTestId('countdown')).toBeVisible();

  // activity records nudges too
  await sam.getByTestId('nav-inbox').click();
  await sam.getByTestId('inbox-activity').click();
  await expect(sam.getByTestId('activity')).toContainText(`${SAM} sent a nudge: “Can you grab these on the way home?”`.replace(SAM, 'You'));
});
