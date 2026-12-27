// The Food section in a real browser, at phone size, against the production
// build: bring a Vitto backup in, log a meal three ways, correct one, delete
// one, water, weight, the targets, and the same backup a second time.
//
//   npm run e2e      builds, then runs this after the logger and Garmin tests
//
// The athlete reads imperial units. Set SHOTS=<dir> to keep
// screenshots (SCHEME=dark for the dark theme).

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
const DAY_MS = 86_400_000;
const dayIn = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
const TODAY = dayIn(NOW);
const YESTERDAY = dayIn(NOW - DAY_MS);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const spoken = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;

// ---- A backup the size of a real one -----------------------------------------
// Vitto writes times as the phone's clock read them, with no zone.
const BULK = 1500;
const bulkMeals = Array.from({ length: BULK }, (_, i) => {
	const day = dayIn(NOW - (30 + Math.floor(i / 4)) * DAY_MS);
	return {
		loggedAt: `${day}T${String(8 + (i % 4) * 3).padStart(2, '0')}:15:00.000`,
		dateKey: day,
		name: `Old meal ${i % 40}`,
		kcal: 400 + (i % 7) * 30,
		protein: 20 + (i % 5) * 4,
		carbs: 40,
		fat: 15,
		saturatedFat: 4,
		sugars: 6,
		fiber: 5,
		sodium: 500,
		ingredients: [
			{ id: '', name: 'Part one of an old meal', unit: 'g', serving: 150, gramsPer: 1, kcalPer: 1.6, proteins: 0.1, fat: 0.05, carbs: 0.2, satFat: 0, sugars: 0, fiber: 0, sodium: 2 },
			{ id: '', name: 'Part two of an old meal', unit: 'cup', serving: 1, gramsPer: 158, kcalPer: 160, proteins: 5, fat: 7, carbs: 10, satFat: 4, sugars: 6, fiber: 5, sodium: 200 }
		],
		imagePath: null,
		imageUrl: null
	};
});
const BACKUP = {
	format: 'vitto-backup',
	version: 1,
	exportedAt: `${TODAY}T07:00:00.000`,
	profile: { sex: 'male', activityLevel: 'moderately active', heightCm: 0, weightKg: 0, weightDirection: 'lose', weightUnit: 'lb', weightChangePerWeek: 1, calories: 1840, protein: 115, fats: 51, carbs: 230, waterOz: 88 },
	foodLogs: [
		...bulkMeals,
		{
			loggedAt: `${YESTERDAY}T12:30:00.000`,
			dateKey: YESTERDAY,
			name: 'Chicken bowl',
			kcal: 640,
			protein: 48,
			carbs: 55,
			fat: 22,
			saturatedFat: 5,
			sugars: 6,
			fiber: 9,
			sodium: 980,
			ingredients: [
				{ id: '', name: 'Grilled chicken', unit: 'oz', serving: 6, gramsPer: 28.35, kcalPer: 47, proteins: 7, fat: 1.5, carbs: 0, satFat: 0.4, sugars: 0, fiber: 0, sodium: 80 },
				{ id: '', name: 'Rice and beans', unit: 'cup', serving: 1, gramsPer: 200, kcalPer: 358, proteins: 6, fat: 13, carbs: 55, satFat: 2.6, sugars: 6, fiber: 9, sodium: 500 }
			]
		},
		{ loggedAt: `${YESTERDAY}T19:05:00.000`, dateKey: YESTERDAY, name: 'Pasta', kcal: 820, protein: 30, carbs: 110, fat: 26 }
	],
	favorites: [{ createdAt: `${YESTERDAY}T09:00:00.000`, name: 'Greek Yogurt', kcal: 150, protein: 17, carbs: 6, fat: 4, saturatedFat: 2, sugars: 5, fiber: 0, sodium: 60, ingredients: [] }],
	weights: [{ dateKey: YESTERDAY, loggedAt: `${YESTERDAY}T07:00:00.000`, weightKg: 82.5, source: 'manual' }],
	water: [8, 8, 8].map((oz, i) => ({ dateKey: YESTERDAY, loggedAt: `${YESTERDAY}T${10 + i}:00:00.000`, oz }))
};

