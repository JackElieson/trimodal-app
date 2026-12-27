// Drives the strength logger in a real browser, at phone size, and checks what
// it stores.
//
//   npm run e2e                              builds, then starts its own server on a throwaway database
//   BASE=http://127.0.0.1:5199 npm run e2e   uses a server that is already running
//
// Not part of `npm test`: it needs Chrome installed. It writes sessions, so a
// server named with BASE must be on a database that can take them, never the
// real one. Screenshots are written to SHOTS when it is set.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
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

/**
 * Runs the built server on a fresh database. `down` and `up` stop and restart
 * it on the same port and database, which is what the phone losing and
 * regaining the server looks like.
 */
async function startServer() {
	if (!existsSync('build/index.js')) throw new Error('No build found. Run `npm run build` first (npm run e2e does).');
	const dir = mkdtempSync(join(tmpdir(), 'trimodal-e2e-'));
	const port = 5300 + Math.floor(Math.random() * 400);
	const base = `http://127.0.0.1:${port}`;
	let child;
	const up = async () => {
		child = spawn('node', ['build'], {
			env: {
				...process.env,
				HOST: '127.0.0.1',
				PORT: String(port),
				ORIGIN: base,
				TRIMODAL_DB: join(dir, 'e2e.sqlite'),
				TRIMODAL_TZ: 'America/Denver'
			},
			stdio: 'ignore'
		});
		for (let i = 0; i < 60; i++) {
			try {
				if ((await fetch(`${base}/api/snapshot`)).ok) return;
			} catch {
				// not up yet
			}
			await new Promise((r) => setTimeout(r, 250));
		}
		child.kill();
		throw new Error('The server did not start.');
	};
	const down = () =>
		new Promise((done) => {
			child.once('exit', done);
			child.kill();
		});
	await up();
	return {
		base,
		up,
		down,
		stop: async () => {
			await down();
			rmSync(dir, { recursive: true, force: true });
		}
	};
}

const server = process.env.BASE ? { base: process.env.BASE, stop: () => {} } : await startServer();
const BASE = server.base;

// Something to be "last time": a squat session three days ago.
const seeded = await fetch(`${BASE}/api/strength-sessions`, {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({
		id: `e2e-seed-${Date.now()}`,
		startMs: Date.now() - 3 * 86_400_000,
		durationMin: 30,
		rpe: 7,
		notes: null,
		sets: [
			{ exerciseId: 'back-squat', reps: 5, weightKg: 60, rpe: null, type: 'warmup' },
			{ exerciseId: 'back-squat', reps: 5, weightKg: 100, rpe: null, type: 'working' },
			{ exerciseId: 'back-squat', reps: 5, weightKg: 100, rpe: null, type: 'working' }
		]
	})
});
assert.equal(seeded.status, 201, 'the seed session was accepted');
const LIFT = `Cellar Press ${Date.now() % 100000}`;

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-first-run'] });
const page = await browser.newPage();
await page.setViewport({ width: 430, height: 932, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: process.env.SCHEME ?? 'dark' }]);
page.setDefaultTimeout(8000);

const problems = [];
page.on('console', (m) => {
	if (m.type() === 'error' || m.type() === 'warning') problems.push(`[${m.type()}] ${m.text()} ${m.location()?.url ?? ''}`);
});
page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));

let step = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (name) => {
	if (SHOTS) await page.screenshot({ path: `${SHOTS}/${String(++step).padStart(2, '0')}-${name}.png` });
};
const aria = (name) => page.locator(`::-p-aria(${name})`);
const text = (t, within = '') => page.locator(`${within} ::-p-text(${t})`);
/** Clicks a control after bringing it to the middle of the screen, clear of the tab bar fixed over the bottom. */
const clickClear = async (target) => {
	const handle = await (typeof target === 'string' ? page.locator(target) : target).waitHandle();
	await handle.evaluate((el) => el.scrollIntoView({ block: 'center' }));
	await handle.click();
};
const api = (path) => page.evaluate(async (p) => (await fetch(p)).json(), path);
const stored = (key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), key);
/** Types into a number cell the way a thumb does: focus, replace, leave. */
async function typeInto(label, value) {
	const field = await aria(label).waitHandle();
	await field.click();
	await sleep(50);
	await page.keyboard.down('Meta');
	await page.keyboard.press('a');
	await page.keyboard.up('Meta');
	await field.type(String(value));
	return field;
}
const log = (m) => console.log(`  ✓ ${m}`);

