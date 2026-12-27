// Reading a meal from a photo or a description, in a real browser at phone
// size, against the production build and a stand-in for a home model server
// (Ollama's API, answering slowly, thinking before it writes): setting the
// model up, a photo, a description, each way the model can fail, stopping
// part-way, and when the model is loaded ahead and handed back.
//
//   npm run e2e      builds, then runs this after the other browser tests
//
// Set SHOTS=<dir> to keep screenshots (SCHEME=dark for the dark theme).

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { fakeModel } from '../server/fake-model.ts';

const SHOTS = process.env.SHOTS;
const CHROME =
	process.env.CHROME ??
	['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(
		(p) => existsSync(p)
	);
if (!CHROME) throw new Error('No Chrome found. Set CHROME to its path.');
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
if (!existsSync('build/index.js')) throw new Error('No build found. Run `npm run build` first (npm run e2e does).');

const KEY = 'e2e-model-key-0123456789abcdef';
const MODEL = 'qwen3.8:27b';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- The stand-in model server --------------------------------------------------
// The same stand-in the unit tests use, served over HTTP a piece at a time, so
// a scan takes a couple of seconds and its stages can be seen.
const fake = fakeModel({ key: KEY });
let pace = 15;
let abandoned = 0;
const serve = (answering) =>
	createServer(async (req, res) => {
		const parts = [];
		for await (const part of req) parts.push(part);
		const gone = new AbortController();
		res.on('close', () => {
			if (!res.writableEnded) {
				abandoned++;
				gone.abort();
			}
		});
		let answer;
		try {
			answer = await answering(`http://model${req.url}`, {
				method: req.method,
				headers: req.headers.authorization ? { authorization: req.headers.authorization } : {},
				body: parts.length > 0 ? Buffer.concat(parts).toString() : undefined,
				signal: gone.signal
			});
		} catch {
			return void req.socket.destroy();
		}
		res.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') ?? 'application/json' });
		try {
			for await (const piece of answer.body ?? []) {
				res.write(piece);
				await sleep(pace);
			}
		} catch {
			return void res.destroy();
		}
		res.end();
	});
const model = serve(fake.fetch);
await new Promise((r) => model.listen(0, '127.0.0.1', r));
const ADDRESS = `127.0.0.1:${model.address().port}`;
const chats = () => fake.asked.filter((a) => a.path === '/v1/chat/completions');
const native = () => fake.asked.filter((a) => a.path.startsWith('/api/')).map((a) => `${a.path}${a.body?.keep_alive ? ` ${a.body.keep_alive}` : ''}`);

