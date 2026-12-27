// The Food trends page in a real browser, at phone size, against the
// production build: an empty log, then six weeks of meals and weigh-ins put in
// through the API, and every card read back. Along the way a day is read as
// part-logged (by the target, by the watch's count, and on the athlete's word)
// and the week is followed as its whole days go from five to six to three.
//
//   npm run e2e      builds, then runs this after the Food test
//
// The athlete reads imperial units and starts the week on Sunday.
// The dates are the real ones, so every expectation is worked out from
// today. Set SHOTS=<dir> to keep screenshots (SCHEME=dark for the dark theme).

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
const short = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1].slice(0, 3)} ${Number(iso.slice(8, 10))}`;
const full = (iso) => `${WEEKDAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()]}, ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;
const monthTitle = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const monthsBetween = (from, to) => (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));
const lb = (kg) => (kg * 2.20462).toFixed(1);

const dir = mkdtempSync(join(tmpdir(), 'trimodal-trends-e2e-'));
const port = 6000 + Math.floor(Math.random() * 90);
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

// ---- Six weeks of food and weight ------------------------------------------------
// 40 days ago: one day over the target, in an earlier month and outside every window.
// 8 to 27 days ago: twenty ordinary days of 2,000 kcal and 110 g of protein.
// 6 days ago: nothing.
// 1 to 5 days ago: 1,500 kcal and 130 g.
// Today: one meal so far, 600 kcal: under half the 2,000 target, so part-logged.
let serial = 0;
const meal = (day, name, kcal, protein) => ({
	id: `trends-e2e-${String(++serial).padStart(4, '0')}`,
	day,
	loggedAtMs: Date.parse(`${day}T19:00:00Z`) + serial,
	name,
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
const MEALS = [meal(ago(40), 'Pizza night', 2500, 80)];
for (let n = 27; n >= 8; n--) MEALS.push(meal(ago(n), 'Oatmeal', 500, 20), meal(ago(n), 'Chicken bowl', 1500, 90));
for (let n = 5; n >= 1; n--) MEALS.push(meal(ago(n), 'Chicken bowl', 1000, 100), meal(ago(n), n % 2 ? 'Greek yogurt' : 'greek  yogurt', 500, 30));
MEALS.push(meal(TODAY, 'Oatmeal', 600, 50));
// In kilograms, as stored. The goal is 170.0 lb.
const WEIGHTS = [[45, 84.0], [31, 83.0], [20, 82.4], [8, 82.0], [3, 81.6]];
const GOAL_KG = 170 / 2.20462;
const PLAN = {
	inputs: { dob: null, sex: 'male', activityLevel: 'moderately active', heightCm: 178, weightKg: 82, weightGoalKg: GOAL_KG, direction: 'lose', changeKgPerWeek: 0.45 },
	targets: { calories: 2000, protein: 120, fat: 65, carbs: 250, waterMl: 1893 },
	suggested: { calories: 0, protein: 0, fat: 0, carbs: 0 }
};

let browser;
let page;
let failed = false;
try {
	// The first request makes the athlete. Give them imperial units and a Sunday week.
	assert.equal((await api('/api/food/trends')).trends.today, TODAY, "the server's today is the athlete's");
	const sqlite = new Database(dbFile);
	const userId = sqlite.prepare('select id from users').get().id;
	const seconds = Math.floor(NOW / 1000);
	sqlite.prepare("insert into profiles (user_id, units, week_start, created_at, updated_at) values (?, 'imperial', 7, ?, ?)").run(userId, seconds, seconds);
	sqlite.close();
	assert.equal((await api('/api/food/trends/month?month=november')).status, 400, 'a month that is not one is refused');
	assert.equal((await api('/api/food/trends/month?month=2026-13')).status, 400);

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
		await page.screenshot({ path: join(SHOTS, `trends-${name}.png`), fullPage: whole });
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

	// ---- An empty log ----------------------------------------------------------------
	await page.goto(`${BASE}/food`, { waitUntil: 'networkidle0' });
	await waitText('Nothing logged for this day.');
	await tap('nav[aria-label="Food views"] a[href="/food/trends"]');
	await waitText('No food logged yet');
	assert.equal(
		await page.$eval('nav[aria-label="Food views"] a[aria-current="page"]', (el) => el.innerText.trim()),
		'Trends',
		'the row of views shows which one is open'
	);
	assert.ok(await page.$('nav[aria-label="Main"] a[href="/food"][aria-current="page"]'), 'the tab bar is here, on Food');
	assert.ok(await sees('No weight is logged yet.'));
	for (const absent of ['The last 7 days', 'Calendar', 'Protein target', 'What gets eaten']) {
		assert.equal(await page.$(`section[aria-label="${absent}"]`), null, `an empty log has no ${absent} card`);
	}
	await fits('The empty trends page');
	await shot('1-empty');

	// ---- Six weeks arrive ---------------------------------------------------------------
	assert.equal((await api('/api/food/plan', 'PUT', PLAN)).status, 200);
	for (const m of MEALS) assert.equal((await api('/api/food/meals', 'POST', m)).status, 201, `${m.name} on ${m.day} is stored`);
	for (const [n, kg] of WEIGHTS) {
		assert.equal((await api('/api/food/weight', 'PUT', { day: ago(n), weightKg: kg, measuredAtMs: Date.parse(`${ago(n)}T14:00:00Z`) })).status, 200);
	}
	await page.reload({ waitUntil: 'networkidle0' });
	await waitText('Last 7 days');

	// ---- The last seven days ---------------------------------------------------------------
	const WEEK = 'The last 7 days';
	await cardSays(WEEK, `${short(ago(6))} to ${short(TODAY)}`);
	// Five whole days of 1,500 kcal and 130 g. Today's one meal is part of a day and is in neither mean.
	await cardSays(WEEK, 'calories a day 1,500 500 under target');
	await cardSays(WEEK, 'protein a day 130 g 10 g over target');
	await cardSays(WEEK, 'whole days 5 of 7');
	// Today's column is the one described until another is picked.
	await cardSays(WEEK, `${short(TODAY)} · 600 kcal · 50 g protein · 1 meal · part-logged`);
	await cardSays(WEEK, 'the dashed line is the 2,000 kcal target');
	await cardSays(WEEK, 'the two averages are over the 5 whole days. the grey column is a part-logged day, left out of the averages and the counts.');
	// A whole day's column and a part-logged day's differ in colour, and each says which it is.
	const columnColour = (name) =>
		page.$eval(`section[aria-label="${WEEK}"] button${labelled(name)} .part`, (el) => el.style.background);
	assert.equal(await columnColour(`${full(ago(1))}: 1,500 kcal, 130 g protein`), 'var(--viz-accent)');
	assert.equal(await columnColour(`${full(TODAY)}: 600 kcal, 50 g protein, part-logged`), 'var(--viz-muted)');
	assert.equal(await page.$eval(`section[aria-label="${WEEK}"] .rule.mark`, (el) => el.innerText.trim()), '2,000', 'the target is ruled on the chart');
	assert.equal(await page.$$eval(`section[aria-label="${WEEK}"] button.slot`, (els) => els.length), 7);
	// What the week gives to say, in order.
	const said = await page.$$eval(`section[aria-label="${WEEK}"] .findings li`, (els) => els.map((el) => el.innerText.trim()));
	assert.deepEqual(said, [
		// 81.6 kg three days ago against 82.0 eight days ago and 83.0 thirty-one days ago.
		`Weight is down ${lb(0.4)} lb since ${short(ago(8))}, and down ${lb(1.4)} lb since ${short(ago(31))}.`,
		// 1,500 against 2,000 is 25% below; 130 g against 110 g is 18.2% above.
		'Calories are 25% below your usual: 1,500 a day, against 2,000 over the 30 days before.',
		'Protein is 18% above your usual: 130 g a day, against 110 g over the 30 days before.',
		'Calories were at or under target on 5 of 5 whole days, and the protein target was met on 5.'
	]);
	// Picking a day prints its figures, and Open goes to it.
	await tap(`section[aria-label="${WEEK}"] button${labelled(`${full(ago(3))}: 1,500 kcal, 130 g protein`)}`);
	await cardSays(WEEK, `${short(ago(3))} · 1,500 kcal · 130 g protein · 2 meals`);
	await tap(`section[aria-label="${WEEK}"] button${labelled(`${full(ago(6))}: nothing logged`)}`);
	await cardSays(WEEK, `${short(ago(6))} · nothing logged`);
	await tap(`section[aria-label="${WEEK}"] button${labelled(`${full(ago(3))}: 1,500 kcal, 130 g protein`)}`);
	await tap(`section[aria-label="${WEEK}"] a.open`);
	await waitText('2 logged');
	assert.equal(new URL(page.url()).search, `?day=${ago(3)}`, 'Open goes to the day picked');
	await tap('nav[aria-label="Food views"] a[href="/food/trends"]');
	await waitText('Last 7 days');

	// ---- The calendar -----------------------------------------------------------------------
	const CAL = 'Calendar';
	await cardSays(CAL, 'each whole day against the calorie target as it is now, 2,000 kcal.');
	await cardSays(CAL, monthTitle(TODAY));
	await cardSays(CAL, 'at or under target');
	await cardSays(CAL, 'over target');
	await cardSays(CAL, 'part-logged');
	await cardSays(CAL, 'a day is read as part-logged when its food comes to under half of what the watch counted burned that day, or of the calorie target where the watch has no count.');
	const markOf = (iso, name) =>
		page.$eval(`section[aria-label="${CAL}"] a${labelled(`${full(iso)}: ${name}`)} .mark`, (el) => el.className.replace('mark', '').replace(/svelte-\S+/g, '').trim());
	/** A day's mark as the server gives it, whichever month the day is in. */
	const markFromApi = async (iso) => (await api(`/api/food/trends/month?month=${iso.slice(0, 7)}`)).month.marks[iso];
	// Today is on neither side of the target: a bar, not a filled mark or a ring.
	assert.equal(await markOf(TODAY, 'part-logged'), 'part');
	assert.equal(await markFromApi(ago(1)), 'met');
	// Yesterday is on this page too, unless today is the 1st.
	if (ago(1).slice(0, 7) === TODAY.slice(0, 7)) assert.equal(await markOf(ago(1), 'at or under the calorie target'), 'met');
	assert.equal(await page.$eval(`section[aria-label="${CAL}"] a.today`, (el) => el.getAttribute('href')), '/food');
	assert.equal(await page.$eval(`section[aria-label="${CAL}"] ${labelled('Next month')}`, (el) => el.disabled), true, 'there is no month after this one');
	// Days ahead of today are not links.
	assert.equal(
		await page.$$eval(`section[aria-label="${CAL}"] a.day`, (els) => els.length),
		Number(TODAY.slice(8, 10)),
		'every day up to today is a link, and none after it'
	);
	// Back to the month of the first meal, which was over the target.
	const first = ago(40);
	for (let i = 0; i < monthsBetween(first, TODAY); i++) await tap(`section[aria-label="${CAL}"] ${labelled('Previous month')}`);
	await page.waitForSelector(`section[aria-label="${CAL}"] a${labelled(`${full(first)}: over the calorie target`)}`);
	await cardSays(CAL, monthTitle(first));
	assert.equal(await markOf(first, 'over the calorie target'), 'missed', 'a day over the target is a ring, not a filled mark');
	assert.equal(await page.$eval(`section[aria-label="${CAL}"] ${labelled('Previous month')}`, (el) => el.disabled), true, 'nothing was logged before this month');
	assert.equal(await page.$eval(`section[aria-label="${CAL}"] .grid`, (el) => el.classList.contains('loading')), false);
	await fits('The calendar on an earlier month');
	// A day opens that day.
	await tap(`section[aria-label="${CAL}"] a${labelled(`${full(first)}: over the calorie target`)}`);
	await waitText('Pizza night');
	assert.equal(new URL(page.url()).search, `?day=${first}`);
	await page.goBack();
	await waitText('Last 7 days');
	await cardSays(CAL, monthTitle(TODAY));

	// ---- A part-logged day ----------------------------------------------------------------------
	const READ = '[aria-label="How this day is read"]';
	const readSays = () => page.$eval(`${READ} p`, (el) => el.innerText.trim());
	const readOffers = () => page.$eval(`${READ} button`, (el) => el.innerText.trim());
	const mark = (day, logged) => api('/api/food/day/logged', 'PUT', { day, logged });
	const toTrends = async () => {
		await tap('nav[aria-label="Food views"] a[href="/food/trends"]');
		await waitText('Last 7 days');
	};
	// What cannot be said of a day.
	assert.equal((await mark(ago(-1), 'whole')).status, 422, 'a day that has not come is not marked');
	assert.deepEqual(await mark(ago(6), 'whole'), { status: 409, ok: false, message: 'No food is logged for that day.' });
	assert.equal((await mark(ago(3), 'complete')).status, 422);
	assert.equal((await mark(ago(3))).status, 422, 'saying nothing is not the same as taking it back');
	assert.equal((await mark(ago(6), null)).status, 200, 'taking back is always allowed');

	// Today, one meal in, read against the target. Open goes to it from its column.
	await tap(`section[aria-label="${WEEK}"] button${labelled(`${full(TODAY)}: 600 kcal, 50 g protein, part-logged`)}`);
	await tap(`section[aria-label="${WEEK}"] a.open`);
	await page.waitForSelector(READ);
	assert.equal(await readSays(), 'Looks part-logged: 600 kcal is under half of the 2,000 kcal target. Left out of the averages.');
	assert.equal(await readOffers(), 'Count as a whole day');
	await fits('A part-logged day');
	await shot('part-1-day');
	// The athlete's word stands over the rule.
	await tap(`${READ} button`);
	await waitText('Marked as a whole day, so it is in the averages.');
	assert.equal(await readOffers(), 'Undo');
	await toTrends();
	// Six whole days now: 600 + 5 x 1,500 = 8,100, a mean of 1,350. Protein 50 + 5 x 130 = 700, a mean of 116.67.
	await cardSays(WEEK, 'calories a day 1,350 650 under target');
	await cardSays(WEEK, 'protein a day 117 g 3 g under target');
	await cardSays(WEEK, 'whole days 6 of 7');
	await cardSays(WEEK, 'the two averages are over the 6 whole days.');
	assert.ok(!(await card(WEEK)).includes('grey'), 'with no part-logged day, nothing is said of grey columns');
	assert.equal(await columnColour(`${full(TODAY)}: 600 kcal, 50 g protein`), 'var(--viz-accent)');
	assert.equal(await markOf(TODAY, 'at or under the calorie target'), 'met', 'marked whole, today is set against the target');
	// Taken back, the rule reads it again.
	await page.goto(`${BASE}/food`, { waitUntil: 'networkidle0' });
	await page.waitForSelector(READ);
	await tap(`${READ} button`);
	await waitText('Looks part-logged: 600 kcal');
	assert.equal(await readOffers(), 'Count as a whole day');

	// A day that is over is read against what the watch counted burned on it, not the target.
	const watch = new Database(dbFile);
	watch
		.prepare("insert into daily_readings (user_id, day, kcal_total, source, updated_at) values (?, ?, 3200, 'garmin', ?)")
		.run(userId, ago(2), Math.floor(Date.now() / 1000));
	watch.close();
	assert.deepEqual((await api(`/api/food/day?day=${ago(2)}`)).logged, {
		logged: 'part',
		by: 'rule',
		rule: 'part',
		kcal: 1500,
		yardstick: { kcal: 3200, from: 'watch' }
	});
	await page.goto(`${BASE}/food?day=${ago(2)}`, { waitUntil: 'networkidle0' });
	await page.waitForSelector(READ);
	assert.equal(await readSays(), 'Looks part-logged: 1,500 kcal is under half of the 3,200 kcal the watch counted burned. Left out of the averages.');
	// A day the rule counts can be marked the other way.
	await page.goto(`${BASE}/food?day=${ago(3)}`, { waitUntil: 'networkidle0' });
	await page.waitForSelector(READ);
	assert.equal(await readSays(), 'Counted as a whole day.');
	assert.equal(await readOffers(), 'Mark as part-logged');
	await tap(`${READ} button`);
	await waitText('Marked as part-logged, so it is left out of the averages.');
	assert.equal(await readOffers(), 'Undo');
	// A day with no food is not read at all.
	await page.goto(`${BASE}/food?day=${ago(6)}`, { waitUntil: 'networkidle0' });
	await waitText('Nothing logged for this day.');
	assert.equal(await page.$(READ), null, 'a day with no food has nothing to mark');

	// Three whole days of seven: the week counts its days out and averages nothing.
	await toTrends();
	await cardSays(WEEK, 'whole days 3 of 7 part-logged 3 nothing logged 1');
	const few = await card(WEEK);
	assert.ok(!few.includes('calories a day') && !few.includes('protein a day'), 'no average is given on three whole days');
	assert.ok(!few.includes('the two averages'), 'and nothing is said of averages that are not there');
	await cardSays(WEEK, 'grey columns are part-logged days, left out of the averages and the counts.');
	assert.deepEqual(
		await page.$$eval(`section[aria-label="${WEEK}"] .findings li`, (els) => els.map((el) => el.innerText.trim())),
		[
			`Weight is down ${lb(0.4)} lb since ${short(ago(8))}, and down ${lb(1.4)} lb since ${short(ago(31))}.`,
			'3 of the last 7 days are whole days, and 3 are part-logged. The averages and the comparison with your usual start at 4 whole days.'
		],
		'the week says it has too little to go on, and nothing about calories or protein'
	);
	assert.equal(await columnColour(`${full(ago(2))}: 1,500 kcal, 130 g protein, part-logged`), 'var(--viz-muted)');
	assert.equal(await columnColour(`${full(ago(3))}: 1,500 kcal, 130 g protein, part-logged`), 'var(--viz-muted)');
	assert.equal(await columnColour(`${full(ago(1))}: 1,500 kcal, 130 g protein`), 'var(--viz-accent)');
	assert.equal(await markFromApi(ago(2)), 'part');
	assert.equal(await markFromApi(ago(3)), 'part');
	assert.equal(await markFromApi(ago(4)), 'met');
	await fits('A week with too few whole days');
	await shot('part-2-too-few-whole-days', true);
	// Taken back through the API, as from another tab: four whole days, and the averages return.
	assert.equal((await mark(ago(3), null)).status, 200);
	await page.reload({ waitUntil: 'networkidle0' });
	await waitText('Last 7 days');
	await cardSays(WEEK, 'calories a day 1,500 500 under target');
	await cardSays(WEEK, 'whole days 4 of 7');
	await cardSays(WEEK, 'the two averages are over the 4 whole days. grey columns are part-logged days, left out of the averages and the counts.');

	// ---- Weight ---------------------------------------------------------------------------------
	const WEIGHT = 'Weight';
	await cardSays(WEIGHT, `${lb(81.6)} lb · latest, ${short(ago(3))}`);
	await cardSays(WEIGHT, `down ${lb(1.4)} lb since ${short(ago(31))} ${lb(81.6 - GOAL_KG)} lb above the goal of 170.0 lb`);
	// Ninety days is where it opens: all five readings.
	await cardSays(WEIGHT, '5 readings in the last 90 days.');
	assert.equal(await page.$$eval(`section[aria-label="${WEIGHT}"] button.hit`, (els) => els.length), 5);
	assert.equal(await page.$eval(`section[aria-label="${WEIGHT}"] .rule.mark`, (el) => el.innerText.trim()), 'Goal', 'the goal is ruled on the chart');
	// Week: 81.6. The month before: 83.0, 82.4 and 82.0, a mean of 82.47.
	await cardSays(WEIGHT, `the last 7 days average ${lb(82.4 + 0.2 / 3 - 81.6)} lb below the 30 days before.`);
	await tap(`section[aria-label="${WEIGHT}"] button${labelled(`${short(ago(45))}: ${lb(84)} lb`)}`);
	await cardSays(WEIGHT, `${lb(84)} lb · ${short(ago(45))}`);
	await tap(`section[aria-label="${WEIGHT}"] .ranges button:nth-child(1)`);
	await cardSays(WEIGHT, '3 readings in the last 30 days.');
	await cardSays(WEIGHT, `${lb(81.6)} lb · latest, ${short(ago(3))}`);
	await tap(`section[aria-label="${WEIGHT}"] .ranges button:nth-child(4)`);
	await cardSays(WEIGHT, '5 readings on record.');
	await shot('2-filled', true);
	// Today's weight, typed here.
	await tap(`section[aria-label="${WEIGHT}"] button.tonal`);
	const field = await page.waitForSelector('#number-dialog input', { visible: true });
	assert.equal(await field.evaluate((el) => el.value), lb(81.6), 'the dialog opens on the latest weight');
	await field.evaluate((el) => el.select());
	await field.type('179');
	await page.evaluate(() => [...document.querySelectorAll('dialog[open] button')].find((b) => b.innerText.trim() === 'Set').click());
	await page.waitForFunction((l) => document.querySelector('section[aria-label="Weight"]').innerText.toLowerCase().includes(l), {}, `latest, ${short(TODAY)}`.toLowerCase());
	await cardSays(WEIGHT, `179.0 lb · latest, ${short(TODAY)}`);
	await cardSays(WEIGHT, '6 readings on record.');
	const stored = (await api('/api/food/trends')).trends.weights.at(-1);
	assert.equal(stored.day, TODAY);
	assert.ok(Math.abs(stored.kg - 179 / 2.20462) < 1e-9, 'a weight typed in pounds is stored in kilograms');

	// ---- The protein target -------------------------------------------------------------------------
	const PROTEIN = 'Protein target';
	await cardSays(PROTEIN, 'days in a row at or over 120 g.');
	await cardSays(PROTEIN, '5 days in a row');
	await cardSays(PROTEIN, 'counted through yesterday. today is at 50 g of 120 g.');
	await cardSays(PROTEIN, 'this is the longest run on record.');
	const dots = await page.$$eval(`section[aria-label="${PROTEIN}"] .dots li`, (els) =>
		els.map((el) => ({ said: el.querySelector('.visually-hidden').textContent, met: el.querySelector('.dot').classList.contains('met'), today: el.classList.contains('today') }))
	);
	assert.deepEqual(
		dots.map((d) => d.met),
		[false, true, true, true, true, true, false],
		'the dots are the last seven days, oldest first'
	);
	assert.equal(dots[0].said, `${full(ago(6))}: not met`);
	assert.equal(dots[5].said, `${full(ago(1))}: met`);
	assert.equal(dots[6].today, true);

	// ---- What gets eaten -------------------------------------------------------------------------------
	const EATEN = 'What gets eaten';
	// 20 x 2 + 5 x 2 + 1 = 51 meals on 26 days: 1.96.
	await cardSays(EATEN, '2.0 meals on a day with food logged · 26 days logged');
	assert.deepEqual(
		await page.$$eval(`section[aria-label="${EATEN}"] .foods li`, (els) => els.map((el) => el.innerText.replace(/\s+/g, ' ').trim())),
		['Chicken bowl 25 times', 'Oatmeal 21 times', 'Greek yogurt 5 times'],
		'the foods logged most in the last thirty days, however they were typed, and not the pizza of forty days ago'
	);

	await fits('The trends page');
	await shot('3-after-weighing', true);
	assert.deepEqual(outside, [], 'the page asked nothing of another host');

	// ---- With the server gone ------------------------------------------------------------------------------
	serverStopped = true;
	await new Promise((done) => {
		app.once('exit', done);
		app.kill();
	});
	await tap(`section[aria-label="${CAL}"] ${labelled('Previous month')}`);
	await waitText("Can't reach the server, so that month's days could not be loaded.");

	console.log(`Trends e2e passed (${MEALS.length} meals and ${WEIGHTS.length + 1} weigh-ins over six weeks).`);
} catch (e) {
	failed = true;
	console.error(e);
	console.error(await page?.evaluate(() => `${location.pathname}${location.search}\n${document.body.innerText}`).catch(() => ''));
	if (SHOTS) await page?.screenshot({ path: join(SHOTS, 'trends-failure.png'), fullPage: true }).catch(() => {});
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