try {
	// ---- a clean start ---------------------------------------------------------
	await page.goto(`${BASE}/`, { waitUntil: 'networkidle0' });
	await page.evaluate(() => localStorage.clear());
	await page.reload({ waitUntil: 'networkidle0' });
	const before = (await api('/api/snapshot')).context;
	const unit = before.units === 'metric' ? 'kg' : 'lb';
	await shot('home');

	// ---- start a session and pick a lift ---------------------------------------
	await page.locator('nav[aria-label="Main"] button[aria-label="Add"]').click();
	await page.locator('a[aria-label="Log strength"]').click();
	await text('Add your first exercise').wait();
	assert.equal(await stored('trimodal.draft.v1'), null, 'an empty session is not stored');
	await text('Add exercise', 'button').click();
	await aria('Search exercises').wait();
	await sleep(250);
	await shot('picker');

	await aria('Search exercises').fill('squat');
	await sleep(150);
	const firstHit = await page.$eval('dialog[open] .list .row-btn .body-large', (el) => el.textContent);
	assert.equal(firstHit, 'Back Squat', 'the lift most people mean comes first');
	await shot('picker-search');
	await text('Back Squat', 'dialog[open] .list').click();
	await aria(`Set 1 weight, ${unit}`).wait();
	await sleep(250);

	const last = before.last['back-squat'];
	let draft = await stored('trimodal.draft.v1');
	assert.equal(draft.blocks.length, 1);
	assert.equal(draft.blocks[0].sets.length, last ? last.sets.length : 1, 'one row per set last time');
	log(`picked Back Squat, prefilled with ${draft.blocks[0].sets.length} set(s)`);
	await shot('block-prefilled');

	// ---- log some sets ----------------------------------------------------------
	await typeInto(`Set 1 weight, ${unit}`, '135');
	await sleep(200);
	assert.ok(await page.$('.strip'), 'typing a barbell weight shows what goes on the bar');
	await shot('plate-strip');
	await page.locator('.strip button').click();
	await text('On the bar').wait();
	await sleep(250);
	await shot('plate-sheet');
	const achieved = await page.$eval('dialog[open] .big', (el) => el.textContent.trim().replace(/\s+/g, ' '));
	assert.equal(achieved, `135 ${unit}`);
	await page.keyboard.press('Escape');
	await sleep(150);

	await typeInto('Set 1 reps', '8');
	await page.keyboard.press('Enter');
	await aria('Set 1 done').click();
	await text('Add set', 'button').click();
	await text('Add set', 'button').click();
	await typeInto(`Set 2 weight, ${unit}`, '155');
	await typeInto('Set 2 reps', '5');
	await page.keyboard.press('Enter');

	// A warm-up takes a letter, and the sets after it are renumbered.
	await aria('Set 1 options').click();
	await text('Warm-up', 'dialog[open]').click();
	await sleep(200);
	const labels = await page.$$eval('.number', (els) => els.map((e) => e.textContent.trim()));
	assert.equal(labels[0], 'W');
	assert.equal(labels[1], '1');

	// Effort for the lift goes onto every set that is not a warm-up.
	await aria('Rate how hard this lift was').click();
	await text('2 more reps', 'dialog[open]').click();
	await sleep(200);
	await aria('Effort, RPE 8').wait();

	draft = await stored('trimodal.draft.v1');
	const sets = draft.blocks[0].sets;
	assert.deepEqual([sets[0].weight, sets[0].reps, sets[0].type, sets[0].done, sets[0].rpe], [135, 8, 'warmup', true, null]);
	assert.deepEqual([sets[1].weight, sets[1].reps, sets[1].rpe], [155, 5, 8]);
	assert.equal(draft.rpeSource, 'taggedSets', 'the session RPE follows the tagged sets');
	assert.equal(draft.rpe, 8);
	log('typed sets, set a warm-up, rated the lift; all of it is stored as it happens');
	await shot('block-logged');

	// A field left with something unusable goes back to the number that will be saved.
	const reps = await typeInto('Set 2 reps', '0');
	await page.keyboard.press('Enter');
	await sleep(100);
	assert.equal(await reps.evaluate((el) => el.value), '5');

	// ---- a second lift, one the library does not have ---------------------------
	await text('Add exercise', 'button').click();
	await aria('Search exercises').fill(LIFT);
	await sleep(150);
	await text(`Add “${LIFT}”`, 'dialog[open]').click();
	await text('Where the fatigue lands').wait();
	await sleep(250);
	await shot('new-exercise');
	await text('Chest', 'dialog[open] .chips').click();
	await text('Machine', 'dialog[open] .chips').click();
	await text('Add exercise', 'dialog[open] button[type=submit]').click();
	await sleep(400);
	draft = await stored('trimodal.draft.v1');
	assert.equal(draft.blocks.length, 2, 'the new lift is added to the session');
	const customId = draft.blocks[1].exerciseId;
	log('added a lift of my own from the picker');

	// ---- the header -------------------------------------------------------------
	await aria('Edit session').click();
	await text('Overall effort').wait();
	await sleep(150);
	await shot('header-open');
	await aria('Hide session').click();

	// ---- leave and come back ----------------------------------------------------
	await aria('Minimise').click();
	await text('Recent lifting').wait();
	await aria('Discard session').wait();
	await sleep(200);
	await shot('home-with-session-bar');
	await page.reload({ waitUntil: 'networkidle0' });
	await aria('Discard session').wait();
	await page.locator('nav[aria-label="Main"] button[aria-label="Add"]').click();
	await page.locator('a[aria-label="Resume session"]').click();
	await aria('Effort, RPE 8').wait();
	const again = await stored('trimodal.draft.v1');
	assert.equal(again.sessionId, draft.sessionId, 'the same session comes back after a reload');
	assert.equal(again.blocks[0].sets[0].done, true, 'with its ticks');
	log('minimised, reloaded, resumed: nothing lost');

	// ---- save -------------------------------------------------------------------
	const expectedSets = again.blocks.reduce((n, b) => n + b.sets.length, 0);
	await text(`Save · ${expectedSets} sets`, 'button').click();
	// Typed in seconds, so the clock cannot have timed it: the logger asks.
	const asked = await text('How long did this take?')
		.setTimeout(1500)
		.wait()
		.then(() => true, () => false);
	if (asked) {
		await sleep(200);
		await shot('duration-question');
		await text('Save', 'dialog[open] .actions').click();
	}
	await text('Recent lifting').wait();
	await page.waitForNetworkIdle({ idleTime: 400 });
	await sleep(300);
	assert.equal(await stored('trimodal.draft.v1'), null, 'the draft is gone once saved');
	assert.deepEqual(await stored('trimodal.outbox.v1'), [], 'and nothing is left waiting');
	await shot('home-after-save');

	const after = (await api('/api/snapshot')).context;
	assert.equal(after.last['back-squat'].sessionId, again.sessionId, 'the session is on the server');
	const savedSets = after.last['back-squat'].sets;
	assert.equal(savedSets[0].type, 'warmup');
	assert.equal(savedSets[1].rpe, 8);
	const kgPerLb = 0.45359237;
	const expectKg = before.units === 'metric' ? 155 : 155 * kgPerLb;
	assert.ok(Math.abs(savedSets[1].weightKg - expectKg) < 1e-9, 'weights are stored in kilograms');
	assert.ok(after.exercises.some((e) => e.id === customId && e.name === LIFT && e.custom), 'so is the new lift');
	log(`saved: ${savedSets.length} squat sets on the server, weights in kg`);

	// ---- the saved session ------------------------------------------------------
	await clickClear(`a[href="/strength/${again.sessionId}"]`);
	await text('Save as routine').wait();
	await sleep(200);
	await shot('session-detail');

	await text('Save as routine', 'button').click();
	await aria('Routine name').fill('Leg day');
	await text('Save', 'dialog[open] .actions').click();
	await text('Saved “Leg day”').wait();
	assert.ok((await api('/api/snapshot')).context.routines.some((r) => r.name === 'Leg day'));

	// ---- edit it ----------------------------------------------------------------
	await aria('Edit session').click();
	await text('Save changes').wait();
	await sleep(200);
	await shot('edit');
	await typeInto('Set 2 reps', '6');
	await page.keyboard.press('Enter');
	await text('Save changes', 'button').click();
	await text('Save as routine').wait();
	const edited = (await api('/api/snapshot')).context.last['back-squat'];
	assert.equal(edited.sets[1].reps, 6, 'the edit reached the server');
	assert.equal(edited.sets.length, savedSets.length);
	log('saved it as a routine and edited a set');

	// ---- start from the routine -------------------------------------------------
	await aria('Back').click();
	await text('Leg day').wait();
	await sleep(200);
	await shot('home-with-routine');
	await clickClear(text('Leg day', 'a'));
	await aria(`Set 1 weight, ${unit}`).wait();
	await sleep(300);
	const fromRoutine = await stored('trimodal.draft.v1');
	assert.equal(fromRoutine.title, 'Leg day');
	assert.deepEqual(fromRoutine.blocks.map((b) => b.exerciseId), ['back-squat', customId]);
	assert.equal(fromRoutine.blocks[0].sets[1].last.reps, 6, 'last time is the session just edited');
	await shot('from-routine');

	// Throw it away from the bar.
	await aria('Minimise').click();
	await aria('Discard session').click();
	await text('Discard', 'dialog[open] .actions').click();
	await sleep(200);
	assert.equal(await stored('trimodal.draft.v1'), null);

	// ---- delete -----------------------------------------------------------------
	await clickClear(`a[href="/strength/${again.sessionId}"]`);
	await text('Delete session', 'button').click();
	await text('Delete', 'dialog[open] .actions').click();
	await text('Recent lifting').wait();
	await page.waitForNetworkIdle({ idleTime: 400 });
	const gone = (await api('/api/snapshot')).context;
	assert.notEqual(gone.last['back-squat']?.sessionId, again.sessionId, 'the deleted session is no longer last time');
	log('started from the routine, discarded it, deleted the session');

	// ---- the forgotten workout ----------------------------------------------------
	// A session is started, two sets are logged over twelve minutes, and Finish
	// is not pressed until 398 minutes after the start.
	await page.locator('nav[aria-label="Main"] button[aria-label="Add"]').click();
	await page.locator('a[aria-label="Log strength"]').click();
	await text('Add exercise', 'button').click();
	await aria('Search exercises').fill('front raise');
	await sleep(150);
	await text('Front Raise', 'dialog[open] .list').click();
	await aria(`Set 1 weight, ${unit}`).wait();
	await text('Add set', 'button').click();
	await sleep(300);
	await page.evaluate(() => {
		const draft = JSON.parse(localStorage.getItem('trimodal.draft.v1'));
		const MIN = 60_000;
		draft.startMs = Date.now() - 398 * MIN;
		draft.lastActivityMs = draft.startMs + 12 * MIN;
		draft.pausedMs = 0;
		localStorage.setItem('trimodal.draft.v1', JSON.stringify(draft));
	});
	await page.reload({ waitUntil: 'networkidle0' });
	await text('Save · 2 sets', 'button').wait();
	await sleep(300);
	const line = await page.$eval('.summary .line', (el) => el.textContent.replace(/\s+/g, ' ').trim());
	assert.match(line, /· 12 min ·/, 'the header reads the time that was trained, not the time since the start');
	await aria('Edit session').click();
	await text('nothing logged since').wait();
	await shot('forgotten-header');
	await aria('Hide session').click();

	await text('Save · 2 sets', 'button').click();
	await text('How long did this take?').wait();
	await sleep(200);
	const question = await page.$eval('dialog[open] .body', (el) => el.textContent.replace(/\s+/g, ' ').trim());
	assert.match(question, /open for 6h 38m/);
	assert.match(question, /logged for 12 minutes/);
	assert.equal(await page.$eval('dialog[open] .stepper .value .title-medium', (el) => el.textContent.trim()), '12');
	await shot('forgotten-question');
	await text('Save', 'dialog[open] .actions').click();
	await text('Recent lifting').wait();
	await page.waitForNetworkIdle({ idleTime: 400 });
	const forgotten = (await api('/api/snapshot')).recent[0];
	assert.equal(forgotten.durationMin, 12, 'saved as the 12 minutes it was, not 398');
	assert.equal(forgotten.srpe, 12 * forgotten.rpe);
	log('a workout left open for 398 minutes is saved as the 12 that were trained');

	// ---- with no connection ---------------------------------------------------------
	const controlled = await page.evaluate(async () => {
		if (!('serviceWorker' in navigator)) return false;
		await navigator.serviceWorker.ready;
		for (let i = 0; i < 40 && !navigator.serviceWorker.controller; i++) await new Promise((r) => setTimeout(r, 100));
		return navigator.serviceWorker.controller !== null;
	});
	if (!controlled || !server.down) {
		console.log('  – skipping the offline checks: they need a service worker and a server this script can stop');
	} else {
		await server.down();
		await page.reload({ waitUntil: 'domcontentloaded' });
		await text('Recent lifting').wait();
		await text("Can't reach the server").wait();
		await shot('offline-home');
		assert.ok(await page.$(`a[href="/strength/${forgotten.id}"]`), 'the last sessions this phone saw are still listed');

		await page.locator('nav[aria-label="Main"] button[aria-label="Add"]').click();
		await page.locator('a[aria-label="Log strength"]').click();
		await text('Add exercise', 'button').click();
		await aria('Search exercises').fill('bench');
		await sleep(150);
		await text('Bench Press', 'dialog[open] .list').click();
		await aria(`Set 1 weight, ${unit}`).wait();
		await typeInto(`Set 1 weight, ${unit}`, '60');
		await page.keyboard.press('Enter');
		await sleep(200);
		const offlineDraft = await stored('trimodal.draft.v1');
		// Opened from a cold start, with no server to ask.
		await page.reload({ waitUntil: 'domcontentloaded' });
		await text('Save · 1 set', 'button').wait();
		await text('Save · 1 set', 'button').click();
		await text('Recent lifting').wait();
		await text('On this phone only').wait();
		await sleep(200);
		await shot('offline-saved');
		const waiting = await stored('trimodal.outbox.v1');
		assert.equal(waiting.length, 1, 'the finished workout is waiting on the phone');
		assert.equal(waiting[0].op.session.id, offlineDraft.sessionId);
		assert.equal(await stored('trimodal.draft.v1'), null);

		// The next workout already knows about the one that has not been sent.
		await page.locator('nav[aria-label="Main"] button[aria-label="Add"]').click();
		await page.locator('a[aria-label="Log strength"]').click();
		await text('Add exercise', 'button').click();
		await aria('Search exercises').fill('bench');
		await sleep(150);
		await text('Bench Press', 'dialog[open] .list').click();
		await text('from today').wait();
		assert.equal((await stored('trimodal.draft.v1')).blocks[0].sets[0].last.weight, 60);
		await aria('Minimise').click();
		await aria('Discard session').click();
		await text('Discard', 'dialog[open] .actions').click();

		// A page that needs the server says so, and offers the logger.
		await clickClear(`a[href="/strength/${forgotten.id}"]`);
		await text("Can't reach the server").wait();
		await shot('offline-detail');
		await aria('Back to home').click().catch(() => page.goBack());
		await text('Recent lifting').wait();

		await server.up();
		await page.evaluate(() => window.dispatchEvent(new Event('online')));
		await page.waitForFunction(() => localStorage.getItem('trimodal.outbox.v1') === '[]', { timeout: 15000 });
		await page.waitForNetworkIdle({ idleTime: 400 });
		const delivered = (await api('/api/snapshot')).recent;
		assert.ok(delivered.some((s) => s.id === offlineDraft.sessionId), 'it reached the server once the connection came back');
		await page.locator(`a[href="/strength/${offlineDraft.sessionId}"]`).wait();
		log('offline: the app opened, a workout was logged and queued, and it was sent on reconnect');
	}

	// The browser logs every request the stopped server refused; those are the test, not a fault.
	const real = problems.filter((p) => !/ERR_CONNECTION_REFUSED|status of 503/.test(p));
	assert.deepEqual(real, [], 'the browser console stayed clean');
	console.log('logger e2e passed');
} catch (e) {
	await shot('FAILED');
	console.error(problems.join('\n'));
	throw e;
} finally {
	await browser.close();
	await server.stop();
}
// Chrome can leave a helper holding a pipe open, which would keep this process alive.
// A failure never gets here: it is rethrown above and ends the run with an error.
process.exit(0);
