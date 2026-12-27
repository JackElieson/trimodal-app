// The Balance view of Food in a real browser, at phone size, against the
// production build: no counts from the watch, then six weeks of meals, counts,
// sessions and two weigh-ins, and every card read back. Along the way a day is
// marked whole and part-logged on the athlete's word, and a count is made one
// that was read while its day was still running.
//
//   npm run e2e      builds, then runs this after the trends test
//
// The athlete reads imperial units. The dates are the real
// ones, so every expectation is worked out from today. Set SHOTS=<dir> to keep
// screenshots (SCHEME=dark for the dark theme).

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import puppeteer from 'puppeteer-core';

const SHOTS = process.env.SHOTS;
const CHROME =
	process.env.CHROME ??
	['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(
		(p) => existsSync(p)
	);
if (!CHROME) throw new Error('No Chrome found. Set CHROME to its path.');
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
if (!existsSync('build/index.js')) throw new Error('No build found. Run `npm run build` first (npm run e2e does).');

const ZONE = 'America/Denver';
const NOW = Date.now();
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(NOW);
/** The day `n` days before today, by the calendar. */
const ago = (n) => new Date(Date.parse(`${TODAY}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const weekday = (iso) => WEEKDAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()];
const short = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1].slice(0, 3)} ${Number(iso.slice(8, 10))}`;
const full = (iso) => `${weekday(iso)}, ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;
const dated = (iso) => `${weekday(iso).slice(0, 3)}, ${short(iso)}`;

const dir = mkdtempSync(join(tmpdir(), 'trimodal-balance-e2e-'));
const port = 6100 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${port}`;
const dbFile = join(dir, 'e2e.sqlite');
const app = spawn('node', ['build'], {
	env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), ORIGIN: BASE, TRIMODAL_DB: dbFile, TRIMODAL_TZ: ZONE, GARMIN_PERSONAL_API_KEY: '' },
	stdio: 'ignore'
});
const api = async (path, method = 'GET', body) => {
	const response = await fetch(BASE + path, {
		method,
		headers: body ? { 'content-type': 'application/json' } : undefined,
		body: body ? JSON.stringify(body) : undefined
	});
	return { status: response.status, ...(await response.json()) };
};
for (let i = 0; ; i++) {
	try {
		if ((await fetch(`${BASE}/api/health`)).ok) break;
	} catch {
		// not up yet
	}
	if (i > 60) throw new Error('The server did not start.');
	await new Promise((r) => setTimeout(r, 250));
}

// ---- Six weeks of food, counts, sessions and two weigh-ins ---------------------------
// Lifting on eight of the last 28 days, a run on four others (and one on a lifting day).
// The watch counted 2,900 kcal on a lifting day (2,100 resting, 800 active) and 2,600 on any other (2,100 and 500).
const LIFT_DAYS = [2, 5, 9, 12, 16, 19, 23, 26];
const RUN_DAYS = [2, 3, 10, 17, 24];
const COUNT_DAYS = 45;
// What was eaten: [kcal, protein] by days ago. Six days ago nothing; four days ago 600, under half of what was burned.
// Every day from 8 to 45 days ago: 2,000 and 110 g. Today: one meal so far, which is in none of it.
const WEEK_FOOD = { 1: [2200, 130], 2: [2500, 150], 3: [2100, 100], 4: [600, 30], 5: [2400, 140], 7: [1800, 90] };
let serial = 0;
const meal = (day, kcal, protein) => ({
	id: `balance-e2e-${String(++serial).padStart(4, '0')}`,
	day,
	loggedAtMs: Date.parse(`${day}T19:00:00Z`) + serial,
	name: 'Dinner',
	kcal,
	protein,
	carbs: 0,
	fat: 0,
	saturatedFat: 0,
	sugars: 0,
	fiber: 0,
	sodium: 0,
	ingredients: [],
	origin: 'typed'
});
const MEALS = [meal(TODAY, 777, 40)];
for (const [n, [kcal, protein]] of Object.entries(WEEK_FOOD)) MEALS.push(meal(ago(Number(n)), kcal, protein));
for (let n = 8; n <= COUNT_DAYS; n++) MEALS.push(meal(ago(n), 2000, 110));
// In kilograms, as stored: 28 days apart.
const WEIGHTS = [[29, 83.0], [1, 81.6]];
const PLAN = {
	// A pound a week.
	inputs: { dob: null, sex: 'male', activityLevel: 'moderately active', heightCm: 178, weightKg: 82, weightGoalKg: 77, direction: 'lose', changeKgPerWeek: 0.45359237 },
	targets: { calories: 2000, protein: 120, fat: 65, carbs: 250, waterMl: 1893 },
	suggested: { calories: 0, protein: 0, fat: 0, carbs: 0 }
};

