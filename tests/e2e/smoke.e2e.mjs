#!/usr/bin/env node
/*
 * End-to-end smoke test through the real UI (production build + real API + seeded DB).
 *   CHROME_PATH=/path/to/chrome BASE_URL=http://localhost:4173 node tests/e2e/smoke.e2e.mjs
 * Requires a built client, API and seeded test database. See README for the local setup.
 */
import puppeteer from 'puppeteer-core';
import * as OTPAuth from 'otpauth';
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';

const local = {};
dotenv.config({ path: fileURLToPath(new URL('../../.env.test', import.meta.url)), processEnv: local });
const BASE = process.env.BASE_URL || local.BASE_URL || 'http://localhost:4173';
const exe = process.env.CHROME_PATH || local.CHROME_PATH;
if (!exe) { console.error('Set CHROME_PATH to a Chrome/Chromium binary'); process.exit(2); }
const browser = await puppeteer.launch({ executablePath: exe, headless: true, args: ['--disable-gpu', ...(process.env.CHROME_ARGS ? process.env.CHROME_ARGS.split(' ') : [])] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 900 });
const consoleErrors = [];
const authCalls = [];
page.on('response', (response) => {
  const path = new URL(response.url()).pathname;
  if (path.startsWith('/api/auth/')) authCalls.push([path, response.status()]);
});
page.on('console', (m) => { if (m.type() === 'error' && !/tile\.openstreetmap|net::ERR|Failed to load resource/.test(m.text())) consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(e.message));
await page.evaluateOnNewDocument(() => localStorage.setItem('hi-consent', JSON.stringify({ v: 1, preferences: true, at: 'e2e' })));

let step = 0;
const ok = (msg) => console.log(`  ✓ ${++step}. ${msg}`);
const fail = (msg) => { console.error(`  ✗ ${msg}`); throw new Error(msg); };
const waitText = async (re, timeout = 15000) => { await page.waitForFunction((src) => new RegExp(src, 'i').test(document.body.innerText), { timeout }, re.source); };
// Prefers controls inside an open dialog, then <main>, then the whole page (e.g. the compare tray).
const clickButton = async (re) => {
  const handle = await page.waitForFunction((src) => {
    const scopes = [document.querySelector('dialog[open]'), document.querySelector('main'), document].filter(Boolean);
    for (const sc of scopes) { const el = [...sc.querySelectorAll('button, a')].find((b) => new RegExp(src, 'i').test(b.innerText.trim()) && b.offsetParent !== null && !b.disabled); if (el) return el; }
    return null;
  }, { timeout: 15000 }, re.source);
  await handle.asElement().click();
};
const fill = async (label, value) => {
  const id = await page.waitForFunction((l) => { const lab = [...document.querySelectorAll('label')].find((x) => x.innerText.trim() === l); return lab?.htmlFor || null; }, { timeout: 10000 }, label);
  const sel = `[id="${await id.jsonValue()}"]`;
  await page.focus(sel); await page.$eval(sel, (el) => el.select?.());
  await page.type(sel, value, { delay: 20 });
  const got = await page.$eval(sel, (el) => el.value);
  if (got.replace(/\s/g, '') !== value.replace(/\s/g, '')) throw new Error(`Unexpected input value for "${label}"`);
};

const email = `e2e${Date.now()}@example.com`; const PW = 'Correct-Horse-9-Battery';
try {
  console.log(`HomeIntel E2E against ${new URL(BASE).origin}`);
  await page.goto(`${BASE}/register`, { waitUntil: 'networkidle0' });
  if (authCalls.length !== 1 || authCalls[0][0] !== '/api/auth/session' || authCalls[0][1] !== 200) fail('unexpected guest authentication traffic');
  ok('one anonymous session check, no failed requests or refresh');
  await fill('Name', 'E2E Tester'); await fill('Email', email); await fill('Password', PW);
  await clickButton(/^create account$/); await page.waitForFunction(() => location.pathname === '/account', { timeout: 15000 });
  ok('registered through the form and landed on Account');
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  if (/token|jwt|Correct-Horse/i.test(stored)) fail('credentials found in browser storage'); ok('no tokens or passwords in browser storage');

  await clickButton(/set up two-factor/); await waitText(/enter this key manually/);
  const secret = await page.evaluate(() => [...document.querySelectorAll('p')].find((p) => /^[A-Z2-7]{16,}$/.test(p.innerText.trim()))?.innerText.trim());
  if (!secret) fail('MFA secret not displayed');
  const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret), digits: 6, period: 30 });
  await fill('6-digit code', totp.generate()); await clickButton(/confirm and turn on/); await waitText(/save these recovery codes/);
  ok('enabled two-factor sign-in with a real TOTP code; recovery codes shown once');
  await clickButton(/i have saved them/);

  const context = page.browserContext();
  const access = (await context.cookies()).find((c) => c.name === 'hi_at');
  if (!access?.httpOnly) fail('missing HttpOnly access cookie');
  await context.deleteCookie(access);
  authCalls.length = 0;
  await page.reload({ waitUntil: 'networkidle0' });
  await waitText(/sign out/);
  const rotations = authCalls.filter(([path]) => path === '/api/auth/refresh');
  if (rotations.length !== 1 || rotations[0][1] !== 200) fail('expected one successful rotation');
  ok('missing access cookie recovered with one refresh and account stayed protected');

  await page.goto(`${BASE}/`, { waitUntil: 'networkidle2' });
  await page.type('[data-search-input="true"]', 'kothr'); await page.waitForSelector('[role="option"]', { timeout: 10000 });
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  await page.waitForFunction(() => location.pathname.startsWith('/neighborhood/'), { timeout: 10000 }); await waitText(/category scores/);
  ok('searched with the keyboard combobox and opened a profile');
  const slug = page.url().split('/neighborhood/')[1];
  const scoreAlt = await page.$eval('[role="img"][aria-label*="out of 100"]', (e) => e.getAttribute('aria-label'));
  ok(`profile score has a text alternative: "${scoreAlt}"`);

  await clickButton(/^save$/); await waitText(/^saved$|\nsaved\n/m).catch(() => {});
  await page.waitForFunction(() => [...document.querySelectorAll('button[aria-pressed="true"]')].some((b) => /saved/i.test(b.innerText)), { timeout: 10000 });
  ok('saved the neighborhood');
  await clickButton(/add to compare/);
  await page.goto(`${BASE}/explore`, { waitUntil: 'networkidle2' });
  await page.waitForSelector('.leaflet-container .hi-pin', { timeout: 10000 });
  ok('Leaflet rendered score markers on Explore');
  const other = await page.$$eval('button[aria-label^="Add "][aria-label$=" to compare"]', (bs) => bs[0]?.getAttribute('aria-label'));
  await page.click(`button[aria-label="${other}"]`);
  await page.click('aside[aria-label="Compare tray"] a');
  await page.waitForSelector('table caption', { timeout: 15000 });
  await page.waitForFunction(() => /category scores for each neighborhood/i.test(document.querySelector('table caption')?.innerText ?? ''), { timeout: 15000 });
  ok('built a comparison from the compare tray');

  await clickButton(/create report/); await page.waitForSelector('dialog[open]');
  await page.evaluate(() => [...document.querySelectorAll('dialog[open] button')].find((b) => /create report/i.test(b.innerText)).click());
  await page.waitForFunction(() => location.pathname.startsWith('/report/'), { timeout: 20000 }); await waitText(/at a glance/);
  ok('created a comparison report snapshot');
  await clickButton(/^share$/); await clickButton(/create link/); await waitText(/anyone with this link/);
  const shareUrl = await page.evaluate(() => document.querySelector('dialog[open] code').innerText.trim());
  ok('created a share link');

  const anon = await browser.createBrowserContext().catch(() => null);
  const p2 = anon ? await anon.newPage() : await browser.newPage();
  if (!anon) { const c = await p2.createCDPSession(); await c.send('Network.clearBrowserCookies'); }
  await p2.goto(shareUrl, { waitUntil: 'networkidle2' });
  const pub = await p2.evaluate(() => document.body.innerText);
  if (!/read-only/i.test(pub) || /E2E Tester|@example\.com/.test(pub)) fail('public report missing or leaks identity');
  ok('shared report opens anonymously, read-only, without owner identity');
  await p2.close();
  if (!anon) { await page.reload({ waitUntil: 'networkidle2' }); } // session cookies were cleared above; re-login below covers it

  await page.goto(`${BASE}/account`, { waitUntil: 'networkidle2' });
  if (/sign in/i.test(await page.evaluate(() => document.querySelector('main').innerText.slice(0, 40)))) { /* already signed out */ } else { await clickButton(/^sign out$/); }
  await page.waitForFunction(() => location.pathname === '/' || location.pathname === '/login', { timeout: 10000 });
  ok('signed out');
  await page.goto(`${BASE}/login?next=/saved`, { waitUntil: 'networkidle2' });
  await fill('Email', email); await fill('Password', PW); await clickButton(/^sign in$/);
  await waitText(/authenticator app/);
  await new Promise((r) => setTimeout(r, Math.max(0, 31000 - (Date.now() % 30000)))); // next TOTP step (codes are single-use)
  await fill('Authenticator code', totp.generate()); await clickButton(/verify and sign in/);
  await page.waitForFunction(() => location.pathname === '/saved', { timeout: 15000 }); await waitText(new RegExp(slug.split('-')[0]));
  ok('signed in again with password + TOTP and was returned to Saved, with the saved item present');

  await page.goto(`${BASE}/ai`, { waitUntil: 'networkidle2' });
  await page.type('input[placeholder="Choose a locality for research"]', 'kothr');
  await page.waitForSelector('[role="option"]');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  await waitText(/add a document/i);
  await page.click('section[aria-labelledby="docs-title"] summary');
  await fill('Document title', 'Fictional timetable');
  await fill('Source or publisher', 'Synthetic browser fixture');
  await fill('License or permission', 'Test use');
  await page.$eval('input[name="publishedAt"]', (el) => { el.value = '2025-01-01'; });
  await fill('Document text', 'The pharmacy opens on Sunday in this fictional example.');
  await clickButton(/^index document$/);
  await waitText(/Fictional timetable · ready/i);
  ok('indexed a synthetic private document through BullMQ');
  await fill('Ask your documents', 'weekend chemist');
  await clickButton(/^find evidence$/);
  await clickButton(/D1 · Fictional timetable/);
  await waitText(/Characters 0.*Revision/);
  ok('retrieved a synonym match locally and opened its source citation');
  const checkRecommendations = async (expected) => {
    const button = await page.waitForFunction(() => [...document.querySelectorAll('main button')].find((el) =>
      /^recommend nearby$/i.test(el.innerText.trim()) && !el.disabled));
    await button.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/api/ai/recommendations'), { timeout: 10000 }),
      button.asElement().click(),
    ]);
    if (!res.ok()) fail('recommendation request returned ' + res.status());
    const result = (await res.json()).data;
    if (result.radiusM !== expected || result.abstained !== (expected === 10000)) {
      fail('unexpected recommendation result for radius ' + result.radiusM + ' with ' + result.considered + ' candidates');
    }
  };
  await checkRecommendations(10000);
  await waitText(/no nearby alternatives with enough evidence/i);
  await page.select('select[name="radius"]', '15');
  await checkRecommendations(15000);
  await waitText(/ranked by your priorities/i);
  await waitText(/Hinjewadi/i);
  ok('rendered nearby alternatives from saved priorities');

  await waitText(/strong match/i);
  if (process.env.PORTFOLIO === '1' && BASE === 'http://127.0.0.1:5001') {
    await page.$eval('section[aria-labelledby="docs-title"] details', el => { el.open = false; });
    await page.setViewport({ width: 1280, height: 1300 });
    await page.$eval('section[aria-labelledby="docs-title"]', el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.evaluate(() => document.fonts.ready);
    await (await page.$('section[aria-labelledby="docs-title"]')).screenshot({ path: 'docs/research.png' });
  }
  await page.setViewport({ width: 375, height: 812 });
  await page.waitForSelector('aside[aria-labelledby="hist-h"] button');
  if (await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)) fail('Research overflows on mobile');
  await page.$eval('aside[aria-labelledby="hist-h"] button', el => el.click());
  await page.waitForSelector('section[aria-labelledby="answer-h"] button');
  await page.waitForFunction(() => document.querySelector('section[aria-labelledby="answer-h"]').innerText.includes('Extracted locally'));
  ok('reopened local history on a 375px screen without horizontal overflow');
  await page.setViewport({ width: 1280, height: 900 });
  const fixture = await browser.newPage();
  await fixture.setContent('<p>The fictional reading room opens every Monday morning.</p>');
  const bytes = await fixture.pdf();
  await fixture.close();
  await page.$eval('section[aria-labelledby="docs-title"] details', el => { el.open = true; });
  await fill('Document title', 'Fictional PDF');
  await fill('Source or publisher', 'Synthetic browser fixture');
  await fill('License or permission', 'Test use');
  await page.$eval('input[name="publishedAt"]', el => { el.value = '2025-01-01'; });
  await page.$eval('section[aria-labelledby="docs-title"] input[type="checkbox"]', el => el.click());
  await page.waitForSelector('input[name="file"]');
  await page.$eval('input[name="file"]', (el, data) => {
    const view = el.ownerDocument.defaultView;
    const transfer = new view.DataTransfer();
    transfer.items.add(new view.File([new Uint8Array(data)], 'fixture.pdf', { type: 'application/pdf' }));
    el.files = transfer.files;
  }, Array.from(bytes));
  await clickButton(/^index document$/);
  await waitText(/Fictional PDF · ready/i);
  ok('indexed a synthetic Chrome-generated PDF through the private upload form');

  if (consoleErrors.length) fail(`${consoleErrors.length} console or runtime errors`);
  ok('no console or runtime errors');
  console.log(`\nE2E PASSED (${step} checks)`);
} catch (e) {
  console.error(`\nE2E FAILED at step ${step + 1}: ${e.message}`);
  // A failure may leave recovery codes, a share URL or enrollment QR visible.
  process.exitCode = 1;
} finally { await browser.close(); }
