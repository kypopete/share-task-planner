// Runs the real APK on an Android emulator (GitHub Actions) and drives it alongside a second "phone"
// (desktop Chromium), both talking to the Firebase emulators. Screenshots land in test-results/android/.
import { chromium, devices, _android as android } from '@playwright/test';
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const PKG = 'uk.kypopete.planner';
const OUT = 'test-results/android';
const HOST_URL = process.env.HOST_URL ?? 'http://127.0.0.1:4173';
const EXPECT_UPDATE = process.env.EXPECT_UPDATE === '1';
mkdirSync(OUT, { recursive: true });

const sh = (c) => execSync(c, { encoding: 'utf8' }).trim();
const adbShot = (name) => writeFileSync(`${OUT}/${name}.png`, execSync('adb exec-out screencap -p'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = { timeout: 30_000 };
const step = (s) => console.log(`\n▶ ${s}`);

process.on('unhandledRejection', (e) => { console.error(e); try { adbShot('99-failure'); } catch {} process.exit(1); });

async function retry(fn, tries = 30, wait = 1000) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) { if (i >= tries) throw e; await sleep(wait); }
  }
}

// Attach Playwright to the app's WebView (Playwright's Android support, no helper APK needed).
const [device] = await android.devices({ omitDriverInstall: true });
if (!device) throw new Error('no Android device');
async function launchApp() {
  sh(`adb shell am force-stop ${PKG}`);
  sh(`adb shell am start -W -n ${PKG}/.MainActivity`);
  // Attach to this process's WebView socket (after a restart the old WebView is gone).
  const pid = await retry(() => { const p = sh(`adb shell pidof ${PKG}`); if (!p) throw new Error('no pid'); return p; });
  const wv = await device.webView({ socketName: `webview_devtools_remote_${pid}` }, { timeout: 60_000 });
  const page = await wv.page();
  page.setDefaultTimeout(30_000);
  page.on('console', (m) => {
    if (m.type() === 'error' && m.text().startsWith('Failed to load resource')) return;
    if (m.type() === 'error' || m.type() === 'warning' || m.text().startsWith('[reminders]') || m.text().startsWith('[updates]')) console.log(`[app ${m.type()}] ${m.text()}`);
  });
  // On a cold emulator the WebView can report a zero/odd viewport for a moment; wait until it is stable.
  let last = '';
  await retry(async () => {
    const v = await page.evaluate(() => `${window.innerWidth}x${window.innerHeight}`);
    const [w, h] = v.split('x').map(Number);
    if (w < 300 || h < 500 || v !== last) { last = v; throw new Error(`viewport ${v}`); }
  }, 30, 1000);
  console.log('viewport', last);
  return page;
}

step('launch app');
const phone = await launchApp();
const run = Date.now().toString(36).slice(-5);
const PETE = `pete_${run}`, SAM = `sam_${run}`, PASS = 'hunter22';
await phone.getByTestId('auth-submit').waitFor(T);
await sleep(800);
adbShot('01-launch-sign-in');

step('Pete signs up on the Android app and creates a space');
await phone.getByTestId('tab-signup').click();
await phone.getByTestId('username').fill(PETE);
await phone.getByTestId('password').fill(PASS);
await phone.getByTestId('auth-submit').click();
await phone.getByTestId('create-space').click();
await phone.getByRole('heading', { name: 'Lists' }).waitFor(T);
await phone.getByTestId('nav-people').click();
await phone.getByTestId('invite-show').click();
const code = (await phone.getByTestId('invite-code').innerText()).trim();
console.log('invite code', code);

step('Sam signs up on a second device (browser) and joins');
const browser = await chromium.launch();
const sam = await (await browser.newContext({ ...devices['Pixel 7'] })).newPage();
sam.setDefaultTimeout(30_000);
sam.on('console', (m) => { if (m.type() === 'error') console.log(`[sam error] ${m.text()}`); });
await sam.goto(HOST_URL);
await sam.getByTestId('tab-signup').click();
await sam.getByTestId('username').fill(SAM);
await sam.getByTestId('password').fill(PASS);
await sam.getByTestId('auth-submit').click();
await sam.getByTestId('join-code').fill(code);
await sam.getByTestId('join-space').click();
await sam.getByRole('heading', { name: 'Lists' }).waitFor(T);
await phone.getByTestId('people').getByText(SAM).waitFor(T);
adbShot('02-sharing-with-sam');