const dir = mkdtempSync(join(tmpdir(), 'trimodal-food-e2e-'));
const backupFile = join(dir, 'vitto-backup.json');
writeFileSync(backupFile, JSON.stringify(BACKUP, null, 2));
const notABackup = join(dir, 'groceries.json');
writeFileSync(notABackup, JSON.stringify({ milk: 2, eggs: 12 }));

// ---- The app --------------------------------------------------------------------
const port = 5900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${port}`;
const dbFile = join(dir, 'e2e.sqlite');
const app = spawn('node', ['build'], {
	env: {
		...process.env,
		HOST: '127.0.0.1',
		PORT: String(port),
		ORIGIN: BASE,
		TRIMODAL_DB: dbFile,
		TRIMODAL_TZ: ZONE,
		// What the image sets: the backup above is over the adapter's own 512K.
		BODY_SIZE_LIMIT: '32M',
		GARMIN_PERSONAL_API_KEY: ''
	},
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

let browser;
let page;
let failed = false;
try {
	// The first request makes the athlete. Give them imperial units.
	assert.equal((await api('/api/food/day')).today, TODAY, "the server's today is the athlete's");
	const sqlite = new Database(dbFile);
	const userId = sqlite.prepare('select id from users').get().id;
	const seconds = Math.floor(NOW / 1000);
	sqlite.prepare("insert into profiles (user_id, units, week_start, created_at, updated_at) values (?, 'imperial', 7, ?, ?)").run(userId, seconds, seconds);
	sqlite.close();
	assert.ok(JSON.stringify(BACKUP).length > 512 * 1024, 'the backup is larger than the adapter would accept by default');

	// Refusals that need no browser.
	const sent = (over) => api('/api/food/meals', 'POST', { id: `e2e-meal-${NOW}`, day: TODAY, loggedAtMs: NOW, name: 'Probe', kcal: 100, ...over });
	assert.equal((await sent({ kcal: -5 })).status, 422);
	assert.equal((await sent({ name: ' ' })).status, 422);
	assert.equal((await sent({ day: 'tomorrow' })).status, 422);
	assert.equal((await api('/api/food/day?day=2026-02-30')).status, 400);
	assert.equal((await api('/api/food/meals/nothing-here-at-all')).status, 404);
	assert.equal((await api('/api/food/day')).day.meals.length, 0, 'a refused meal is not stored');

	browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
	page = await browser.newPage();
	page.on('pageerror', (e) => console.error('page error:', e.message));
	page.on('console', (m) => m.type() === 'error' && console.error('console error:', m.text()));
	await page.setViewport({ width: 430, height: 932, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
	// What the phone would show: the top of the page, in the scheme asked for (SCHEME=dark).
	await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: process.env.SCHEME === 'dark' ? 'dark' : 'light' }]);
	const shot = async (name) => {
		if (!SHOTS) return;
		await page.evaluate(() => window.scrollTo(0, 0));
		await page.screenshot({ path: join(SHOTS, `food-${name}.png`) });
	};
	// What is on screen, lower-cased: a heading styled in capitals reads as capitals.
	const text = async () => (await page.evaluate(() => document.body.innerText)).toLowerCase();
	const sees = async (needle) => (await text()).includes(needle.toLowerCase());
	const waitText = (needle, timeout = 15_000) =>
		page.waitForFunction((n) => document.body.innerText.toLowerCase().includes(n), { timeout }, needle.toLowerCase());
	/** Clicks the visible button or link whose text or accessible name is `label` (or starts with it). */
	const click = async (label) => {
		const handle = await page.evaluateHandle((l) => {
			const seen = [...document.querySelectorAll('button, a, label.btn')].filter((el) => el.getClientRects().length > 0 && !el.disabled);
			const name = (el) => (el.getAttribute('aria-label') ?? el.innerText).trim().toLowerCase();
			return seen.find((el) => name(el) === l) ?? seen.find((el) => name(el).startsWith(l));
		}, label.toLowerCase());
		assert.ok(handle.asElement(), `no control labelled "${label}"`);
		await handle.asElement().evaluate((el) => el.scrollIntoView({ block: 'center' }));
		await handle.asElement().click();
	};
	/** Opens a logged meal from the day's list (not a chip that would log it again). */
	const openMeal = async (name) => {
		const handle = await page.evaluateHandle(
			(n) => [...document.querySelectorAll('a[href^="/food/meal/"]')].find((a) => a.innerText.trim().startsWith(n)),
			name
		);
		assert.ok(handle.asElement(), `no meal called "${name}" in the day's list`);
		await handle.asElement().evaluate((el) => el.scrollIntoView({ block: 'center' }));
		await handle.asElement().click();
	};
	const inDialog = (label) =>
		page.evaluate((l) => [...document.querySelectorAll('dialog[open] button')].find((b) => b.innerText.trim() === l).click(), label);
	const fill = async (selector, value) => {
		const field = await page.waitForSelector(selector, { visible: true });
		await field.evaluate((el) => el.scrollIntoView({ block: 'center' }));
		// Select whatever is there, so typing replaces it as it would under a thumb.
		await field.evaluate((el) => {
			el.focus();
			el.select();
		});
		await page.keyboard.press('Backspace');
		if (value !== '') await field.type(value);
	};
	const setNumber = async (value) => {
		await fill('#number-dialog input', value);
		await click('Set');
	};
	const fits = async (where) =>
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${where} fits the phone's width`);
	const ring = async (label) =>
		page.evaluate((l) => [...document.querySelectorAll('.visually-hidden')].find((el) => el.textContent.startsWith(`${l}:`))?.textContent, label);

	// ---- An empty Food tab -------------------------------------------------------
	await page.goto(BASE, { waitUntil: 'networkidle0' });
	await page.locator('nav[aria-label="Main"] a[href="/food"]').click();
	await waitText('Nothing logged for this day.');
	assert.ok(await sees(`Today, ${spoken(TODAY)}`));
	assert.equal(await ring('Calories'), 'Calories: 0 of 2000', 'a fresh install stands on the default targets');
	assert.ok(await sees('0 of 64 oz'), 'water is read in ounces');
	await fits('The empty Food page');
	await shot('1-empty');

	// ---- Bringing the backup in ----------------------------------------------------
	await page.goto(`${BASE}/settings`, { waitUntil: 'networkidle0' });
	await click('Bring in from Vitto');
	await waitText('Choose a backup file');
	const chooser = await page.waitForSelector('input[type="file"]');
	await chooser.uploadFile(notABackup);
	await waitText("That file isn't a Vitto backup.");
	assert.equal((await api('/api/food/day')).favorites.length, 0, 'a refused file stores nothing');
	await (await page.waitForSelector('input[type="file"]')).uploadFile(backupFile);
	await waitText(`Added ${BULK + 2} meals, 1 favourite, 1 weigh-in, 3 drinks.`, 60_000);
	assert.ok(await sees('The daily targets were taken from the backup.'));
	await fits('The import page');
	await shot('2-imported');
	await click('Open Food');

	// ---- Today, on the backup's targets ---------------------------------------------
	await waitText('Nothing logged for this day.');
	assert.equal(await ring('Calories'), 'Calories: 0 of 1840');
	assert.equal(await ring('Protein'), 'Protein: 0g of 115g');
	assert.ok(await sees('0 of 88 oz'));
	assert.ok(await sees('1 favourite · 10 recent'));
	// The weigh-in from yesterday is the latest there is.
	assert.ok(await sees('None for this day. Last: 181.9 lb, yesterday'));

	// ---- Logging a favourite again --------------------------------------------------
	await page.locator('button.again-head').click();
	await waitText('Favourites');
	await click('Greek Yogurt');
	await waitText('Log it');
	assert.ok(await sees('+17 g protein'));
	assert.equal(
		await page.$eval('button[aria-label="Remove from favourites"]', (el) => el.getAttribute('aria-pressed')),
		'true',
		'a favourite opens starred'
	);
	await shot('3-review');
	await click('Log it');
	await waitText('1 logged');
	assert.equal(await ring('Calories'), 'Calories: 150 of 1840');
	assert.ok(await sees('1690 kcal left'));

	// ---- Typing one in, from the plus -----------------------------------------------
	await page.locator('nav[aria-label="Main"] button[aria-label="Add"]').click();
	await page.locator('a[aria-label="Log food"]').click();
	await waitText('Type it in');
	await click('Type it in');
	await waitText('Food name');
	await click('Log it');
	await waitText('Give this food a name to save it.');
	await fill('#food-name', 'Lasagna');
	await fill('#custom-kcal', '600');
	await fill('#custom-protein', '35');
	await click('More nutrients');
	await fill('#custom-sodium', '900');
	await fits('The typed-entry page');
	await click('Log it');
	await waitText('2 logged');
	assert.equal(await ring('Calories'), 'Calories: 750 of 1840');
	assert.equal(await ring('Protein'), 'Protein: 52g of 115g');
	// The yogurt's 60 mg and the lasagna's 900.
	assert.ok(await sees('960 of 2300 mg'));

	// ---- Correcting it ---------------------------------------------------------------
	await openMeal('Lasagna');
	await waitText('This meal was entered as totals');
	assert.ok(await sees('+35 g protein'));
	// The day reads 52 with this meal in it, not 52 + 35.
	assert.ok(await sees('52 / 115 g'));
	await click('Add ingredient');
	await fill('#ingredient-name', 'Garlic bread');
	await fill('#ingredient-kcal', '150');
	await fill('#ingredient-protein', '4');
	await inDialog('Add');
	await waitText('Garlic bread');
	// The typed totals became a row of their own, so nothing was lost.
	assert.ok(await sees('2 items'));
	assert.ok(await sees('35 g protein · 600 kcal'));
	assert.ok(await sees('+39 g protein'));
	// Two of the bread.
	const amounts = await page.$$('.amount input');
	assert.equal(amounts.length, 2);
	await amounts[1].click({ clickCount: 3 });
	await amounts[1].type('1 1/2');
	await page.keyboard.press('Enter');
	await waitText('+41 g protein');
	assert.equal(await amounts[1].evaluate((el) => el.value), '1.5', 'a mixed number is read and shown as a decimal');
	// A figure typed over stands, and the page says so.
	await click('825');
	await setNumber('1000');
	await waitText('These totals were set by hand');
	await fits('The meal page');
	await shot('4-meal');
	await click('Save');
	await waitText('2 logged');
	assert.equal(await ring('Calories'), 'Calories: 1150 of 1840');
	// It opens again on what was saved, hand-set figure included.
	await openMeal('Lasagna');
	await waitText('These totals were set by hand');
	assert.ok(await sees('1000'));
	await page.goBack();
	await waitText('2 logged');

	// ---- Deleting one -------------------------------------------------------------------
	await openMeal('Greek Yogurt');
	await waitText('Delete');
	await click('Delete');
	await waitText('Delete this meal?');
	await inDialog('Delete');
	await waitText('1 logged');
	assert.equal(await ring('Calories'), 'Calories: 1000 of 1840');
	// Deleted here, it is still offered to log again: it is a favourite.
	assert.ok(await sees('1 favourite'));

	// ---- Water ---------------------------------------------------------------------------
	await click('+8');
	await waitText('8 of 88 oz');
	await click('+16');
	await waitText('24 of 88 oz');
	await click('Water');
	await waitText('Another amount');
	await click('Set the total instead');
	await fill('#water-amount', '2000');
	await click('Set total');
	await waitText('That looks like a lot.');
	await fill('#water-amount', '40');
	await click('Set total');
	await waitText('40 of 88 oz');
	await click('Water');
	await waitText('Logged');
	await click('Remove');
	await waitText('0 of 88 oz');
	await page.keyboard.press('Escape');

	// ---- Weight --------------------------------------------------------------------------
	await page.locator('section[aria-label="Weight"] button').click();
	await setNumber('181.4');
	await waitText('181.4 lb');
	assert.ok(!(await sees('None for this day')));
	await shot('5-day');
	await fits('The Food page with a day on it');

	// ---- Yesterday, as the backup had it -----------------------------------------------------
	await click('Previous day');
	await waitText(`Yesterday, ${spoken(YESTERDAY)}`);
	await waitText('Chicken bowl');
	assert.equal(await ring('Calories'), 'Calories: 1460 of 1840');
	assert.ok(await sees('24 of 88 oz'));
	assert.ok(await sees('181.9 lb'));
	assert.ok(await sees('Back to today'));
	await openMeal('Chicken bowl');
	await waitText('Grilled chicken');
	assert.ok(await sees('42 g protein · 282 kcal'));
	assert.ok(await sees('78 / 115 g'), "the day's protein counts this meal once");
	await page.goBack();
	await waitText('Back to today');
	await click('Back to today');
	await waitText(`Today, ${spoken(TODAY)}`);

	// ---- The plan --------------------------------------------------------------------------
	await click('Nutrition plan');
	await waitText('Daily targets');
	assert.ok(await sees('1840 kcal'));
	assert.ok(await sees('88 oz'));
	assert.equal(await page.$eval('[aria-labelledby="plan-weight"]', (el) => el.value), '181.4', 'the form starts on the latest weigh-in');
	await click('Recalculate');
	await waitText('Add your date of birth and height first');
	await page.$eval('#plan-dob', (el) => {
		el.value = '1990-06-15';
		el.dispatchEvent(new Event('input', { bubbles: true }));
	});
	await fill('[aria-label="Height, feet"]', '5');
	await fill('[aria-label="Height, inches"]', '9');
	await click('Recalculate');
	await waitText('Suggestions updated.');
	const suggestion = /suggested (\d+) kcal/.exec(await text());
	assert.ok(suggestion, 'a calorie suggestion is shown');
	assert.ok(Number(suggestion[1]) >= 1200 && Number(suggestion[1]) % 10 === 0);
	assert.ok(await sees('1840 kcal'), 'recalculating leaves the targets alone');
	await click('Use suggested calories');
	await waitText(`${suggestion[1]} kcal`);
	await fits('The plan page');
	await shot('6-plan');
	await click('Save plan');
	await waitText('Other nutrients');
	assert.equal(await ring('Calories'), `Calories: 1000 of ${suggestion[1]}`);
	const plan = (await api('/api/food/plan')).plan;
	assert.equal(plan.inputs.dob, '1990-06-15');
	assert.ok(Math.abs(plan.inputs.heightCm - 175.26) < 0.01);
	assert.ok(Math.abs(plan.inputs.changeKgPerWeek - 1 / 2.20462) < 1e-6, 'a pound a week survives the round trip');
	assert.equal(plan.targets.protein, 115);

	// ---- The same backup again ------------------------------------------------------------------
	await page.goto(`${BASE}/settings/vitto`, { waitUntil: 'networkidle0' });
	await (await page.waitForSelector('input[type="file"]')).uploadFile(backupFile);
	await waitText('Nothing new was added.', 60_000);
	assert.ok(await sees(`${BULK + 2 + 1 + 1 + 3} entries were already here`));
	assert.ok(await sees('The daily targets were left as they are here.'));
	const after = await api('/api/food/day');
	assert.equal(after.day.meals.length, 1, 'importing again did not bring the deleted meal back or double anything');
	assert.equal(after.day.plan.targets.calories, Number(suggestion[1]));

	console.log(`Food e2e passed (${BULK + 2} meals imported from a ${Math.round(JSON.stringify(BACKUP, null, 2).length / 1024)} KB backup).`);
} catch (e) {
	failed = true;
	console.error(e);
	console.error(await page?.evaluate(() => `${location.pathname}${location.search}\n${document.body.innerText}`).catch(() => ''));
	if (SHOTS) await page?.screenshot({ path: join(SHOTS, 'food-failure.png'), fullPage: true }).catch(() => {});
} finally {
	await browser?.close();
	await new Promise((done) => {
		app.once('exit', done);
		app.kill();
	});
	rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