let browser;
let page;
let failed = false;
try {
	// The first request makes the athlete. Give them imperial units.
	const first = (await api('/api/food/balance')).balance;
	assert.equal(first.today, TODAY, "the server's today is the athlete's");
	assert.equal(first.week.to, ago(1), 'the week ends yesterday');
	const sqlite = new Database(dbFile);
	const userId = sqlite.prepare('select id from users').get().id;
	const seconds = Math.floor(NOW / 1000);
	sqlite.prepare("insert into profiles (user_id, units, week_start, created_at, updated_at) values (?, 'imperial', 7, ?, ?)").run(userId, seconds, seconds);
	sqlite.close();

	// Nothing the page loads may come from another host.
	const outside = [];
	browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
	page = await browser.newPage();
	await page.setRequestInterception(true);
	page.on('request', (request) => {
		const url = request.url();
		if (url.startsWith(BASE) || url.startsWith('data:') || url.startsWith('blob:')) return void request.continue();
		outside.push(url);
		void request.abort();
	});
	page.on('pageerror', (e) => console.error('page error:', e.message));
	// Once the server is stopped on purpose, a failed request is what is being tested.
	let serverStopped = false;
	page.on('console', (m) => m.type() === 'error' && !serverStopped && console.error('console error:', m.text()));
	await page.setViewport({ width: 430, height: 932, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
	await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: process.env.SCHEME === 'dark' ? 'dark' : 'light' }]);
	const shot = async (name, whole = false) => {
		if (!SHOTS) return;
		await page.evaluate(() => window.scrollTo(0, 0));
		// The tab bar is fixed to the screen, so a picture of the whole page would have it across the middle.
		const hidden = whole ? await page.addStyleTag({ content: 'nav[aria-label="Main"] { display: none !important; }' }) : null;
		await page.screenshot({ path: join(SHOTS, `balance-${name}.png`), fullPage: whole });
		await hidden?.evaluate((el) => el.remove());
	};
	const text = async () => (await page.evaluate(() => document.body.innerText)).toLowerCase();
	const sees = async (needle) => (await text()).includes(needle.toLowerCase());
	const waitText = (needle, timeout = 15_000) =>
		page.waitForFunction((n) => document.body.innerText.toLowerCase().includes(n), { timeout }, needle.toLowerCase());
	/** What one card says, lower-cased and on one line. */
	const card = (label) =>
		page.$eval(`section[aria-label="${label}"]`, (el) => el.innerText.toLowerCase().replace(/\s+/g, ' '));
	const cardSays = async (label, needle) =>
		assert.ok((await card(label)).includes(needle.toLowerCase()), `the ${label} card says "${needle}"; it says: ${await card(label)}`);
	const tap = async (selector) => {
		const el = await page.waitForSelector(selector);
		await el.evaluate((node) => node.scrollIntoView({ block: 'center' }));
		await el.click();
	};
	const fits = async (where) =>
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${where} fits the phone's width`);
	const labelled = (label) => `[aria-label="${label}"]`;
	const reload = async (waitFor = 'Eaten against burned') => {
		await page.reload({ waitUntil: 'networkidle0' });
		await waitText(waitFor);
	};

	const WEEK = 'Eaten against burned';
	const BURNED = 'Burned over 28 days';
	const KINDS = 'By kind of day';
	const SCALE = 'Against the scale';

	// ---- No count from the watch ------------------------------------------------------
	await page.goto(`${BASE}/food`, { waitUntil: 'networkidle0' });
	await waitText('Nothing logged for this day.');
	await tap('nav[aria-label="Food views"] a[href="/food/balance"]');
	await waitText('No count from the watch');
	assert.equal(
		await page.$eval('nav[aria-label="Food views"] a[aria-current="page"]', (el) => el.innerText.trim()),
		'Balance',
		'the row of views shows which one is open'
	);
	assert.deepEqual(
		await page.$$eval('nav[aria-label="Food views"] a', (els) => els.map((el) => el.innerText.trim())),
		['Day', 'Trends', 'Balance']
	);
	assert.ok(await page.$('nav[aria-label="Main"] a[href="/food"][aria-current="page"]'), 'the tab bar is here, on Food');
	assert.ok(await sees('the watch has no count for any of the 28 days before today. Counts arrive with the Garmin sync.'));
	assert.ok(await page.$('main a[href="/settings/garmin"]'), 'the way to the Garmin screen is offered');
	for (const absent of [WEEK, BURNED, KINDS, SCALE]) {
		assert.equal(await page.$(`section[aria-label="${absent}"]`), null, `with no counts there is no ${absent} card`);
	}
	await fits('The page with no counts');
	await shot('1-no-counts');

	// ---- Six weeks arrive ---------------------------------------------------------------
	assert.equal((await api('/api/food/plan', 'PUT', PLAN)).status, 200);
	for (const m of MEALS) assert.equal((await api('/api/food/meals', 'POST', m)).status, 201, `the meal on ${m.day} is stored`);
	for (const [n, kg] of WEIGHTS) {
		assert.equal((await api('/api/food/weight', 'PUT', { day: ago(n), weightKg: kg, measuredAtMs: Date.parse(`${ago(n)}T14:00:00Z`) })).status, 200);
	}
	// What the watch would have brought: a count for each day, read now, and the sessions.
	const watch = new Database(dbFile);
	const putCount = watch.prepare(
		"insert into daily_readings (user_id, day, kcal_resting, kcal_active, kcal_total, source, updated_at) values (?, ?, 2100, ?, ?, 'garmin', ?)"
	);
	for (let n = 1; n <= COUNT_DAYS; n++) {
		const lifted = LIFT_DAYS.includes(n);
		putCount.run(userId, ago(n), lifted ? 800 : 500, lifted ? 2900 : 2600, seconds);
	}
	const putLift = watch.prepare(
		'insert into strength_sessions (id, user_id, start_time, duration_min, rpe, srpe, created_at, updated_at) values (?, ?, ?, 45, 7, 315, ?, ?)'
	);
	// 18:00 UTC is late morning in Denver; the run on a lifting day is after it.
	for (const n of LIFT_DAYS) putLift.run(`lift-${n}`, userId, Date.parse(`${ago(n)}T18:00:00Z`) / 1000, seconds, seconds);
	const putRun = watch.prepare(
		"insert into sessions (id, user_id, sport, start_time, duration_min, rpe, srpe, created_at, updated_at) values (?, ?, 'run', ?, 30, 5, 150, ?, ?)"
	);
	for (const n of RUN_DAYS) putRun.run(`run-${n}`, userId, Date.parse(`${ago(n)}T22:00:00Z`) / 1000, seconds, seconds);
	// A session today, which is in none of it.
	putRun.run('run-today', userId, Math.floor(NOW / 1000) - 60, seconds, seconds);
	watch.close();
	await reload();

	// ---- Seven days --------------------------------------------------------------------------
	await cardSays(WEEK, `${short(ago(7))} to ${short(ago(1))}, the 7 days before today.`);
	// Compared: 1, 2, 3, 5 and 7 days ago. Eaten 11,000 / 5; burned (3 x 2,600 + 2 x 2,900) / 5.
	await cardSays(WEEK, 'eaten a day 2,200 burned a day 2,720 difference 520 under burned');
	await cardSays(WEEK, 'the three figures are means over the 5 whole days the watch has a count for. the grey column is a part-logged day, left out of the figures. today is left out: its food is unfinished and the watch is still counting it.');
	assert.deepEqual(
		await page.$$eval(`section[aria-label="${WEEK}"] .legend li`, (els) => els.map((el) => el.innerText.trim())),
		['Eaten', 'Eaten, part-logged', 'Burned, by the watch']
	);
	// Yesterday's column is the one described until another is picked.
	await cardSays(WEEK, `${dated(ago(1))} · eaten 2,200 kcal · burned 2,600 · 400 under no session · 2,100 resting, 500 active`);
	// Seven columns, each with the watch's count across it, and each saying what it is.
	const slot = (name) => `section[aria-label="${WEEK}"] button${labelled(name)}`;
	const NAMES = {
		1: `${full(ago(1))}: eaten 2,200 kcal · burned 2,600 · 400 under`,
		2: `${full(ago(2))}: eaten 2,500 kcal · burned 2,900 · 400 under`,
		4: `${full(ago(4))}: eaten 600 kcal, part-logged · burned 2,600`,
		6: `${full(ago(6))}: nothing logged · burned 2,600`
	};
	assert.equal(await page.$$eval(`section[aria-label="${WEEK}"] button.slot`, (els) => els.length), 7);
	assert.equal(await page.$$eval(`section[aria-label="${WEEK}"] button.slot .at`, (els) => els.length), 7, 'every day has its count drawn');
	for (const name of Object.values(NAMES)) assert.ok(await page.$(slot(name)), `a column is named "${name}"`);
	// The scale tops out at 3,500 (2,900 x 1.05 = 3,045), and a count of 2,900 is drawn 82.9% of the way up it.
	assert.equal(await page.$eval(`section[aria-label="${WEEK}"] .rule:not(.base) .tick`, (el) => el.innerText.trim()), '3,500');
	assert.ok((await page.$eval(`${slot(NAMES[2])} .at`, (el) => el.style.bottom)).startsWith('82.85'), 'the line is at the height of the count');
	assert.ok((await page.$eval(`${slot(NAMES[2])} .bar`, (el) => el.style.height)).startsWith('71.42'), 'the column is at the height of what was eaten');
	// A whole day's column and a part-logged day's differ in colour, and each says which it is.
	const columnColour = (name) => page.$eval(`${slot(name)} .part`, (el) => el.style.background);
	assert.equal(await columnColour(NAMES[1]), 'var(--viz-accent)');
	assert.equal(await columnColour(NAMES[4]), 'var(--viz-muted)');
	assert.equal(await page.$(`${slot(NAMES[6])} .part`), null, 'a day with nothing logged has no column, only the count');
	// Picking a day prints its figures and what it held, and Open goes to it.
	await tap(slot(NAMES[4]));
	await cardSays(WEEK, `${dated(ago(4))} · eaten 600 kcal, part-logged · burned 2,600 no session`);
	await tap(slot(NAMES[6]));
	await cardSays(WEEK, `${dated(ago(6))} · nothing logged · burned 2,600`);
	await tap(slot(NAMES[2]));
	await cardSays(WEEK, `${dated(ago(2))} · eaten 2,500 kcal · burned 2,900 · 400 under lift 45 min, run 30 min · 2,100 resting, 800 active`);
	await shot('2-week');
	await tap(`section[aria-label="${WEEK}"] a.open`);
	await waitText('1 logged');
	assert.equal(new URL(page.url()).search, `?day=${ago(2)}`, 'Open goes to the day picked');
	await tap('nav[aria-label="Food views"] a[href="/food/balance"]');
	await waitText(WEEK);

	// ---- Twenty-eight days of counts ------------------------------------------------------------
	await cardSays(BURNED, `what the watch counted, ${short(ago(28))} to ${short(ago(1))}.`);
	// (8 x 2,900 + 20 x 2,600) / 28 = 2,685.7; active (8 x 800 + 20 x 500) / 28 = 585.7.
	await cardSays(BURNED, '2,686 kcal a day · over 28 days · 2,100 resting, 586 active');
	await cardSays(BURNED, 'the calorie target is 2,000 kcal: 686 under that.');
	await cardSays(BURNED, 'the plan is to lose 1.0 lb a week, which at 3,500 kcal a pound is 500 kcal a day.');

	// ---- By kind of day ----------------------------------------------------------------------------
	const kinds = await page.$$eval(`section[aria-label="${KINDS}"] .kinds li`, (els) => els.map((el) => el.innerText.replace(/\s+/g, ' ').trim()));
	assert.deepEqual(kinds, [
		// Eaten: (2,500 + 2,400 + 6 x 2,000) / 8 = 2,112.5; protein (150 + 140 + 6 x 110) / 8 = 118.75.
		// 81.6 kg is 179.9 lb, and 119 / 179.897 = 0.66.
		`Lifting days 8 days Burned 2,900 kcal a day. Eaten 2,113 kcal and 119 g of protein a day, over 8 whole days. Food is logged on 8 of the 8 lifting days, and the 120 g protein target was met on 2. 119 g a day on lifting days is 0.66 g per pound of body weight, at the 179.9 lb weighed on ${short(ago(1))}.`,
		// (2,100 + 3 x 2,000) / 4; (100 + 3 x 110) / 4 = 107.5.
		'Other training days 4 days Burned 2,600 kcal a day. Eaten 2,025 kcal and 108 g of protein a day, over 4 whole days.',
		// Sixteen days, of which one is part-logged and one has nothing: (2,200 + 1,800 + 12 x 2,000) / 14; (130 + 90 + 12 x 110) / 14.
		'Days with no session 16 days Burned 2,600 kcal a day. Eaten 2,000 kcal and 110 g of protein a day, over 14 whole days.'
	]);

	// ---- Against the scale ---------------------------------------------------------------------------
	// From 29 days ago up to 2 days ago: 28 days, 26 of them compared. Eaten less burned adds up to -17,200: -661.5 a day.
	// 662 x 28 / 3,500 = 5.30 lb. The scale: 1.4 kg is 3.09 lb. They differ by 2.21 lb: x 3,500 / 28 = 276.
	assert.deepEqual(
		await page.$$eval(`section[aria-label="${SCALE}"] .lines p`, (els) => els.map((el) => el.innerText.trim())),
		[
			`From ${short(ago(29))} to ${short(ago(1))}, eaten came to 662 kcal a day under burned, over the 26 whole days of those 28 that the watch has a count for.`,
			'At 3,500 kcal a pound that is 5.3 lb down over the 28 days. The scale reads 3.1 lb down.',
			'The two differ by 2.2 lb, about 280 kcal a day.'
		]
	);
	assert.ok(await sees('A day is read as part-logged when its food comes to under half of what the watch counted burned that day'));
	await fits('The balance page');
	await shot('3-whole-page', true);

	// ---- Today is in none of it -------------------------------------------------------------------------
	const balance = (await api('/api/food/balance')).balance;
	assert.deepEqual(balance.week.days.map((d) => d.day), [7, 6, 5, 4, 3, 2, 1].map(ago));
	assert.equal(balance.month.kinds.reduce((sum, row) => sum + row.days, 0), 28);
	assert.ok(!(await text()).includes('777'), "today's one meal is nowhere on the page");

	// ---- The athlete's word about a day ---------------------------------------------------------------
	const mark = (day, logged) => api('/api/food/day/logged', 'PUT', { day, logged });
	// Four days ago marked whole: six compared days. Eaten 11,600 / 6 = 1,933.3; burned 16,200 / 6.
	assert.equal((await mark(ago(4), 'whole')).status, 200);
	await reload();
	await cardSays(WEEK, 'eaten a day 1,933 burned a day 2,700 difference 767 under burned');
	await cardSays(WEEK, 'the three figures are means over the 6 whole days the watch has a count for. today is left out');
	assert.ok(!(await card(WEEK)).includes('grey'), 'with no part-logged day, nothing is said of grey columns');
	assert.deepEqual(
		await page.$$eval(`section[aria-label="${WEEK}"] .legend li`, (els) => els.map((el) => el.innerText.trim())),
		['Eaten', 'Burned, by the watch']
	);
	assert.equal(await columnColour(`${full(ago(4))}: eaten 600 kcal · burned 2,600 · 2,000 under`), 'var(--viz-accent)');
	// It is a whole day with no session now: (28,000 + 600) / 15 = 1,906.7; (1,540 + 30) / 15 = 104.7.
	await cardSays(KINDS, 'eaten 1,907 kcal and 105 g of protein a day, over 15 whole days.');
	assert.equal((await mark(ago(4), null)).status, 200);

	// Three days marked part-logged: two compared days are left (2 and 7 days ago), too few for a week's figures.
	for (const n of [1, 3, 5]) assert.equal((await mark(ago(n), 'part')).status, 200);
	await reload();
	await cardSays(WEEK, 'whole days 2 of 7 part-logged 4 nothing logged 1');
	await cardSays(WEEK, "2 of these 7 days are whole days the watch has a count for. a week's figures start at 4.");
	await cardSays(WEEK, 'grey columns are part-logged days, left out of the figures.');
	assert.ok(!(await card(WEEK)).includes('eaten a day'), 'with too few days there are no means');
	await fits('A week with too few days');
	await shot('4-too-few-days');
	for (const n of [1, 3, 5]) assert.equal((await mark(ago(n), null)).status, 200);

	// ---- A count read while its day was still running ---------------------------------------------------
	// Yesterday's count as it would be had the last sync been at noon yesterday: not a day's burning, so not used.
	const clock = new Database(dbFile);
	const setReadAt = clock.prepare('update daily_readings set updated_at = ? where user_id = ? and day = ?');
	setReadAt.run(Date.parse(`${ago(1)}T19:00:00Z`) / 1000, userId, ago(1));
	clock.close();
	await reload();
	assert.equal(await page.$$eval(`section[aria-label="${WEEK}"] button.slot .at`, (els) => els.length), 6, 'that day has no count drawn');
	await cardSays(WEEK, `${dated(ago(1))} · eaten 2,200 kcal · no count from the watch no session`);
	// Compared: 2, 3, 5 and 7 days ago. Eaten 8,800 / 4; burned (2 x 2,900 + 2 x 2,600) / 4.
	await cardSays(WEEK, 'eaten a day 2,200 burned a day 2,750 difference 550 under burned');
	await cardSays(WEEK, 'the three figures are means over the 4 whole days the watch has a count for.');
	// (75,200 - 2,600) / 27 = 2,688.9.
	await cardSays(BURNED, '2,689 kcal a day · over 27 days');
	const again = new Database(dbFile);
	again.prepare('update daily_readings set updated_at = ? where user_id = ? and day = ?').run(seconds, userId, ago(1));
	again.close();
	await reload();
	await cardSays(WEEK, 'eaten a day 2,200 burned a day 2,720 difference 520 under burned');

	assert.deepEqual(outside, [], 'the page asked nothing of another host');

	// ---- With the server gone ------------------------------------------------------------------------------
	serverStopped = true;
	await new Promise((done) => {
		app.once('exit', done);
		app.kill();
	});
	await tap('nav[aria-label="Food views"] a[href="/food/trends"]');
	await waitText("Can't reach the server, so this could not be loaded.");
	await tap('nav[aria-label="Food views"] a[href="/food/balance"]');
	await waitText("Can't reach the server, so this could not be loaded.");
	assert.equal(await page.$(`section[aria-label="${WEEK}"]`), null, 'with the server gone the page shows no figures it cannot stand behind');

	console.log(`Balance e2e passed (${MEALS.length} meals, ${COUNT_DAYS} counts, ${LIFT_DAYS.length + RUN_DAYS.length + 1} sessions and ${WEIGHTS.length} weigh-ins).`);
} catch (e) {
	failed = true;
	console.error(e);
	console.error(await page?.evaluate(() => `${location.pathname}${location.search}\n${document.body.innerText}`).catch(() => ''));
	if (SHOTS) await page?.screenshot({ path: join(SHOTS, 'balance-failure.png'), fullPage: true }).catch(() => {});
} finally {
	await browser?.close();
	if (app.exitCode === null && app.signalCode === null) {
		await new Promise((done) => {
			app.once('exit', done);
			app.kill();
		});
	}
	rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