step('Pete makes a list on Android');
await phone.getByTestId('nav-home').click();
await phone.getByTestId('fab').click();
await phone.getByTestId('new-list-name').fill('Groceries');
await phone.getByTestId('create-list').click();
for (const t of ['Milk', 'Eggs']) {
  await phone.getByTestId('add-input').fill(t);
  await phone.getByTestId('add-btn').click();
  await phone.locator(`[data-testid="item"][data-text="${t}"]`).waitFor(T);
}

step('Sam ticks Eggs; Android sees it live');
await sam.locator('[data-testid="list-card"][data-name="Groceries"]').click();
await sam.locator('[data-testid="item"][data-text="Eggs"] [data-testid="check"]').click();
await phone.getByTestId('done').getByText(`✓ ${SAM}`).waitFor(T);
await sleep(500);
adbShot('03-android-sees-sams-tick');

step('Offline edit on Android syncs when back online');
sh('adb shell cmd connectivity airplane-mode enable');
await sleep(3000);
await phone.getByTestId('add-input').fill('Bread (added offline)');
await phone.getByTestId('add-btn').click();
await phone.locator('[data-testid="item"][data-text="Bread (added offline)"]').waitFor(T);
await phone.getByTestId('offline-line').getByText('synced').waitFor(T);
console.log('offline line:', await phone.getByTestId('offline-line').innerText());
adbShot('04-offline-edit');
sh('adb shell cmd connectivity airplane-mode disable');
await sam.locator('[data-testid="item"][data-text="Bread (added offline)"]').waitFor({ timeout: 120_000 });

step('Android ticks Milk; Sam sees it');
await phone.locator('[data-testid="item"][data-text="Milk"] [data-testid="check"]').click();
await sam.getByTestId('done').getByText(`✓ ${PETE}`).waitFor(T);

step('Swipe left to delete on Android, then Undo; Sam sees both');
{
  const row = phone.locator('[data-testid="item"][data-text="Bread (added offline)"]');
  // a swipe right after scrolling can be read as part of the scroll; try again if it didn't take
  await retry(async () => {
    await row.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await sleep(600);
    const b = await row.boundingBox();
    const y = b.y + b.height / 2, x = b.x + b.width / 2;
    await phone.mouse.move(x, y);
    await phone.mouse.down();
    for (let i = 1; i <= 10; i++) { await phone.mouse.move(x - 16 * i, y + 1); await sleep(16); }
    await phone.mouse.up();
    await phone.getByTestId('undo-bar').waitFor({ timeout: 4000 });
  }, 3, 500);
  await sam.locator('[data-testid="item"][data-text="Bread (added offline)"]').waitFor({ state: 'detached', ...T });
  await phone.getByTestId('undo-bar').waitFor(T);
  adbShot('05-swipe-delete-undo-bar');
  await phone.getByTestId('undo').click();
  await sam.locator('[data-testid="item"][data-text="Bread (added offline)"]').waitFor(T);
}

step('Set a shared reminder on Android and check Android scheduled the alarm');
await phone.getByTestId('add-input').fill('Call the vet');
await phone.getByTestId('add-btn').click();
await phone.locator('[data-testid="item"][data-text="Call the vet"] [data-testid="item-bell"]').click();
await phone.getByTestId('reminder-option').first().click();
await phone.locator('[data-testid="item"][data-text="Call the vet"] [data-testid="reminder-chip"]').waitFor(T);
await sam.locator('[data-testid="item"][data-text="Call the vet"] [data-testid="reminder-chip"]').waitFor(T);
await retry(async () => {
  const pending = await phone.evaluate(() => (window).Capacitor.Plugins.LocalNotifications.getPending());
  if (!pending.notifications.length) throw new Error('no notification scheduled yet');
  console.log('scheduled notifications:', JSON.stringify(pending.notifications.map((n) => ({ title: n.title, at: n.schedule?.at }))));
}, 20);
console.log('alarm manager:', sh(`adb shell dumpsys alarm | grep -c ${PKG} || true`), 'entries for the app');
await sleep(500);
adbShot('06-reminder-set');

