// Connects the app to a stand-in Garmin in a real browser, at phone size:
// paste the key, run the first sync, see what it kept, and answer a lifting
// length the watch changed.
//
//   npm run e2e      builds, then runs this after the logger test
//
// The stand-in speaks the parts of Garmin's Personal API the sync uses. The
// real one has not been run against yet.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

const KEY = 'e2e-stand-in-key-0123456789';
const HOUR = 3_600_000;
const NOW = Date.now();
const pad = (n) => String(n).padStart(2, '0');
const gmt = (ms) => {
	const d = new Date(ms);
	return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
};
const day = (ms) => gmt(ms).slice(0, 10);
const liftStart = NOW - 30 * HOUR;
const activity = (id, typeKey, startMs, minutes, more = {}) => ({
	activityId: id,
	activityName: typeKey,
	startTimeGMT: gmt(startMs),
	startTimeLocal: gmt(startMs - 7 * HOUR),
	activityType: { typeId: 1, typeKey, parentTypeId: 17 },
	duration: minutes * 60,
	elapsedDuration: minutes * 60 + 30,
	...more
});
const ACTIVITIES = [
	// 42 min by the watch's zones: 6 moderate, 6 hard, so 30 easy.
	activity(9001, 'running', NOW - 50 * HOUR, 42, {
		distance: 8000,
		averageHR: 150,
		hrTimeInZone_1: 600,
		hrTimeInZone_2: 1200,
		hrTimeInZone_3: 360,
		hrTimeInZone_4: 240,
		hrTimeInZone_5: 120
	}),
	activity(9002, 'cycling', NOW - 100 * HOUR, 65, { distance: 30_000, averageHR: 138 }),
	activity(9003, 'yoga', NOW - 120 * HOUR, 30),
	activity(9004, 'strength_training', liftStart - 0.6 * HOUR, 55, { averageHR: 112 }),
	// Nine days back, with no sets logged anywhere near it, and long enough to
	// look like a watch left running.
	activity(9005, 'strength_training', NOW - 9 * 24 * HOUR, 70, { averageHR: 96 })
];

// ---- The stand-in Garmin ----------------------------------------------------
const tokens = new Set();
let garminRequests = 0;
const garmin = createServer((req, res) => {
	garminRequests++;
	const url = new URL(req.url, 'http://garmin');
	const auth = req.headers.authorization ?? '';
	const send = (status, body, type = 'application/json') => {
		res.writeHead(status, { 'content-type': type });
		res.end(typeof body === 'string' ? body : JSON.stringify(body));
	};
	if (url.pathname.endsWith('/personal-api-key/token')) {
		if (req.method !== 'POST' || auth !== `ApiKey ${KEY}`) return send(401, 'no', 'text/plain');
		const token = ['h', Buffer.from(JSON.stringify({ exp: Math.floor(NOW / 1000) + 86_400 })).toString('base64url'), `s${tokens.size}`].join('.');
		tokens.add(token);
		return send(200, token, 'text/plain');
	}
	if (!tokens.has(auth.replace(/^Bearer /, ''))) return send(401, '', 'text/plain');
	const p = url.pathname;
	if (p.includes('/search/activities')) return send(200, Number(url.searchParams.get('start')) === 0 ? ACTIVITIES : []);
	if (p.includes('activityTypes')) return send(200, []);
	if (p.includes('heartRateZones')) return send(200, [{ sport: 'DEFAULT', maxHeartRateUsed: 190, restingHeartRateUsed: 50 }]);
	if (p.includes('dailysummaries')) return send(200, { data: [{ calendarDate: day(NOW - 7 * HOUR), heartRate: { restingValue: 51 } }] });
	if (p.includes('/hrv/daily/')) return send(200, { hrvSummaries: [] });
	return send(200, []);
});
await new Promise((r) => garmin.listen(0, '127.0.0.1', r));
const GARMIN = `http://127.0.0.1:${garmin.address().port}`;

