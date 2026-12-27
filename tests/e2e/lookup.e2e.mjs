// Food search and barcodes in a real browser, at phone size, against the
// production build and a stand-in for the lookup server: set the server up,
// search, switch a serving, scan a barcode with the camera, read one from a
// photo, type one, add an ingredient to a meal, and what is said when the
// lookup server or the food database behind it is in trouble.
//
//   npm run e2e      builds, then runs this after the other browser tests
//
// The camera is Chrome's stand-in for one, showing a picture of a barcode
// drawn here. Set SHOTS=<dir> to keep screenshots (SCHEME=dark for dark).

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { BAR_UPC, YOGURT_EAN, fakeLookup } from '../server/fake-lookup.ts';

const SHOTS = process.env.SHOTS;
const CHROME =
	process.env.CHROME ??
	['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(
		(p) => existsSync(p)
	);
if (!CHROME) throw new Error('No Chrome found. Set CHROME to its path.');
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
if (!existsSync('build/index.js')) throw new Error('No build found. Run `npm run build` first (npm run e2e does).');

const TOKEN = 'e2e-lookup-token-0123456789abcdef';
const UNKNOWN_EAN = '4006381333931';

// ---- A barcode, drawn --------------------------------------------------------
const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const R = L.map((code) => [...code].map((bit) => (bit === '0' ? '1' : '0')).join(''));
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
/** The bars of a 13-digit barcode, one character per module. */
function bars(code) {
	const d = [...code].map(Number);
	let bits = '101';
	for (let i = 1; i <= 6; i++) bits += (PARITY[d[0]][i - 1] === 'L' ? L : G)[d[i]];
	bits += '01010';
	for (let i = 7; i <= 12; i++) bits += R[d[i]];
	return `${bits}101`;
}
/** A 1280x720 picture: the barcode in the middle of a white card, or the card alone. */
function picture(code) {
	const module = 6;
	const bits = code ? bars(code) : '';
	const left = (1280 - bits.length * module) / 2;
	const rects = [...bits].map((bit, i) => (bit === '1' ? `<rect x="${left + i * module}" y="200" width="${module}" height="320"/>` : '')).join('');
	return `<body style="margin:0"><svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#fff"/>${rects}</svg>`;
}

// ---- The stand-in lookup server -------------------------------------------------
const fake = fakeLookup({ token: TOKEN });
let lookupUp = true;
const lookup = createServer(async (req, res) => {
	if (!lookupUp) return req.socket.destroy();
	const answer = await fake.fetch(`http://lookup${req.url}`, { headers: { authorization: req.headers.authorization ?? '' } });
	res.writeHead(answer.status, { 'content-type': 'application/json' });
	res.end(await answer.text());
});
await new Promise((r) => lookup.listen(0, '127.0.0.1', r));
const LOOKUP = `127.0.0.1:${lookup.address().port}`;
const searches = (prefix) => fake.asked.filter((asked) => asked.startsWith(`/search?q=${prefix}`)).length;