// ---- The app --------------------------------------------------------------------
const dir = mkdtempSync(join(tmpdir(), 'trimodal-analyze-e2e-'));
const port = 6100 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${port}`;
const settingsFile = join(dir, 'ai.json');
// Kept photos go in a folder beside the database.
const photosFolder = join(dir, 'meal-photos');
const keptFiles = () => (existsSync(photosFolder) ? readdirSync(photosFolder) : []);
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
		TRIMODAL_LOOKUP_FILE: '',
		TRIMODAL_AI_URL: '',
		TRIMODAL_AI_MODEL: '',
		TRIMODAL_AI_KEY: '',
		TRIMODAL_AI_FILE: ''
	},
	stdio: 'ignore'
});
const api = async (path, method = 'GET', body) => {
	const response = await fetch(BASE + path, {
		method,
		headers: method === 'GET' ? undefined : { 'content-type': 'application/json' },
		body: method === 'GET' ? undefined : JSON.stringify(body ?? {})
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
	await sleep(250);
}

let browser;
let page;
let failed = false;
try {
	// ---- With no model set, nothing is asked ----------------------------------------------
	assert.deepEqual((await api('/api/food/ai')).ai, { configured: false, baseUrl: null, model: null, keySaved: false, keepLoaded: false, from: null });
	const unset = await api('/api/food/analyze', 'POST', { description: 'toast' });
	assert.equal(unset.status, 409);
	assert.equal(unset.failure, 'notConfigured');
	assert.equal((await api('/api/food/day')).ai, false);
	assert.equal((await api('/api/food/ai/warm', 'POST')).warming, false);
	assert.equal(fake.asked.length, 0);

	browser = await puppeteer.launch({ executablePath: CHROME, headless: true });

	// A photo as a phone takes one: far larger than the model needs.
	const card = await browser.newPage();
	await card.setViewport({ width: 2000, height: 1500, deviceScaleFactor: 1 });
	await card.setContent(
		'<body style="margin:0;background:#3b2f2f"><div style="margin:250px auto;width:1000px;height:1000px;border-radius:50%;background:#f4f0e6;display:grid;place-items:center"><div style="width:600px;height:400px;border-radius:40%;background:#c98b4a"></div></div>'
	);
	const photo = join(dir, 'dinner.png');
	await card.screenshot({ path: photo });
	const notAPicture = join(dir, 'notes.png');
	(await import('node:fs')).writeFileSync(notAPicture, 'these are not the bytes of a picture');

	page = await browser.newPage();
	page.on('pageerror', (e) => console.error('page error:', e.message));
	page.on('console', (m) => m.type() === 'error' && !/status of [45]/.test(m.text()) && console.error('console error:', m.text()));
	// Nothing the phone loads may come from anywhere but this app's own server.
	const outside = [];
	await page.setRequestInterception(true);
	// Set to have the next photo sent for keeping answered as a full disk would answer it.
	let refusePhoto = false;
	page.on('request', (request) => {
		const url = request.url();
		if (refusePhoto && request.method() === 'PUT' && url.endsWith('/photo')) {
			refusePhoto = false;
			return void request.respond({
				status: 507,
				contentType: 'application/json',
				body: JSON.stringify({ ok: false, message: 'The server could not store the photo.' })
			});
		}
		if (url.startsWith(BASE) || url.startsWith('data:') || url.startsWith('blob:')) return void request.continue();
		outside.push(url);
		void request.abort();
	});
	await page.setViewport({ width: 430, height: 932, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
	await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: process.env.SCHEME === 'dark' ? 'dark' : 'light' }]);
	const shot = async (name) => {
		if (SHOTS) await page.screenshot({ path: join(SHOTS, `analyze-${name}.png`) });
	};
	const text = async () => (await page.evaluate(() => document.body.innerText)).toLowerCase();
	const sees = async (needle) => (await text()).includes(needle.toLowerCase());
	const waitText = (needle, timeout = 20_000) =>
		page.waitForFunction((n) => document.body.innerText.toLowerCase().includes(n), { timeout }, needle.toLowerCase());
	const click = async (label) => {
		const handle = await page.evaluateHandle((l) => {
			const dialogs = [...document.querySelectorAll('dialog[open]')];
			const within = dialogs.length > 0 ? dialogs[dialogs.length - 1] : document;
			const seen = [...within.querySelectorAll('button, a, label.btn, label.keep')].filter((el) => el.getClientRects().length > 0 && !el.disabled);
			const name = (el) => (el.getAttribute('aria-label') ?? el.innerText).trim().toLowerCase();
			return seen.find((el) => name(el) === l) ?? seen.find((el) => name(el).startsWith(l));
		}, label.toLowerCase());
		assert.ok(handle.asElement(), `no control labelled "${label}"`);
		await handle.asElement().evaluate((el) => el.scrollIntoView({ block: 'center' }));
		await handle.asElement().click();
	};
	const fill = async (selector, value) => {
		const field = await page.waitForSelector(selector, { visible: true });
		await field.evaluate((el) => {
			el.scrollIntoView({ block: 'center' });
			el.focus();
			el.select();
		});
		await page.keyboard.press('Backspace');
		if (value !== '') await field.type(value);
	};
	const fits = async (where) =>
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${where} fits the phone's width`);
	const meals = async () => (await api('/api/food/day')).day.meals;
	const onPage = (path) => page.waitForFunction((p) => location.pathname === p, {}, path);
	const choosePhoto = async (file) => (await page.waitForSelector('input[aria-label="A photo of the meal"]')).uploadFile(file);

	await page.goto(`${BASE}/food/add`, { waitUntil: 'networkidle0' });
	await waitText('needs an AI model');
	assert.equal(await page.$('input[aria-label="A photo of the meal"]'), null, 'there is no photo button to press');
	assert.ok(!(await sees('Describe')));
	await click('Set up an AI model');
	await waitText('No AI model set');

	// ---- Setting it up --------------------------------------------------------------------
	await fill('#ai-url', 'not an address');
	await fill('#ai-model', MODEL);
	await click('Save and check');
	await waitText('That is not a server address.');
	assert.equal(existsSync(settingsFile), false, 'a refused address is not kept');

	// The server's own list, to pick the model from. It needs the key.
	await fill('#ai-url', ADDRESS);
	await fill('#ai-model', '');
	await click("List the server's models");
	await waitText('The model server refused the API key.');
	await fill('#ai-key', KEY);
	await click("List the server's models");
	await waitText('Models on the server');
	assert.ok(await sees('llama3.2-vision'));
	await click(MODEL);
	assert.equal(await page.$eval('#ai-model', (el) => el.value), MODEL, 'picking a model fills the field');
	assert.equal(existsSync(settingsFile), false, 'listing models saves nothing');

	await click('Save and check');
	await waitText(`The model server answered and has ${MODEL}.`);
	assert.ok(await sees(`http://${ADDRESS}/v1`), 'the address is shown as it will be used');
	assert.equal(await page.$eval('#ai-key', (el) => el.value), '', 'the key field is emptied once saved');
	assert.ok(!(await page.content()).includes(KEY), 'the key is nowhere on the page');
	const status = await api('/api/food/ai?check=1');
	assert.deepEqual(status.ai, { configured: true, baseUrl: `http://${ADDRESS}/v1`, model: MODEL, keySaved: true, keepLoaded: false, from: 'file' });
	assert.ok(!JSON.stringify(status).includes(KEY), 'the server never tells the phone the key');
	assert.equal(statSync(settingsFile).mode & 0o777, 0o600, "the settings file is the server's alone to read");
	await fits('The AI model page');
	await shot('1-settings');

	// A model the server does not have is saved, and said to be missing.
	await fill('#ai-model', 'not-pulled:7b');
	await click('Save and check');
	await waitText('lists no model called not-pulled:7b');
	await fill('#ai-model', MODEL);
	await click('Save and check');
	await waitText(`The model server answered and has ${MODEL}.`);

	// A different address does not get the saved key.
	const sentElsewhere = [];
	const elsewhere = createServer((req, res) => {
		sentElsewhere.push(req.headers.authorization ?? null);
		res.writeHead(200, { 'content-type': 'application/json' });
		res.end(JSON.stringify({ data: [{ id: MODEL }] }));
	});
	await new Promise((r) => elsewhere.listen(0, '127.0.0.1', r));
	await fill('#ai-url', `127.0.0.1:${elsewhere.address().port}`);
	await waitText('a new address needs it typed again');
	await click("List the server's models");
	await waitText('Models on the server');
	await click('Cancel');
	await click('Save and check');
	await waitText(`The model server answered and has ${MODEL}.`);
	assert.deepEqual(sentElsewhere, [null, null], 'the saved key did not follow the address, to list models or to save');
	assert.equal((await api('/api/food/ai')).ai.keySaved, false);
	elsewhere.close();
	await fill('#ai-url', ADDRESS);
	await fill('#ai-key', KEY);
	await click('Save and check');
	await waitText(`The model server answered and has ${MODEL}.`);
	fake.asked.length = 0;

	// ---- A photo --------------------------------------------------------------------------
	await page.goto(`${BASE}/food/add`, { waitUntil: 'networkidle0' });
	await page.waitForSelector('input[aria-label="A photo of the meal"]');
	await sleep(300);
	assert.deepEqual(native(), [], 'the model is not loaded ahead unless that was asked for');
	await fits('The Add food page');
	await shot('2-add');

	await choosePhoto(notAPicture);
	await waitText('That file could not be read as a picture.');
	assert.equal(chats().length, 0);

	await choosePhoto(photo);
	await onPage('/food/analyze');
	await waitText('characters of reasoning so far');
	await waitText('The answer so far');
	await waitText('Chicken rice bowl');
	assert.ok(await sees('Still being written; any of it can change.'));
	await shot('3-reading');
	await onPage('/food/review');
	await waitText('Log it');
	assert.ok(await sees('The portion was hard to judge from this photo: no size reference visible. Every figure here can be changed.'));
	assert.ok(await sees('+48 g protein'));
	assert.ok(await sees('3 items'));
	assert.ok((await sees('grilled chicken')) && (await sees('oz')) && (await sees('tbsp')));
	assert.ok(await page.$eval('figure.photo img', (el) => el.src.startsWith('blob:') && el.naturalWidth > 0), 'the photo is shown while the meal is reviewed');
	assert.ok(await sees('A smaller copy of this photo is kept with the meal.'));
	assert.deepEqual(keptFiles(), [], 'nothing is kept before the meal is logged');
	await fits('The review page');
	await shot('4-review');

	{
		// What the model was sent: the prompt, and the photo shrunk to 768 on its shorter side.
		assert.equal(chats().length, 1, 'one request to the model for one photo');
		const { body, authorization } = chats()[0];
		assert.equal(authorization, `Bearer ${KEY}`);
		assert.equal(body.model, MODEL);
		assert.equal(body.stream, true);
		const [image, words] = body.messages[1].content;
		assert.equal(words.text, 'Analyze this food image. Return only the JSON.');
		assert.ok(image.image_url.url.startsWith('data:image/jpeg;base64,/9j/'), 'the photo went as a JPEG');
		assert.ok(image.image_url.url.length < 400_000, 'and a small one');
		const size = await card.evaluate(async (url) => {
			const picture = new Image();
			picture.src = url;
			await picture.decode();
			return [picture.naturalWidth, picture.naturalHeight];
		}, image.image_url.url);
		assert.deepEqual(size, [1024, 768]);
	}

	// Not kept loaded: once the scan is over the model's hold is looked at, never lengthened.
	await sleep(400);
	assert.deepEqual(native(), ['/api/ps'], 'a model that was never loaded is not loaded in order to release it');

	// Three tablespoons of sauce instead of two, then log it.
	await page.evaluate(() => {
		const field = [...document.querySelectorAll('.amount input')].at(-1);
		field.focus();
		field.select();
	});
	await page.keyboard.type('3');
	await page.keyboard.press('Tab');
	await waitText('665');
	await click('Log it');
	await onPage('/food');
	{
		const [bowl] = await meals();
		assert.equal(bowl.name, 'Chicken rice bowl');
		assert.equal(bowl.origin, 'photo');
		assert.equal(bowl.kcal, 665);
		assert.equal(bowl.imageUrl, null);
		assert.deepEqual(bowl.ingredients.map((row) => [row.id, row.unit, row.serving]), [
			['', 'oz', 6],
			['', 'cup', 1.5],
			['', 'tbsp', 3]
		]);
	}

	// ---- The photo is kept with the meal, small -------------------------------------------------
	let bowlPhoto;
	{
		const day = await api('/api/food/day');
		const [bowl] = day.day.meals;
		bowlPhoto = day.photos[bowl.id];
		assert.match(bowlPhoto, /^[0-9a-f-]{36}\.jpg$/, 'the meal names its photo');
		assert.deepEqual(keptFiles(), [bowlPhoto], 'one file, in the folder beside the database');
		const onDisk = readFileSync(join(photosFolder, bowlPhoto));
		const served = await fetch(`${BASE}/api/food/photos/${bowlPhoto}`);
		assert.equal(served.status, 200);
		assert.equal(served.headers.get('content-type'), 'image/jpeg');
		assert.match(served.headers.get('cache-control'), /private/);
		const bytes = Buffer.from(await served.arrayBuffer());
		assert.ok(bytes.equals(onDisk), 'what is served is what is on disk');
		assert.deepEqual([...bytes.subarray(0, 3)], [0xff, 0xd8, 0xff], 'and it is a JPEG');
		// Shrunk again from what the model was sent: 1024x768 becomes 800x600, and weighs less.
		const size = await card.evaluate(async (url) => {
			const picture = new Image();
			picture.src = url;
			await picture.decode();
			return [picture.naturalWidth, picture.naturalHeight];
		}, `data:image/jpeg;base64,${bytes.toString('base64')}`);
		assert.deepEqual(size, [800, 600]);
		const sentToModel = Buffer.from(chats()[0].body.messages[1].content[0].image_url.url.split(',')[1], 'base64');
		assert.ok(bytes.length < sentToModel.length, `the kept copy (${bytes.length} bytes) is smaller than the model's (${sentToModel.length})`);
		assert.ok(bytes.length < 200_000);
		assert.equal((await api('/api/food/photos')).photos.count, 1);
		assert.equal((await api('/api/food/photos')).photos.bytes, bytes.length);
		// The day's list shows it beside the meal.
		await page.waitForFunction(
			(src) => [...document.querySelectorAll('img.thumb')].some((img) => img.getAttribute('src') === src && img.complete && img.naturalWidth > 0),
			{},
			`/api/food/photos/${bowlPhoto}`
		);
		await shot('7-day-with-photo');
		// Nothing but a kept photo's name is ever served from that folder.
		for (const asked of ['ai.json', `${bowlPhoto}.part`, '00000000-0000-4000-8000-000000000000.jpg']) {
			assert.equal((await fetch(`${BASE}/api/food/photos/${asked}`)).status, 404, `${asked} is not served`);
		}
		assert.equal((await api(`/api/food/meals/${bowl.id}/photo`, 'PUT', { image: 'bm90IGEgcGhvdG8=' })).status, 422, 'what is not a JPEG is not kept');
		assert.equal((await api('/api/food/meals/no-such-meal-here/photo', 'PUT', { image: bytes.toString('base64') })).status, 404);
		assert.deepEqual(keptFiles(), [bowlPhoto]);
	}

	// ---- A description --------------------------------------------------------------------
	fake.asked.length = 0;
	fake.answer = { name: 'Eggs and toast', confidence: 'high', ingredients: [{ name: 'fried eggs', amount: 2, unit: 'piece', servingGrams: 100, kcal: 180, protein: 12, fat: 14 }, { name: 'buttered toast', amount: 1, unit: 'slice', servingGrams: 40, kcal: 120, protein: 3, carbs: 15, fat: 5 }] };
	await page.goto(`${BASE}/food/add`, { waitUntil: 'networkidle0' });
	await click('Describe');
	await page.waitForSelector('#describe-text', { visible: true });
	assert.equal(await page.$eval('dialog[open] button[type="submit"]', (el) => el.disabled), true, 'nothing to estimate until something is said');
	await page.type('#describe-text', '2 fried eggs and a slice of buttered toast');
	await click('Estimate');
	await onPage('/food/analyze');
	await waitText('“2 fried eggs and a slice of buttered toast”');
	await onPage('/food/review');
	await waitText('Log it');
	assert.ok(await sees('Eggs and toast'));
	assert.ok(await sees('+15 g protein'));
	assert.ok(!(await sees('hard to judge')), 'a portion the model was sure of carries no note');
	assert.deepEqual(chats()[0].body.messages[1].content, [
		{ type: 'text', text: 'Estimate nutrition for this meal description: 2 fried eggs and a slice of buttered toast. Return only the JSON.' }
	]);
	await click('Log it');
	await onPage('/food');
	assert.equal((await meals()).find((meal) => meal.name === 'Eggs and toast').origin, 'described');

	// ---- Ingredients read into a meal already logged -----------------------------------------
	// From inside a meal, the reading happens in the sheet: the meal stays open behind it.
	const openMeal = async (name) => {
		await page.goto(`${BASE}/food`, { waitUntil: 'networkidle0' });
		const link = await page.evaluateHandle(
			(n) => [...document.querySelectorAll('a[href^="/food/meal/"]')].find((a) => a.innerText.trim().startsWith(n)),
			name
		);
		assert.ok(link.asElement(), `no meal called "${name}" in the day's list`);
		await link.asElement().click();
		await waitText('Add ingredient');
		return new URL(page.url()).pathname;
	};
	const sheetSays = async (needle) =>
		assert.ok(
			(await page.$eval('dialog[open]', (el) => el.innerText.toLowerCase().replace(/\s+/g, ' '))).includes(needle.toLowerCase()),
			`the sheet says "${needle}"`
		);
	fake.asked.length = 0;
	// Half an avocado at 160 kcal: the model gives a component's total, and the row is that total for its count.
	fake.answer = {
		name: 'Avocado and egg',
		confidence: 'medium',
		confidenceReason: 'egg size unknown',
		ingredients: [
			{ name: 'avocado', amount: 0.5, unit: 'piece', servingGrams: 100, kcal: 160, protein: 2, carbs: 9, fat: 15 },
			{ name: 'fried egg', amount: 1, unit: 'piece', servingGrams: 50, kcal: 90, protein: 6, fat: 7 }
		]
	};
	const eggsPath = await openMeal('Eggs and toast');
	await click('Add ingredient');
	await page.waitForSelector('dialog[open] input[aria-label="A photo of what to add"]');
	await click('Describe it');
	await page.waitForSelector('#ingredient-said', { visible: true });
	assert.equal(await page.$eval('dialog[open] button[type="submit"]', (el) => el.disabled), true, 'nothing to estimate until something is said');
	await page.type('#ingredient-said', 'half an avocado and a fried egg');
	await click('Estimate');
	await waitText('Reading the description');
	await waitText('Add 2 ingredients');
	await sheetSays('Avocado and egg');
	await sheetSays('The portion was hard to judge from that description: egg size unknown. Every figure here can be changed.');
	await sheetSays('avocado 0.5 piece · 160 kcal · 2 g protein');
	await sheetSays('fried egg 1 piece · 90 kcal · 6 g protein');
	await sheetSays('250 kcal · 8 g protein · 9 g carbs · 22 g fat');
	assert.equal(new URL(page.url()).pathname, eggsPath, 'the meal being corrected is still the page');
	assert.deepEqual(chats()[0].body.messages[1].content, [
		{ type: 'text', text: 'Estimate nutrition for this meal description: half an avocado and a fried egg. Return only the JSON.' }
	]);
	await fits('The sheet with what the model read');
	await shot('6-read-into-a-meal');
	await click('Add 2 ingredients');
	await waitText('4 items');
	// The eggs and toast were 300 kcal and 15 g of protein.
	assert.ok(await sees('+23 g protein'));
	assert.equal((await meals()).find((meal) => meal.name === 'Eggs and toast').kcal, 300, 'nothing is stored until the meal is saved');
	await click('Save');
	await onPage('/food');
	{
		const eggs = (await meals()).find((meal) => meal.name === 'Eggs and toast');
		assert.equal(eggs.kcal, 550);
		assert.equal(eggs.protein, 23);
		assert.equal(eggs.origin, 'described', 'how the meal first got here is not rewritten');
		assert.deepEqual(eggs.ingredients.map((row) => [row.name, row.unit, row.serving]), [
			['fried eggs', 'piece', 2],
			['buttered toast', 'slice', 1],
			['avocado', 'piece', 0.5],
			['fried egg', 'piece', 1]
		]);
	}

	// A photo from inside the sheet: one the model cannot read, then one it can, then one stopped part-way.
	const bowlPath = await openMeal('Chicken rice bowl');
	await click('Add ingredient');
	const sheetPhoto = async (file) => (await page.waitForSelector('dialog[open] input[aria-label="A photo of what to add"]')).uploadFile(file);
	await sheetPhoto(notAPicture);
	await waitText('That file could not be read as a picture.');
	fake.mode = 'notFood';
	await sheetPhoto(photo);
	await waitText('No recognizable food detected');
	fake.mode = 'ok';
	fake.answer = { name: 'Apple', kcal: 95, protein: 0, carbs: 25, fat: 0, servingUnit: 'piece', servingGrams: 180, confidence: 'high' };
	await click('Try again');
	await waitText('1 piece · 95 kcal · 0 g protein');
	assert.equal(await page.$eval('dialog[open] .actions .btn.filled', (el) => el.innerText.trim()), 'Add', 'one row is added as one');
	// Going back adds nothing.
	await click('Back');
	await page.waitForSelector('#ingredient-name', { visible: true });
	fake.mode = 'hang';
	abandoned = 0;
	await sheetPhoto(photo);
	await waitText('Reading the photo');
	await waitText('Waiting for the model. One that was not loaded takes a while to start.');
	await click('Cancel');
	await page.waitForSelector('#ingredient-name', { visible: true });
	for (let i = 0; abandoned === 0 && i < 40; i++) await sleep(100);
	assert.ok(abandoned > 0, "stopping in the sheet stops the server's request to the model");
	// A description stopped part-way comes back to the words as typed, ready to change.
	abandoned = 0;
	await click('Describe it');
	await page.type('#ingredient-said', 'a handful of almonds');
	await click('Estimate');
	await waitText('Reading the description');
	await click('Cancel');
	await page.waitForSelector('#ingredient-said', { visible: true });
	assert.equal(await page.$eval('#ingredient-said', (el) => el.value), 'a handful of almonds');
	for (let i = 0; abandoned === 0 && i < 40; i++) await sleep(100);
	assert.ok(abandoned > 0);
	await click('Back');
	await page.waitForSelector('#ingredient-name', { visible: true });
	// Closing the sheet on a reading stops it too.
	abandoned = 0;
	await sheetPhoto(photo);
	await waitText('Reading the photo');
	await page.keyboard.press('Escape');
	await page.waitForFunction(() => !document.querySelector('dialog[open]'));
	for (let i = 0; abandoned === 0 && i < 40; i++) await sleep(100);
	assert.ok(abandoned > 0, 'closing the sheet stops the reading');
	fake.mode = 'ok';
	assert.equal(new URL(page.url()).pathname, bowlPath);
	assert.ok(await sees('3 items'), 'nothing was added by readings that were left');

	// ---- When the model has nothing to give -------------------------------------------------
	const readPhoto = async () => {
		await page.goto(`${BASE}/food/add`, { waitUntil: 'networkidle0' });
		await choosePhoto(photo);
		await onPage('/food/analyze');
	};
	fake.mode = 'notFood';
	await readPhoto();
	await waitText('No recognizable food detected');
	assert.ok((await sees('Try again')) && (await sees('Type it in instead')));
	await shot('5-not-food');
	// The same photo again, to a model that now sees the food.
	fake.mode = 'ok';
	fake.answer = { name: 'Apple', kcal: 95, protein: 0, carbs: 25, fat: 0, servingUnit: 'piece', servingGrams: 180, confidence: 'low', confidenceReason: '' };
	await click('Try again');
	await onPage('/food/review');
	await waitText('Apple');
	assert.ok(await sees('The portion was hard to judge from this photo. Every figure here can be changed.'));
	assert.equal((await meals()).length, 2, 'nothing is logged by a reading alone');

	fake.mode = 'thoughtOut';
	fake.asked.length = 0;
	await readPhoto();
	await waitText('The model reasoned through the meal and stopped before writing an answer.');
	assert.equal(chats().length, 1, 'a model that thought itself out is not asked the same thing again');

	fake.mode = 'serverError';
	await readPhoto();
	await waitText('The AI provider reported a problem of its own: CUDA out of memory');

	fake.mode = 'down';
	await readPhoto();
	await waitText('The AI model could not be reached, or did not answer in time.');
	await click('Type it in instead');
	await onPage('/food/custom');

	// ---- Stopping part-way --------------------------------------------------------------------
	fake.mode = 'hang';
	abandoned = 0;
	await readPhoto();
	await waitText('Waiting for the model. One that was not loaded takes a while to start.');
	await click('Cancel');
	await onPage('/food/add');
	for (let i = 0; abandoned === 0 && i < 40; i++) await sleep(100);
	assert.ok(abandoned > 0, "stopping on the phone stops the server's request to the model");
	fake.mode = 'ok';

	// Opening the reading page with nothing to read says so.
	await page.goto(`${BASE}/food/analyze`, { waitUntil: 'networkidle0' });
	await waitText('There is no photo or description waiting to be read.');

	// ---- Looking after kept photos -----------------------------------------------------------------
	fake.mode = 'ok';
	{
		const day = await api('/api/food/day');
		assert.deepEqual(Object.values(day.photos), [bowlPhoto], 'a meal from a description, and rows read into a meal, keep no photo');
		// Settings says what the photos weigh.
		await page.goto(`${BASE}/settings`, { waitUntil: 'networkidle0' });
		await waitText('1 kept on the server');
		await fits('Settings');

		// A meal logged while the disk refuses its photo is still logged, and says so.
		fake.answer = { name: 'Apple', kcal: 95, protein: 0, carbs: 25, fat: 0, servingUnit: 'piece', servingGrams: 180, confidence: 'high' };
		await readPhoto();
		await onPage('/food/review');
		await waitText('Log it');
		refusePhoto = true;
		await click('Log it');
		await waitText('The meal is logged');
		assert.ok(await sees('Its photo was not kept. The server could not store the photo.'));
		await click('OK');
		await onPage('/food');
		const apple = (await meals()).find((meal) => meal.name === 'Apple');
		assert.ok(apple, 'the meal is in the log');
		assert.equal((await api('/api/food/day')).photos[apple.id], undefined);
		assert.deepEqual(keptFiles(), [bowlPhoto]);

		// The same again with the disk taking it; then the meal is deleted, and its photo goes with it.
		fake.answer = { name: 'Pear', kcal: 100, protein: 1, carbs: 27, fat: 0, servingUnit: 'piece', servingGrams: 180, confidence: 'high' };
		await readPhoto();
		await onPage('/food/review');
		await waitText('Log it');
		await click('Log it');
		await onPage('/food');
		const pear = (await meals()).find((meal) => meal.name === 'Pear');
		const pearPhoto = (await api('/api/food/day')).photos[pear.id];
		assert.ok(pearPhoto && pearPhoto !== bowlPhoto);
		assert.deepEqual(keptFiles().sort(), [bowlPhoto, pearPhoto].sort());
		await openMeal('Pear');
		await page.waitForFunction(() => {
			const img = document.querySelector('figure.photo img');
			return img && img.complete && img.naturalWidth > 0;
		});
		await fits('A meal with its photo');
		await shot('8-meal-with-photo');
		await click('Delete');
		await click('Delete');
		await onPage('/food');
		assert.deepEqual(keptFiles(), [bowlPhoto], 'a deleted meal does not leave its photo behind');
		assert.equal((await fetch(`${BASE}/api/food/photos/${pearPhoto}`)).status, 404);

		// A photo read and then walked away from is not kept with the next meal logged.
		fake.answer = { name: 'Plum', kcal: 30, protein: 0, carbs: 8, fat: 0, servingUnit: 'piece', servingGrams: 66, confidence: 'high' };
		await readPhoto();
		await onPage('/food/review');
		await waitText('Plum');
		assert.ok(await page.$('figure.photo img'));
		// Left by the page's own Cancel, as a thumb would: the app stays open, and so does what it holds in memory.
		await click('Cancel');
		await onPage('/food/add');
		await page.waitForSelector('input[aria-label="A photo of the meal"]');
		// An earlier meal logged again came another way, and has no photo of its own.
		await click('Eggs and toast');
		await onPage('/food/review');
		await waitText('Log it');
		assert.equal(await page.$('figure.photo'), null, 'a meal logged again is reviewed with no photo');
		await click('Log it');
		await onPage('/food');
		const twice = (await meals()).filter((meal) => meal.name === 'Eggs and toast');
		assert.equal(twice.length, 2);
		const named = (await api('/api/food/day')).photos;
		assert.ok(twice.every((meal) => named[meal.id] === undefined), 'and is logged with none');
		assert.deepEqual(keptFiles(), [bowlPhoto]);
		const again = twice.sort((a, b) => b.loggedAtMs - a.loggedAtMs)[0];
		assert.equal((await api(`/api/food/meals/${again.id}`, 'DELETE')).status, 200);

		// A photo can be taken off a meal that stays.
		await openMeal('Chicken rice bowl');
		await page.waitForSelector('figure.photo img');
		await click('Remove photo');
		await waitText('Remove this photo?');
		await click('Remove');
		await page.waitForFunction(() => !document.querySelector('figure.photo'));
		assert.ok(await sees('3 items'), 'the meal is still open, as it was');
		assert.deepEqual(keptFiles(), []);
		assert.equal((await fetch(`${BASE}/api/food/photos/${bowlPhoto}`)).status, 404);
		assert.deepEqual((await api('/api/food/photos')).photos, { count: 0, bytes: 0 });
		assert.ok((await meals()).some((meal) => meal.name === 'Chicken rice bowl'));
	}

	// ---- Kept loaded ---------------------------------------------------------------------------
	await page.goto(`${BASE}/settings/ai`, { waitUntil: 'networkidle0' });
	await waitText(`The model server answered and has ${MODEL}.`);
	await click('Keep the model loaded');
	await waitText('held about ten minutes');
	await click('Save and check');
	await page.waitForFunction(() => !document.body.innerText.includes('Saving…'));
	assert.equal((await api('/api/food/ai')).ai.keepLoaded, true);
	assert.equal((await api('/api/food/ai')).ai.keySaved, true, 'a blank key keeps the saved one for the same address');
	fake.asked.length = 0;
	fake.loaded = false;
	await page.goto(`${BASE}/food/add`, { waitUntil: 'networkidle0' });
	for (let i = 0; native().length === 0 && i < 40; i++) await sleep(100);
	assert.deepEqual(native(), ['/api/generate 10m'], 'opening Add food loads the model and asks for it to be held');
	await page.goto(`${BASE}/food/add`, { waitUntil: 'networkidle0' });
	await sleep(400);
	assert.deepEqual(native(), ['/api/generate 10m'], 'and does not ask again minutes later');
	await choosePhoto(photo);
	await onPage('/food/review');
	await sleep(400);
	assert.deepEqual(native(), ['/api/generate 10m'], 'a model that is to be kept loaded is not handed back after a scan');

	// ---- Taking it away -----------------------------------------------------------------------
	await page.goto(`${BASE}/settings/ai`, { waitUntil: 'networkidle0' });
	await click('Remove the AI model');
	await click('Remove');
	await waitText('No AI model set');
	assert.equal(existsSync(settingsFile), false, 'the address, model and key are gone from the server');
	await page.goto(`${BASE}/food/add`, { waitUntil: 'networkidle0' });
	await waitText('needs an AI model');
	// The bowl, the eggs, and the apple logged while its photo was refused.
	assert.equal((await meals()).length, 3, 'meals already logged are untouched');

	assert.deepEqual(outside, [], 'the phone asked nothing of any server but this one');
	console.log(`Analyze e2e passed (${fake.asked.length} requests to the stand-in at the end; pace ${pace} ms).`);
} catch (e) {
	failed = true;
	console.error(e);
	console.error(await page?.evaluate(() => `${location.pathname}${location.search}\n${document.body.innerText}`).catch(() => ''));
	if (SHOTS) await page?.screenshot({ path: join(SHOTS, 'analyze-failure.png'), fullPage: true }).catch(() => {});
} finally {
	await browser?.close();
	await new Promise((done) => {
		app.once('exit', done);
		app.kill();
	});
	model.closeAllConnections();
	model.close();
	rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