// ---- The app ----------------------------------------------------------------
const dir = mkdtempSync(join(tmpdir(), 'trimodal-garmin-e2e-'));
const port = 5700 + Math.floor(Math.random() * 200);
const BASE = `http://127.0.0.1:${port}`;
const keyFile = join(dir, 'garmin.key');
const app = spawn('node', ['build'], {
	env: {
		...process.env,
		HOST: '127.0.0.1',
		PORT: String(port),
		ORIGIN: BASE,
		TRIMODAL_DB: join(dir, 'e2e.sqlite'),
		TRIMODAL_TZ: 'America/Denver',
		TRIMODAL_GARMIN_KEY_FILE: keyFile,
		GARMIN_PERSONAL_API_BASE_URL: GARMIN,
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
		if ((await fetch(`${BASE}/api/snapshot`)).ok) break;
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
	// A lifting session logged in 16 minutes, during the watch's 55-minute visit.
	const LIFT = `e2e-lift-${NOW}`;
	const made = await api('/api/strength-sessions', 'POST', {
		id: LIFT,
		startMs: Math.floor(liftStart / 1000) * 1000,
		durationMin: 16,
		rpe: 8,
		notes: null,
		sets: Array.from({ length: 6 }, () => ({ exerciseId: 'back-squat', reps: 5, weightKg: 100, rpe: null, type: 'working' }))
	});
	assert.equal(made.ok, true);

	// Refusals that need no browser.
	assert.equal((await api('/api/garmin/sync', 'POST', { depth: '90' })).status, 409, 'no sync without a key');
	assert.equal((await api('/api/garmin/key', 'PUT', { key: 'short' })).status, 422, 'a malformed key is refused');
	const wrong = await api('/api/garmin/key', 'PUT', { key: 'not-the-right-key-0123456789' });
	assert.equal(wrong.status, 422, 'a key Garmin refuses is not kept');
	assert.equal(existsSync(keyFile), false);

	browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
	page = await browser.newPage();
	page.on('pageerror', (e) => console.error('page error:', e.message));
	page.on('console', (m) => m.type() === 'error' && console.error('console error:', m.text()));
	page.on('response', (r) => r.status() >= 400 && console.error('http', r.status(), r.url()));
	await page.setViewport({ width: 430, height: 932, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
	const shot = async (name) => SHOTS && (await page.screenshot({ path: join(SHOTS, `garmin-${name}.png`) }));
	const text = () => page.evaluate(() => document.body.innerText);
	const waitText = (needle, timeout = 15_000) =>
		page.waitForFunction((n) => document.body.innerText.includes(n), { timeout }, needle);
	const click = async (label) => {
		const handle = await page.evaluateHandle(
			(l) => [...document.querySelectorAll('button, a')].find((b) => b.innerText.trim().startsWith(l)),
			label
		);
		assert.ok(handle.asElement(), `no control labelled "${label}"`);
		await handle.asElement().click();
	};

	// Today, before anything is connected: the one lifting session, no readings.
	await page.goto(BASE, { waitUntil: 'networkidle0' });
	await waitText('This week');
	assert.ok(!(await text()).includes('Resting HR'), 'no readings before Garmin is connected');
	assert.ok((await page.$$('svg path.muscle')).length > 10, 'the body map is drawn');

	// Settings, then Garmin.
	await page.click('a[aria-label="Settings"]');
	// The artwork's attribution is a licence condition.
	await waitText('muscle atlas by Ryan Graves');
	await click('Garmin');
	await waitText('Connect your Garmin account');
	await shot('1-connect');

	// Paste the key. Garmin is asked whether it works before it is kept.
	await page.type('#garmin-key', KEY);
	await click('Save key');
	await waitText('Connected, not synced yet');
	assert.equal(readFileSync(keyFile, 'utf8').trim(), KEY);
	assert.equal(statSync(keyFile).mode & 0o777, 0o600, 'the key file is private to the server');
	assert.ok(!(await text()).includes(KEY), 'the key is never shown back');
	assert.ok(!JSON.stringify(await api('/api/garmin')).includes(KEY), 'the key is never sent back');
	await shot('2-connected');

	// First sync: 90 days.
	await page.click('input[name="depth"][value="90"]');
	await click('Start first sync');
	await waitText('Syncing…');
	await waitText('activities read', 90_000);
	const after = await text();
	await shot('3-synced');
	assert.match(after, /5 activities read/);
	assert.match(after, /2 sessions added/);
	assert.match(after, /1 lifting session changed length/);
	assert.match(after, /1 lifting visit paired with logged sets, 1 with no sets logged/);
	assert.match(after, /1 left out/);

	const status = (await api('/api/garmin')).garmin;
	assert.equal(status.lastError, null);
	assert.equal(status.lastOutcome.imported, 2);
	// Paced: about one request a second, so this many requests took this long.
	assert.ok(status.lastOutcome.requests >= 10);

	// The container's health check answers without touching Garmin.
	const asked = garminRequests;
	assert.equal((await api('/api/health')).ok, true);
	assert.equal(garminRequests, asked);

	// A second sync straight away is refused, and adds nothing when it does run.
	const again = await api('/api/garmin/sync', 'POST', {});
	assert.equal(again.status, 429);

	// The lifting session now counts the watch's time, and says so.
	await page.goto(`${BASE}/strength/${LIFT}`, { waitUntil: 'networkidle0' });
	await waitText('Counted as 55 min');
	assert.match(await text(), /from the watch's 55-minute Strength activity\.\s+The logger saved 16 min\./);
	await shot('4-length-from-watch');
	await click('It was 16 min');
	await page.waitForFunction(() => !document.body.innerText.includes('Counted as'), { timeout: 15_000 });
	assert.match(await text(), /Watch: 55 min, average 112 bpm\./);
	const snapshot = await api('/api/snapshot');
	const lift = snapshot.recent.find((s) => s.id === LIFT);
	assert.equal(lift.durationMin, 16);
	assert.equal(lift.srpe, 128);
	await shot('5-length-is-mine');

	// The imported sessions are in the list, marked as estimates, and one rating makes a number mine.
	await page.goto(`${BASE}/training`, { waitUntil: 'networkidle0' });
	await waitText('Bike ·');
	const listed = await text();
	assert.match(listed, /Run · [^\n]*\n[^\n]*42 min · RPE \d+, estimated/);
	assert.match(listed, /Lift · [^\n]*\nBack Squat · 16 min · RPE 8/);
	assert.ok(!listed.includes('yoga'), 'what is not training is not a session');
	await click('Run ·');
	await waitText('Estimated from heart rate');
	assert.match(await text(), /From Garmin: running\./);
	await shot('6-run');
	await click('Rate it');
	await page.evaluate(() =>
		[...document.querySelectorAll('dialog[open] button')].find((b) => b.innerText.trim().startsWith('8')).click()
	);
	await waitText('Your own rating');
	assert.match(await text(), /RPE 8 ·/);
	assert.match(await text(), /Load 336\s+= 42 min × RPE 8/);
	await page.goto(`${BASE}/training`, { waitUntil: 'networkidle0' });
	await waitText('42 min · RPE 8');
	assert.ok(!(await text()).includes('RPE 8, estimated'));

	// Today now carries what the watch measured, and a muscle answers a tap.
	await page.goto(BASE, { waitUntil: 'networkidle0' });
	await waitText('Resting HR 51');
	// A point on screen that is really the front quads: inside the shape and not
	// under another muscle. A muscle is several pieces, so its middle may be a gap.
	const spot = await page.evaluate(() => {
		const quads = [...document.querySelectorAll('svg path.muscle[role="button"]')].find((p) =>
			p.getAttribute('aria-label')?.startsWith('Quads')
		);
		const box = quads.getBoundingClientRect();
		for (let fy = 0.1; fy < 1; fy += 0.1) {
			for (let fx = 0.05; fx < 1; fx += 0.05) {
				const x = box.left + box.width * fx;
				const y = box.top + box.height * fy;
				if (document.elementFromPoint(x, y) === quads) return { x, y };
			}
		}
		return null;
	});
	assert.ok(spot, 'the quads can be reached by a tap');
	await page.touchscreen.tap(spot.x, spot.y);
	await page.waitForFunction(() => (document.querySelector('.picked-line')?.innerText ?? '').startsWith('Quads: '), {
		timeout: 5000
	});
	assert.ok(!(await text()).includes('The watch recorded'), 'neither the paired visit nor one from before this week is raised on Today');
	await shot('6-today');

	// The tab bar leads to Training, and its views to the two pictures.
	await page.locator('nav[aria-label="Main"] a[href="/training"]').click();
	await waitText('Show older').catch(() => waitText('Run ·'));
	await page.locator('nav[aria-label="Training views"] a[href="/training/running"]').click();
	await waitText('Time by week');
	// The run is two days old, so it is in this week or the last: pick its column.
	await page.evaluate(() =>
		[...document.querySelectorAll('button[aria-label^="Week of"]')].find((b) => b.getAttribute('aria-label').includes('1 run')).click()
	);
	await waitText('1 run · 42 min');
	const running = await text();
	assert.match(running, /30 min easy \(71%\) · 6 min moderate \(14%\) · 6 min hard \(14%\)/);
	assert.ok(!running.includes('No zones recorded'), 'a run with zone times is not shown as unknown');
	assert.match(running, /The watch has given no VO2 max in the last year\./);
	assert.match(running, /LATEST RUNS\n[^\n]*\n[^\n]*42 min[^\n]*150 bpm/);
	await shot('7-running');

	await page.locator('nav[aria-label="Training views"] a[href="/training/lifting"]').click();
	await waitText('Sessions by week');
	const lifting = await text();
	assert.match(lifting, /Back Squat\n\d+ × [\d.]+ kg · [^\n]* · 1 session/);
	// The watch's Strength activity was paired with the logged session, so it is not "watch only".
	// The visit nobody logged is there too, kept apart from the logged one.
	assert.ok(lifting.includes('On the watch only'));
	assert.match(lifting, /1 lifting session is known from the watch alone/);
	await shot('8-lifting');
	await click('Back Squat');
	await waitText('HISTORY');
	assert.match(await text(), /best est\. 1RM/);
	await shot('9-lift');
	// A lift page two levels deep survives a full load (the shell is served for it).
	await page.reload({ waitUntil: 'networkidle0' });
	await waitText('HISTORY');

	// The lifting only the watch knows about is a session: a usual visit's length
	// rather than the 70 minutes the watch ran, at a flat effort marked as such.
	await page.goto(`${BASE}/training`, { waitUntil: 'networkidle0' });
	await waitText('Watch only, no sets');
	assert.match(await text(), /Lift · [^\n]*\nWatch only, no sets · 30 min · RPE 5, estimated/);
	// Two rows start "Lift": the logged session and this one.
	await page.evaluate(() => [...document.querySelectorAll('a')].find((a) => a.innerText.includes('Watch only, no sets')).click());
	await waitText('Counted as 30 min, your usual visit.');
	const watchOnly = await text();
	assert.match(watchOnly, /The watch ran 70 min/);
	assert.match(watchOnly, /Load 150\s+= 30 min × RPE 5/);
	assert.match(watchOnly, /Assumed: too few of your lifting sessions are rated to know your usual\./);
	const logLink = await page.$eval('a[href^="/log?start="]', (a) => a.getAttribute('href'));
	assert.match(logLink, /^\/log\?start=\d+&minutes=30$/);
	await shot('10-watch-only-lift');
	await click('It was 70 min');
	await waitText('= 70 min × RPE 5');
	assert.ok(!(await text()).includes('Counted as'), 'once the athlete has said how long, the app stops second-guessing');
	// Logging its sets starts the logger where the watch started, which is what pairs them.
	await page.goto(`${BASE}${logLink}`, { waitUntil: 'networkidle0' });
	await waitText('Add exercise');
	// Its header shows the day the watch recorded it and the length it counts as,
	// not now and a running clock.
	const then = new Date(NOW - 9 * 24 * HOUR).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
	const opened = await text();
	assert.ok(opened.includes(`${then}, `), `the logger opens on the past workout (${then})`);
	assert.match(opened, /·\s+30 min\s+·/);
	await page.evaluate(() => localStorage.removeItem('trimodal.draft.v1'));

	console.log(`Garmin e2e passed (${garminRequests} requests to the stand-in).`);
} catch (e) {
	failed = true;
	console.error(e);
	// What was on screen and what the server thought, for whoever reads the failure.
	console.error(await page?.evaluate(() => `${location.pathname}\n${document.body.innerText}`).catch(() => ''));
	console.error(JSON.stringify((await api('/api/garmin').catch(() => null))?.garmin, null, 1));
} finally {
	await browser?.close();
	await new Promise((done) => {
		app.once('exit', done);
		app.kill();
	});
	garmin.close();
	rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