// ---- The app --------------------------------------------------------------------
const dir = mkdtempSync(join(tmpdir(), 'trimodal-lookup-e2e-'));
const port = 6000 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${port}`;
const settingsFile = join(dir, 'lookup.json');
const cameraFile = join(dir, 'camera.mjpeg');
const app = spawn('node', ['build'], {
	env: {
		...process.env,
		HOST: '127.0.0.1',
		PORT: String(port),
		ORIGIN: BASE,
		TRIMODAL_DB: join(dir, 'e2e.sqlite'),
		TRIMODAL_TZ: 'America/Denver',
		GARMIN_PERSONAL_API_KEY: '',
		TRIMODAL_LOOKUP_URL: '',
		TRIMODAL_LOOKUP_TOKEN: '',
		TRIMODAL_LOOKUP_FILE: ''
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
	// ---- With no lookup server set, nothing is asked ------------------------------------
	assert.deepEqual((await api('/api/food/lookup')).lookup, { configured: false, url: null, tokenSaved: false, from: null });
	const unset = await api('/api/food/lookup/search?q=yogurt');
	assert.equal(unset.status, 409);
	assert.equal(unset.failure, 'notConfigured');
	assert.equal((await api('/api/food/day')).lookup, false);
	assert.equal(fake.asked.length, 0);

	browser = await puppeteer.launch({
		executablePath: CHROME,
		headless: true,
		args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${cameraFile}`]
	});

	// What the camera is pointed at, and two photos: one of a barcode, one of nothing.
	const card = await browser.newPage();
	await card.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
	/** Chrome's stand-in camera plays this file; it is read afresh each time the camera starts. */
	const pointCameraAt = async (code) => {
		await card.setContent(picture(code));
		await card.screenshot({ path: cameraFile, type: 'jpeg', quality: 95 });
	};
	await pointCameraAt(null);
	const photo = join(dir, 'yogurt-barcode.png');
	await card.setContent(picture(YOGURT_EAN));
	await card.screenshot({ path: photo });
	const blank = join(dir, 'nothing.png');
	await card.setContent(picture(null));
	await card.screenshot({ path: blank });

	page = await browser.newPage();
	page.on('pageerror', (e) => console.error('page error:', e.message));
	page.on('console', (m) => m.type() === 'error' && !m.text().includes('status of 4') && !m.text().includes('status of 5') && console.error('console error:', m.text()));
	// Nothing the phone loads may come from anywhere but this app's own server. A
	// request to another host is stopped here and counted against the test.
	const outside = [];
	await page.setRequestInterception(true);
	page.on('request', (request) => {
		const url = request.url();
		if (url.startsWith(BASE) || url.startsWith('data:') || url.startsWith('blob:')) return void request.continue();
		outside.push(url);
		void request.abort();
	});
	await page.setViewport({ width: 430, height: 932, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
	await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: process.env.SCHEME === 'dark' ? 'dark' : 'light' }]);
	const shot = async (name) => {
		if (SHOTS) await page.screenshot({ path: join(SHOTS, `lookup-${name}.png`) });
	};
	const text = async () => (await page.evaluate(() => document.body.innerText)).toLowerCase();
	const sees = async (needle) => (await text()).includes(needle.toLowerCase());
	const waitText = (needle, timeout = 15_000) =>
		page.waitForFunction((n) => document.body.innerText.toLowerCase().includes(n), { timeout }, needle.toLowerCase());
	const waitGone = (needle, timeout = 15_000) =>
		page.waitForFunction((n) => !document.body.innerText.toLowerCase().includes(n), { timeout }, needle.toLowerCase());
	/** Clicks the visible control whose text or accessible name is `label` (or starts with it); the open dialog's, when one is open. */
	const click = async (label) => {
		const handle = await page.evaluateHandle((l) => {
			const dialogs = [...document.querySelectorAll('dialog[open]')];
			const within = dialogs.length > 0 ? dialogs[dialogs.length - 1] : document;
			const seen = [...within.querySelectorAll('button, a, label.btn, label.row-btn')].filter((el) => el.getClientRects().length > 0 && !el.disabled);
			const name = (el) => (el.getAttribute('aria-label') ?? el.innerText).trim().toLowerCase();
			return seen.find((el) => name(el) === l) ?? seen.find((el) => name(el).startsWith(l));
		}, label.toLowerCase());
		assert.ok(handle.asElement(), `no control labelled "${label}"`);
		await handle.asElement().evaluate((el) => el.scrollIntoView({ block: 'center' }));
		await handle.asElement().click();
	};
	/** `delay` is the gap between keys, for where the pace of typing is what is being tested. */
	const fill = async (selector, value, delay = 0) => {
		const field = await page.waitForSelector(selector, { visible: true });
		await field.evaluate((el) => {
			el.scrollIntoView({ block: 'center' });
			el.focus();
			el.select();
		});
		await page.keyboard.press('Backspace');
		if (value !== '') await field.type(value, { delay });
	};
	const fits = async (where) =>
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${where} fits the phone's width`);
	const meals = async () => (await api('/api/food/day')).day.meals;

	await page.goto(`${BASE}/food/add`, { waitUntil: 'networkidle0' });
	await waitText('need a lookup server');
	assert.equal(await page.$('#food-search'), null, 'there is no search field to type into');
	assert.ok(await sees('Type it in'), 'food can still be typed in');
	await click('Set up food lookup');
	await waitText('No lookup server set');

	// ---- Setting it up --------------------------------------------------------------------
	await fill('#lookup-url', 'not an address');
	await click('Save and check');
	await waitText('That is not a server address.');
	assert.equal(existsSync(settingsFile), false, 'a refused address is not kept');

	await fill('#lookup-url', `${LOOKUP}/`);
	await fill('#lookup-token', 'not-the-right-token');
	await click('Save and check');
	await waitText('The lookup server answered, and refused the token.');
	assert.ok(await sees(`http://${LOOKUP}`), 'the address is shown as it will be used');

	await fill('#lookup-token', TOKEN);
	await click('Save and check');
	await waitText('The lookup server answered and accepted the token.');
	assert.equal(await page.$eval('#lookup-token', (el) => el.value), '', 'the token field is emptied once saved');
	assert.ok(!(await page.content()).includes(TOKEN), 'the token is nowhere on the page');
	const status = await api('/api/food/lookup?check=1');
	assert.deepEqual(status.lookup, { configured: true, url: `http://${LOOKUP}`, tokenSaved: true, from: 'file' });
	assert.ok(!JSON.stringify(status).includes(TOKEN), 'the server never tells the phone the token');
	assert.equal(statSync(settingsFile).mode & 0o777, 0o600, "the settings file is the server's alone to read");
	assert.equal(searches(''), fake.asked.filter((asked) => asked === '/search?q=').length, 'checking the token asked the food database for nothing');
	await fits('The lookup settings page');
	await shot('1-settings');

	// A blank token keeps the saved one, for the address it was saved with.
	await click('Save and check');
	await waitText('The lookup server answered and accepted the token.');
	assert.equal((await api('/api/food/lookup')).lookup.tokenSaved, true);
	// A different address does not get it: the token is never sent somewhere it was not typed for.
	const elsewhere = createServer((req, res) => {
		sentElsewhere.push(req.headers.authorization ?? null);
		res.writeHead(200, { 'content-type': 'application/json' });
		res.end(JSON.stringify(req.url === '/health' ? { ok: true, db: false } : { results: [] }));
	});
	const sentElsewhere = [];
	await new Promise((r) => elsewhere.listen(0, '127.0.0.1', r));
	await fill('#lookup-url', `127.0.0.1:${elsewhere.address().port}`);
	await waitText('a new address needs it typed again');
	await click('Save and check');
	await page.waitForFunction(() => document.querySelector('#lookup-token')?.placeholder === '');
	await waitText('It is running without a food database');
	assert.deepEqual(sentElsewhere, [null, null], 'the saved token did not follow the address');
	assert.equal((await api('/api/food/lookup')).lookup.tokenSaved, false);
	elsewhere.close();
	await fill('#lookup-url', LOOKUP);
	await fill('#lookup-token', TOKEN);
	await click('Save and check');
	await waitText('The lookup server answered and accepted the token.');

	// ---- Searching ----------------------------------------------------------------------------
	await page.goto(`${BASE}/food/add`, { waitUntil: 'networkidle0' });
	await page.waitForSelector('#food-search', { visible: true });
	assert.ok(await sees('Favourites'));
	await page.type('#food-search', 'z');
	await waitText('Type at least two letters.');
	assert.ok(!(await sees('Favourites')), 'what was eaten before makes way for the search');
	// Typed at a quick thumb's pace: a key every 70 ms, each one inside the pause the search waits for.
	await fill('#food-search', 'greek yog', 70);
	await waitText('Greek Yogurt');
	assert.ok(await sees('Fage · 90 kcal · 18 g protein per 1 container'));
	assert.ok(await sees('Powered by FatSecret'));
	assert.equal(searches('g'), 1, 'words typed without a pause are one search, not one per letter');
	assert.equal(fake.asked.at(-1), '/search?q=greek%20yog');
	assert.equal(searches('z'), 0, 'a single letter is not searched for');
	await fits('The search results');
	await shot('2-search');

	await click('Greek Yogurt');
	await waitText('Log it');
	assert.ok(await sees('Fage'), 'the brand is shown while the food is reviewed');
	assert.ok(await sees('+18 g protein'));
	assert.ok(await sees('1 container'));

	// Two of them, then the same two counted in a different serving.
	await fill('.amount input', '2');
	await page.keyboard.press('Tab');
	await waitText('+36 g protein');
	await click('Change the serving of Greek Yogurt');
	await page.waitForSelector('dialog[open] [role="radio"][aria-checked="true"]');
	assert.equal(
		await page.$eval('dialog[open] [role="radio"][aria-checked="true"]', (el) => el.innerText.split('\n')[0].trim()),
		'1 container',
		'the serving in use is the one marked'
	);
	await shot('3-servings');
	await click('100 g');
	await waitText('+20 g protein');
	assert.equal(fake.asked.filter((asked) => asked === '/food/4881229').length, 1, 'a food fetched once is not fetched again for its servings');
	await click('Log it');
	await waitText('Greek Yogurt');
	await page.waitForFunction(() => location.pathname === '/food');
	{
		const [meal] = await meals();
		assert.equal(meal.name, 'Greek Yogurt');
		assert.equal(meal.origin, 'search');
		assert.deepEqual([meal.kcal, meal.protein, meal.carbs], [106, 20, 6]);
		assert.deepEqual(
			meal.ingredients.map((row) => [row.id, row.unit, row.serving, row.gramsPer, row.kcalPer]),
			[['4881229', '100 g', 2, 100, 53]]
		);
	}

	await page.goto(`${BASE}/food/add`, { waitUntil: 'networkidle0' });
	await page.type('#food-search', 'zzzz');
	await waitText('Nothing in the food database matches “zzzz”.');

	// ---- A barcode, by camera ---------------------------------------------------------------
	const barcodeAsks = () => fake.asked.filter((asked) => asked.startsWith('/barcode/')).length;
	// Pointed at nothing, it waits and asks nothing.
	await click('Scan a barcode');
	await waitText('Point the camera at a barcode.');
	await page.waitForFunction(() => document.querySelector('dialog[open] video')?.videoWidth > 0);
	await new Promise((r) => setTimeout(r, 1200));
	assert.equal(barcodeAsks(), 0, 'nothing is looked up until a barcode is read');
	await fits('The scanner');
	await shot('4-scanner');
	await click('Close the scanner');
	await page.waitForFunction(() => !document.querySelector('dialog[open]'));

	// Resting on a barcode the database does not know, it asks once and says so.
	await pointCameraAt(UNKNOWN_EAN);
	await click('Scan a barcode');
	await waitText(`That barcode is not in the food database. (${UNKNOWN_EAN})`, 30_000);
	await new Promise((r) => setTimeout(r, 1500));
	assert.equal(barcodeAsks(), 1, 'a barcode the database does not know is asked about once, not on every frame');
	assert.ok(await sees('Point the camera at a barcode.'), 'and the camera goes on looking');
	await click('Close the scanner');
	await page.waitForFunction(() => !document.querySelector('dialog[open]'));

	await pointCameraAt(BAR_UPC);
	const lookupsBefore = barcodeAsks();
	await click('Scan a barcode');
	await waitText('Log it', 30_000);
	assert.ok(await sees('Protein Bar'), 'the camera read the barcode and the food was looked up');
	assert.ok(await sees('Quest'));
	assert.ok(await sees('+21 g protein'));
	assert.equal(fake.asked.filter((asked) => asked.startsWith('/barcode/')).length, lookupsBefore + 1, 'one barcode, one lookup');
	assert.equal(fake.asked.at(-1).replace('/barcode/', '').padStart(13, '0'), BAR_UPC);
	await click('Log it');
	await page.waitForFunction(() => location.pathname === '/food');
	{
		const bar = (await meals()).find((meal) => meal.name === 'Protein Bar');
		assert.equal(bar.origin, 'barcode');
		assert.equal(bar.kcal, 190);
		assert.equal(bar.imageUrl, 'https://images.openfoodfacts.org/bar.jpg', "the product's picture address is kept with the meal");
		assert.equal(bar.ingredients[0].unit, '1 bar');
	}

	// ---- A barcode, with no camera ----------------------------------------------------------
	await page.goto(`${BASE}/food/add`, { waitUntil: 'networkidle0' });
	await page.evaluate(() => {
		navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('refused', 'NotAllowedError'));
	});
	await click('Scan a barcode');
	await waitText('Camera access is off for this site.');
	assert.ok(await sees('A barcode can be typed in, or read from a photo.'));
	await fill('#barcode-digits', '12345');
	await click('Look up');
	await waitText('A barcode is 8 to 14 digits.');
	await fill('#barcode-digits', UNKNOWN_EAN);
	await click('Look up');
	await waitText(`That barcode is not in the food database. (${UNKNOWN_EAN})`);
	await fits('The scanner with no camera');
	await shot('5-scanner-no-camera');

	const chooser = () => page.waitForSelector('dialog[open] input[type="file"]');
	await (await chooser()).uploadFile(blank);
	await waitText('No barcode could be read in that photo.');
	await (await chooser()).uploadFile(photo);
	await waitText('Log it', 30_000);
	assert.ok(await sees('Greek Yogurt'), 'the barcode in the photo was read and looked up');
	assert.equal(fake.asked.at(-1), `/barcode/${YOGURT_EAN}`);
	await page.goBack();
	await page.waitForSelector('#food-search', { visible: true });

	// And typed, for one the database knows.
	await page.evaluate(() => {
		navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('none', 'NotFoundError'));
	});
	await click('Scan a barcode');
	await waitText('No camera was found.');
	await fill('#barcode-digits', '0 88884 90000 12');
	await click('Look up');
	await waitText('Log it');
	assert.ok(await sees('Protein Bar'));

	// ---- An ingredient found by search, added to a meal already logged -----------------------
	await page.goto(`${BASE}/food`, { waitUntil: 'networkidle0' });
	await waitText('Greek Yogurt');
	await page.evaluate(() => [...document.querySelectorAll('a[href^="/food/meal/"]')].find((a) => a.innerText.trim().startsWith('Greek Yogurt')).click());
	await waitText('Add ingredient');
	await click('Add ingredient');
	await page.waitForSelector('dialog[open] #food-search', { visible: true });
	await page.type('dialog[open] #food-search', 'chicken');
	await waitText('Chicken Breast');
	await click('Chicken Breast');
	await waitText('How many');
	assert.ok(await sees('195 kcal · 30 g protein\n'), 'a serving named by its weight does not repeat the weight');
	assert.ok(await sees('55 kcal · 8 g protein · 28 g'));
	assert.equal(await page.$eval('dialog[open] input[name="serving"]:checked', (el) => el.value), '1', 'it starts on the serving the database suggests');
	assert.ok(await sees('195 kcal · 30 g protein · 0 g carbs · 8 g fat'));
	await click('1 oz boneless, cooked');
	await fill('#serving-amount', '6');
	await waitText('330 kcal · 48 g protein · 0 g carbs · 12 g fat');
	await shot('6-measure');
	await fill('#serving-amount', '0');
	assert.equal(await page.$eval('dialog[open] button[type="submit"]', (el) => el.disabled), true, 'none of it cannot be added');
	await fill('#serving-amount', '1 1/2');
	await waitText('83 kcal · 12 g protein');
	await fill('#serving-amount', '6');
	await click('Add');
	await waitText('2 items');
	assert.ok(await sees('+68 g protein'), "the meal's totals are what its rows now add up to");
	// The sheet can still take one typed in.
	await click('Add ingredient');
	await click('Type it in instead');
	await page.waitForSelector('#ingredient-name', { visible: true });
	await click('Search instead');
	await page.waitForSelector('dialog[open] #food-search', { visible: true });
	// And one found by its barcode: the scanner opens over the sheet and hands the food back to it.
	await click('Scan a barcode');
	await waitText('How many', 30_000);
	assert.ok(await sees('Protein Bar'), 'the scanned food is measured in the sheet, not logged as a meal of its own');
	assert.ok(await sees('190 kcal · 21 g protein · 22 g carbs · 8 g fat'));
	assert.equal(await page.evaluate(() => document.querySelectorAll('dialog[open]').length), 1, 'the scanner closed once it had the food');
	await click('Back');
	await page.waitForSelector('dialog[open] #food-search', { visible: true });
	await click('Cancel');
	await click('Save');
	await page.waitForFunction(() => location.pathname === '/food');
	{
		const yogurt = (await meals()).find((meal) => meal.name === 'Greek Yogurt');
		assert.deepEqual([yogurt.kcal, yogurt.protein], [436, 68]);
		assert.deepEqual(
			yogurt.ingredients.map((row) => [row.name, row.unit, row.serving]),
			[
				['Greek Yogurt', '100 g', 2],
				['Chicken Breast', '1 oz boneless, cooked', 6]
			]
		);
		assert.equal(yogurt.origin, 'search', 'how a meal first got into the log does not change');
	}

	// ---- When the food database, or the lookup server, is in trouble ---------------------------
	fake.upstream = 'FatSecret error 21: Invalid IP address detected';
	await page.goto(`${BASE}/food/add`, { waitUntil: 'networkidle0' });
	await page.type('#food-search', 'protein');
	await waitText('The lookup server reported a problem: FatSecret error 21: Invalid IP address detected');
	fake.upstream = null;
	await fill('#food-search', 'protein bar');
	await waitText('Quest');
	assert.ok(!(await sees('reported a problem')), 'the next search that works clears the message');

	lookupUp = false;
	await fill('#food-search', 'chicken');
	await waitText('The lookup server could not be reached.');
	await page.goto(`${BASE}/settings/lookup`, { waitUntil: 'networkidle0' });
	await waitText('No server answered at that address.');
	lookupUp = true;
	await click('Check again');
	await waitText('The lookup server answered and accepted the token.');

	// ---- Taking it away -----------------------------------------------------------------------
	await click('Remove the lookup server');
	await click('Remove');
	await waitText('No lookup server set');
	assert.equal(existsSync(settingsFile), false, 'the address and token are gone from the server');
	await page.goto(`${BASE}/food/add`, { waitUntil: 'networkidle0' });
	await waitText('need a lookup server');
	const kept = await meals();
	assert.deepEqual(kept.map((meal) => meal.kcal).sort((a, b) => a - b), [190, 436], 'meals already logged keep their figures');
	// A meal with looked-up rows opens without the lookup, its servings fixed as text.
	await page.goto(`${BASE}/food`, { waitUntil: 'networkidle0' });
	await page.evaluate(() => [...document.querySelectorAll('a[href^="/food/meal/"]')].find((a) => a.innerText.trim().startsWith('Greek Yogurt')).click());
	await waitText('2 items');
	assert.equal(await page.$('button[aria-label^="Change the serving"]'), null);
	await waitGone('loading');

	assert.deepEqual(outside, [], 'the phone asked nothing of any server but this one (the barcode reader included)');

	console.log(`Lookup e2e passed (${fake.asked.length} requests to the stand-in).`);
} catch (e) {
	failed = true;
	console.error(e);
	console.error(await page?.evaluate(() => `${location.pathname}${location.search}\n${document.body.innerText}`).catch(() => ''));
	if (SHOTS) await page?.screenshot({ path: join(SHOTS, 'lookup-failure.png'), fullPage: true }).catch(() => {});
} finally {
	await browser?.close();
	await new Promise((done) => {
		app.once('exit', done);
		app.kill();
	});
	lookup.closeAllConnections();
	lookup.close();
	rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