step('Sam turns on priorities and adds a High one; Android shows it in the High panel');
await sam.getByTestId('list-menu').click();
await sam.getByTestId('menu-edit').click();
await sam.getByTestId('priorities-toggle').check();
await sam.getByTestId('create-list').click();
await sam.getByTestId('prio-high').click();
await sam.getByTestId('add-input').fill('Plasters');
await sam.getByTestId('add-btn').click();
await phone.locator('[data-testid="item"][data-text="Plasters"][data-priority="high"]').waitFor(T);
await phone.evaluate(() => window.scrollTo(0, 0));
await sleep(500);
adbShot('06b-priority-panels');

step('Sam nudges Pete; the Android app shows it and opens the message');
await sam.getByTestId('nudge-btn').click();
await sam.getByTestId('nudge-text').fill('Pick up plasters please');
await sam.getByTestId('nudge-send').click();
await phone.getByTestId('nudge-arrival').waitFor(T);
await sleep(400);
adbShot('06c-nudge-arrives');
await phone.getByTestId('nudge-arrival').click();
await phone.getByTestId('nudge-message').getByText('Pick up plasters please').waitFor(T);
adbShot('06d-nudge-open');
await phone.getByTestId('nudge-open-list').click();
await phone.getByTestId('list-title').getByText('Groceries').waitFor(T);

step('Home screen on Android');
await phone.getByTestId('back').click();
await phone.locator('[data-testid="list-card"][data-name="Groceries"]').getByRole('img', { name: '2 of 5 done' }).waitFor(T);
await sleep(500);
adbShot('07-android-home');

step('Drag a list onto the bin on Android; Sam sees it go; Undo brings it back');
{
  const cardSel = '[data-testid="list-card"][data-name="Groceries"]';
  const b = await phone.locator(cardSel).boundingBox();
  const x = b.x + 40, y = b.y + b.height / 2;
  await phone.mouse.move(x, y);
  await phone.mouse.down();
  await sleep(600);
  const f = await phone.getByTestId('fab').boundingBox();
  const fx = f.x + f.width / 2, fy = f.y + f.height / 2;
  for (let i = 1; i <= 14; i++) await phone.mouse.move(x + ((fx - x) * i) / 14, y + ((fy - y) * i) / 14);
  await sleep(300);
  adbShot('08-drag-to-bin');
  await phone.mouse.up();
  await sam.locator(cardSel).waitFor({ state: 'detached', ...T });
  await phone.getByTestId('undo').click();
  await sam.locator(cardSel).waitFor(T);
  await phone.locator(cardSel).waitFor(T);
}

step('Activity tab on Android shows Sam\'s changes');
await phone.getByTestId('nav-inbox').click();
await phone.getByTestId('inbox-activity').click();
await phone.getByTestId('activity').getByText(`${SAM}`).first().waitFor(T);
await sleep(400);
adbShot('09-android-activity');
await phone.getByTestId('nav-home').click();

step('App survives a restart and stays signed in');
const phone2 = await launchApp();
await sleep(5000);
console.log('after restart, screen says:', JSON.stringify((await phone2.evaluate(() => document.body.innerText)).slice(0, 300)));
adbShot('10-after-restart');
await phone2.locator('[data-testid="list-card"][data-name="Groceries"]').waitFor(T);

if (EXPECT_UPDATE) {
  step('Update banner appears (a newer release exists on GitHub) and Install hands off to Android');
  await phone2.getByTestId('update-banner').waitFor({ timeout: 60_000 });
  await sleep(500);
  adbShot('11-update-banner');
  await phone2.getByTestId('update-banner').getByRole('button', { name: 'Install' }).click();
  // Fresh emulator: Android first asks to allow "Install unknown apps" for Planner.
  const resumed = await retry(() => {
    const a = sh('adb shell dumpsys activity activities | grep -m1 -E "topResumedActivity|mResumedActivity"');
    if (!/settings|packageinstaller/i.test(a)) throw new Error(a);
    return a;
  }, 20);
  console.log('installer hand-off:', resumed);
  await sleep(1500);
  adbShot('12-install-permission-prompt');
}

await device.close().catch(() => {});
await browser.close();
console.log('\n✅ Android emulator smoke test passed');
