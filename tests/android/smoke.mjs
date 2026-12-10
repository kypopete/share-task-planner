// Runs the real APK on an Android emulator (GitHub Actions) and drives it alongside a second "phone"
// (desktop Chromium), both talking to the Firebase emulators. Screenshots land in test-results/android/.
import { chromium, devices } from '@playwright/test';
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

async function retry(fn, tries = 30, wait = 1000) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) { if (i >= tries) throw e; await sleep(wait); }
  }
}

step('launch app');
sh(`adb shell am force-stop ${PKG}`);
sh(`adb shell am start -W -n ${PKG}/.MainActivity`);
const pid = await retry(() => { const p = sh(`adb shell pidof ${PKG}`); if (!p) throw new Error('no pid'); return p; });
sh(`adb forward tcp:9333 localabstract:webview_devtools_remote_${pid}`);
const cdp = await retry(() => chromium.connectOverCDP('http://127.0.0.1:9333'));
const phone = await retry(async () => {
  const p = cdp.contexts().flatMap((c) => c.pages()).find((x) => x.url().startsWith('http://localhost'));
  if (!p) throw new Error('webview page not ready');
  return p;
});
phone.setDefaultTimeout(30_000);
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
const code = (await phone.getByTestId('invite-code').innerText()).trim();
console.log('invite code', code);

step('Sam signs up on a second device (browser) and joins');
const browser = await chromium.launch();
const sam = await (await browser.newContext({ ...devices['Pixel 7'] })).newPage();
sam.setDefaultTimeout(30_000);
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
adbShot('04-offline-edit');
sh('adb shell cmd connectivity airplane-mode disable');
await sam.locator('[data-testid="item"][data-text="Bread (added offline)"]').waitFor({ timeout: 120_000 });

step('Android ticks Milk; Sam sees it');
await phone.locator('[data-testid="item"][data-text="Milk"] [data-testid="check"]').click();
await sam.getByTestId('done').getByText(`✓ ${PETE}`).waitFor(T);

step('Home screen on Android');
await phone.getByTestId('back').click();
await phone.locator('[data-testid="list-card"][data-name="Groceries"]').getByRole('img', { name: '2 of 3 done' }).waitFor(T);
await sleep(500);
adbShot('05-android-home');

step('App survives a restart and stays signed in');
sh(`adb shell am force-stop ${PKG}`);
await cdp.close().catch(() => {});
sh(`adb shell am start -W -n ${PKG}/.MainActivity`);
const pid2 = await retry(() => { const p = sh(`adb shell pidof ${PKG}`); if (!p) throw new Error('no pid'); return p; });
sh(`adb forward --remove tcp:9333 || true`);
sh(`adb forward tcp:9333 localabstract:webview_devtools_remote_${pid2}`);
const cdp2 = await retry(() => chromium.connectOverCDP('http://127.0.0.1:9333'));
const phone2 = await retry(async () => {
  const p = cdp2.contexts().flatMap((c) => c.pages()).find((x) => x.url().startsWith('http://localhost'));
  if (!p) throw new Error('webview page not ready');
  return p;
});
await phone2.locator('[data-testid="list-card"][data-name="Groceries"]').waitFor(T);

if (EXPECT_UPDATE) {
  step('Update banner appears (a newer release exists on GitHub) and Install hands off to Android');
  await phone2.getByTestId('update-banner').waitFor({ timeout: 60_000 });
  await sleep(500);
  adbShot('06-update-banner');
  await phone2.getByTestId('update-banner').getByRole('button', { name: 'Install' }).click();
  // Fresh emulator: Android first asks to allow "Install unknown apps" for Planner.
  const resumed = await retry(() => {
    const a = sh('adb shell dumpsys activity activities | grep -m1 -E "topResumedActivity|mResumedActivity"');
    if (!/settings|packageinstaller/i.test(a)) throw new Error(a);
    return a;
  }, 20);
  console.log('installer hand-off:', resumed);
  await sleep(1500);
  adbShot('07-install-permission-prompt');
}

await cdp2.close().catch(() => {});
await browser.close();
console.log('\n✅ Android emulator smoke test passed');
