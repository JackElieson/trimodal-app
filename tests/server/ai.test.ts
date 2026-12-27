// Reading a meal with a model server, against a stand-in for one, and keeping
// its address and key.

import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AnalysisError } from '../../src/lib/core/food/analysis.ts';
import { ANALYZE_FOOD_SYSTEM_PROMPT } from '../../src/lib/core/food/analysis-prompt.ts';
import { ModelServer, type AnalysisProgress } from '../../src/lib/server/ai/provider.ts';
import { aiStatus, deleteAiSettings, looksLikeModel, normalizeBaseUrl, readAiSettings, writeAiSettings, type AiSettings } from '../../src/lib/server/ai/settings.ts';
import { MIN_WARM_INTERVAL_MS, releaseIfWanted, resetWarmth, warmIfDue } from '../../src/lib/server/ai/warmth.ts';
import { fakeModel, type FakeModel } from './fake-model.ts';

const BASE = 'http://gpu.test:11434/v1';
const MODEL = 'qwen3.8:27b';
const PHOTO = { jpegBase64: '/9j/4AAQSkZJRg==' };

const server = (fake: FakeModel, extra: { apiKey?: string; timeoutMs?: number } = {}) =>
	new ModelServer({ baseUrl: BASE, model: MODEL, fetch: fake.fetch, progressIntervalMs: 0, ...extra });

const failed = async (run: () => Promise<unknown>) => {
	try {
		await run();
	} catch (e) {
		if (e instanceof AnalysisError) return e;
		throw e;
	}
	throw new Error('Nothing failed.');
};
const chats = (fake: FakeModel) => fake.asked.filter((a) => a.path === '/v1/chat/completions');

describe('reading a meal', () => {
	it('returns the meal, and says how it is going while the model thinks and writes', async () => {
		const fake = fakeModel();
		const seen: AnalysisProgress[] = [];
		const meal = await server(fake).analyze(PHOTO, (progress) => seen.push(progress));

		expect(meal.name).toBe('Chicken rice bowl');
		expect(meal.figures).toMatchObject({ kcal: 640, protein: 48, carbs: 62, fat: 20 });
		expect(meal.ingredients.map((row) => [row.name, row.serving, row.unit])).toEqual([
			['grilled chicken', 6, 'oz'],
			['white rice', 1.5, 'cup'],
			['teriyaki sauce', 2, 'tbsp']
		]);
		expect(meal.confidence).toBe('medium');

		const kinds = seen.map((p) => p.type);
		expect(kinds[0]).toBe('thinking');
		expect(kinds.indexOf('writing')).toBeGreaterThan(kinds.lastIndexOf('thinking'));
		const thinking = seen.filter((p) => p.type === 'thinking');
		// All four thoughts the stand-in has: 24 + 36 + 43 + 26 characters.
		expect(thinking.at(-1)).toEqual({ type: 'thinking', characters: 129 });
		const drafts = seen.filter((p) => p.type === 'draft');
		expect(drafts[0].food.name).not.toBeNull();
		expect(drafts.at(-1)!.food).toMatchObject({ name: 'Chicken rice bowl', kcal: 640, ingredientNames: ['grilled chicken', 'white rice', 'teriyaki sauce'] });
		// One request: the stream was the answer.
		expect(chats(fake)).toHaveLength(1);
	});

	it("sends Vitto's request: its prompt, no sampling, room to think, the photo as a data URL", async () => {
		const fake = fakeModel();
		await server(fake).analyze(PHOTO);
		const { body, authorization, redirect } = chats(fake)[0];
		expect(body).toMatchObject({ model: MODEL, temperature: 0, max_tokens: 8192, response_format: { type: 'json_object' }, stream: true });
		const messages = body!.messages as Array<{ role: string; content: unknown }>;
		expect(messages[0]).toEqual({ role: 'system', content: ANALYZE_FOOD_SYSTEM_PROMPT });
		expect(messages[1].content).toEqual([
			{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' } },
			{ type: 'text', text: 'Analyze this food image. Return only the JSON.' }
		]);
		// A local server has no key, and some reject a header they did not ask for.
		expect(authorization).toBeNull();
		expect(redirect).toBe('error');
	});

	it('sends a description as words alone, and the key when there is one', async () => {
		const fake = fakeModel({ key: 'sk-local-123' });
		await server(fake, { apiKey: ' sk-local-123 ' }).analyze({ description: '2 eggs and toast' });
		const { body, authorization } = chats(fake)[0];
		expect((body!.messages as Array<{ content: unknown }>)[1].content).toEqual([
			{ type: 'text', text: 'Estimate nutrition for this meal description: 2 eggs and toast. Return only the JSON.' }
		]);
		expect(authorization).toBe('Bearer sk-local-123');
	});

	it('reads a stream of bare JSON lines too', async () => {
		const fake = fakeModel({ mode: 'ndjson' });
		expect((await server(fake).analyze(PHOTO)).figures.kcal).toBe(640);
		expect(chats(fake)).toHaveLength(1);
	});

	it('asks the plain way when the server will not stream, or the stream fails before any answer', async () => {
		for (const mode of ['noStream', 'dropEarly', 'silent'] as const) {
			const fake = fakeModel({ mode });
			const meal = await server(fake).analyze(PHOTO);
			expect(meal.name, mode).toBe('Chicken rice bowl');
			expect(chats(fake).map((a) => a.body!.stream ?? false), mode).toEqual([true, false]);
		}
	});

	it('does not ask again once the answer had begun: a stream that breaks then is a failure', async () => {
		const fake = fakeModel({ mode: 'dropLate' });
		expect((await failed(() => server(fake).analyze(PHOTO))).failure).toBe('network');
		expect(chats(fake)).toHaveLength(1);
	});

	it('names a model that thought and never answered, without asking again', async () => {
		const stopped = fakeModel({ mode: 'thoughtOut' });
		expect((await failed(() => server(stopped).analyze(PHOTO))).failure).toBe('noAnswer');
		expect(chats(stopped)).toHaveLength(1);

		const cutOff = fakeModel({ mode: 'truncated' });
		expect((await failed(() => server(cutOff).analyze(PHOTO))).failure).toBe('truncated');
		expect(chats(cutOff)).toHaveLength(1);
	});

	it("takes the model's word that there is no food", async () => {
		const fake = fakeModel({ mode: 'notFood' });
		const refusal = await failed(() => server(fake).analyze(PHOTO));
		expect(refusal.failure).toBe('notFood');
		expect(refusal.detail).toBe('No recognizable food detected');
	});

	it('never logs a reply of nothing but zeros as a meal', async () => {
		const fake = fakeModel({ answer: { name: 'Water', kcal: 0, protein: 0, ingredients: [] } });
		expect((await failed(() => server(fake).analyze(PHOTO))).failure).toBe('notFood');
	});

	it('says which way a request was refused', async () => {
		const noKey = fakeModel({ mode: 'unauthorized' });
		const refused = await failed(() => server(noKey).analyze(PHOTO));
		expect(refused.failure).toBe('unauthorized');
		expect(refused.status).toBe(401);

		const broken = fakeModel({ mode: 'serverError' });
		const trouble = await failed(() => server(broken).analyze(PHOTO));
		expect(trouble.failure).toBe('server');
		expect(trouble.detail).toBe('CUDA out of memory');

		const down = fakeModel({ mode: 'down' });
		expect((await failed(() => server(down).analyze(PHOTO))).failure).toBe('network');
	});

	it('gives up on a server that goes quiet', async () => {
		const fake = fakeModel({ mode: 'hang' });
		expect((await failed(() => server(fake, { timeoutMs: 30 }).analyze(PHOTO))).failure).toBe('network');
	});

	it('stops, and asks nothing more, when whoever asked has gone', async () => {
		const fake = fakeModel({ mode: 'hang' });
		const gone = new AbortController();
		const pending = failed(() => server(fake).analyze(PHOTO, () => {}, gone.signal));
		setTimeout(() => gone.abort(), 10);
		expect((await pending).failure).toBe('network');
		expect(chats(fake)).toHaveLength(1);
	});

	it('stops reporting thought once the answer has begun', async () => {
		// Some models go on reasoning between pieces of the answer. That is nothing to look at.
		const frame = (delta: Record<string, unknown>) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`;
		const body = [frame({ reasoning: 'hmm' }), frame({ content: '{"name":"Egg",' }), frame({ reasoning: 'and more' }), frame({ content: '"kcal":70}' }), 'data: [DONE]\n\n'].join('');
		const seen: AnalysisProgress[] = [];
		const meal = await new ModelServer({ baseUrl: BASE, model: MODEL, progressIntervalMs: 0, fetch: async () => new Response(body) }).analyze(PHOTO, (p) => seen.push(p));
		expect(meal.figures.kcal).toBe(70);
		expect(seen.map((p) => p.type)).toEqual(['thinking', 'writing', 'draft', 'writing', 'draft']);
		expect(seen[0]).toEqual({ type: 'thinking', characters: 3 });
	});

	it('finds the same failures on the plain path as on the streamed one', async () => {
		// A server that cannot stream, whose model then thinks itself out or runs out of room.
		const plain = (reply: unknown) =>
			new ModelServer({
				baseUrl: BASE,
				model: MODEL,
				fetch: async (_input, init) => {
					const body = JSON.parse(String(init?.body)) as { stream?: boolean };
					return body.stream
						? new Response('no', { status: 400 })
						: new Response(JSON.stringify(reply), { status: 200 });
				}
			});
		const thought = { choices: [{ finish_reason: 'stop', message: { content: '', reasoning: 'bun, patty, cheese…' } }] };
		expect((await failed(() => plain(thought).analyze(PHOTO))).failure).toBe('noAnswer');
		const cut = { choices: [{ finish_reason: 'length', message: { content: null, reasoning_content: 'still thinking' } }] };
		expect((await failed(() => plain(cut).analyze(PHOTO))).failure).toBe('truncated');
		expect((await failed(() => plain({ choices: [] }).analyze(PHOTO))).failure).toBe('badResponse');
		expect((await failed(() => plain(['not', 'an', 'object']).analyze(PHOTO))).failure).toBe('badResponse');
		// Content as a list of parts is read.
		const parts = { choices: [{ message: { content: [{ type: 'text', text: '{"name":"Egg",' }, { type: 'text', text: '"kcal":70}' }] } }] };
		expect((await plain(parts).analyze(PHOTO)).figures.kcal).toBe(70);
	});
});

describe('the models a server offers', () => {
	it('are listed by id', async () => {
		const fake = fakeModel();
		expect(await server(fake).listModels()).toEqual(['qwen3.8:27b', 'llama3.2-vision']);
		expect(fake.asked[0]).toMatchObject({ method: 'GET', path: '/v1/models', redirect: 'error' });
		expect(await server(fakeModel({ models: [] })).listModels()).toEqual([]);
	});

	it('fail the way a scan would', async () => {
		expect((await failed(() => server(fakeModel({ mode: 'unauthorized' })).listModels())).failure).toBe('unauthorized');
		expect((await failed(() => server(fakeModel({ mode: 'down' })).listModels())).failure).toBe('network');
	});
});

describe('loading the model ahead, and handing it back', () => {
	it('asks Ollama to load it and hold it ten minutes', async () => {
		const fake = fakeModel();
		await server(fake).warmUp();
		expect(fake.asked).toHaveLength(1);
		expect(fake.asked[0]).toMatchObject({ method: 'POST', path: '/api/generate', body: { model: MODEL, keep_alive: '10m' } });
		expect(fake.loaded).toBe(true);
	});

	it('loads it the slow way on a server that is not Ollama', async () => {
		const fake = fakeModel({ ollama: false });
		await server(fake).warmUp();
		expect(fake.asked.map((a) => a.path)).toEqual(['/api/generate', '/v1/chat/completions']);
		expect(fake.asked[1].body).toMatchObject({ model: MODEL, max_tokens: 1 });
	});

	it('shortens the hold of a model that is loaded', async () => {
		const fake = fakeModel({ loaded: true });
		await server(fake).release();
		expect(fake.asked.map((a) => [a.path, a.body?.keep_alive])).toEqual([
			['/api/ps', undefined],
			['/api/generate', '2m']
		]);
	});

	it('never loads a model in order to let it go', async () => {
		const fake = fakeModel({ loaded: false });
		await server(fake).release();
		expect(fake.asked.map((a) => a.path)).toEqual(['/api/ps']);
		expect(fake.loaded).toBe(false);

		const other = fakeModel({ ollama: false });
		await server(other).release();
		expect(other.asked.map((a) => a.path)).toEqual(['/api/ps']);
	});

	it('never fails loudly', async () => {
		const down = fakeModel({ mode: 'down' });
		await expect(server(down).warmUp()).resolves.toBeUndefined();
		await expect(server(down).release()).resolves.toBeUndefined();
	});

	const settings = (keepLoaded: boolean): AiSettings => ({ baseUrl: BASE, model: MODEL, apiKey: '', keepLoaded, from: 'file' });
	const counting = () => {
		const calls = { warm: 0, release: 0 };
		return { calls, make: () => ({ warmUp: async () => void calls.warm++, release: async () => void calls.release++ }) };
	};

	it('warms only when asked to keep the model loaded, and not twice inside five minutes', () => {
		resetWarmth();
		const { calls, make } = counting();
		expect(warmIfDue(0, settings(false), make)).toBe(false);
		expect(warmIfDue(0, null, make)).toBe(false);
		expect(warmIfDue(1_000, settings(true), make)).toBe(true);
		expect(warmIfDue(1_000 + MIN_WARM_INTERVAL_MS - 1, settings(true), make)).toBe(false);
		expect(warmIfDue(1_000 + MIN_WARM_INTERVAL_MS, settings(true), make)).toBe(true);
		expect(calls.warm).toBe(2);
		// New settings have nothing warm about them.
		resetWarmth();
		expect(warmIfDue(1_000 + MIN_WARM_INTERVAL_MS + 1, settings(true), make)).toBe(true);
	});

	it('hands the model back after a scan only when it is not to be kept loaded', () => {
		const { calls, make } = counting();
		expect(releaseIfWanted(settings(true), make)).toBe(false);
		expect(releaseIfWanted(null, make)).toBe(false);
		expect(releaseIfWanted(settings(false), make)).toBe(true);
		expect(calls).toEqual({ warm: 0, release: 1 });
	});
});

describe("the saved model server's address, model and key", () => {
	let dir: string;
	let env: Record<string, string | undefined>;
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'trimodal-ai-'));
		env = { TRIMODAL_AI_FILE: join(dir, 'ai.json') };
	});
	afterEach(() => rmSync(dir, { recursive: true, force: true }));

	it('reads an address as typed, adding /v1 only when there is no path', () => {
		expect(normalizeBaseUrl('http://100.101.102.103:11434')).toBe('http://100.101.102.103:11434/v1');
		expect(normalizeBaseUrl('100.101.102.103:11434/')).toBe('http://100.101.102.103:11434/v1');
		expect(normalizeBaseUrl('http://gpu:11434/v1/')).toBe('http://gpu:11434/v1');
		expect(normalizeBaseUrl('https://openrouter.ai/api/v1')).toBe('https://openrouter.ai/api/v1');
		expect(normalizeBaseUrl('http://gpu:1234/custom')).toBe('http://gpu:1234/custom');
		expect(normalizeBaseUrl('')).toBeNull();
		expect(normalizeBaseUrl('ftp://gpu/models')).toBeNull();
		expect(normalizeBaseUrl('http://user:secret@gpu:11434')).toBeNull();
		expect(normalizeBaseUrl('http://gpu:11434/v1?key=abc')).toBeNull();
		expect(normalizeBaseUrl('not a url')).toBeNull();
	});

	it('knows a model name from a sentence', () => {
		expect(looksLikeModel('qwen3.8:27b')).toBe(true);
		expect(looksLikeModel('meta-llama/llama-3.2-11b-vision-instruct')).toBe(true);
		expect(looksLikeModel('')).toBe(false);
		expect(looksLikeModel('my model')).toBe(false);
	});

	it('starts with nothing set', () => {
		expect(readAiSettings(env)).toBeNull();
		expect(aiStatus(env)).toEqual({ configured: false, baseUrl: null, model: null, keySaved: false, keepLoaded: false, from: null });
	});

	it('keeps the settings in a file only the server can read, and never tells the phone the key', () => {
		writeAiSettings({ baseUrl: BASE, model: MODEL, apiKey: 'sk-secret-0123456789', keepLoaded: true }, env);
		expect(readAiSettings(env)).toEqual({ baseUrl: BASE, model: MODEL, apiKey: 'sk-secret-0123456789', keepLoaded: true, from: 'file' });
		expect(statSync(env.TRIMODAL_AI_FILE!).mode & 0o777).toBe(0o600);
		const status = aiStatus(env);
		expect(status).toEqual({ configured: true, baseUrl: BASE, model: MODEL, keySaved: true, keepLoaded: true, from: 'file' });
		expect(JSON.stringify(status)).not.toContain('sk-secret');
		deleteAiSettings(env);
		expect(readAiSettings(env)).toBeNull();
	});

	it("lets the deployment's settings win, when they are whole", () => {
		writeAiSettings({ baseUrl: BASE, model: MODEL, apiKey: '', keepLoaded: false }, env);
		const deployed = { ...env, TRIMODAL_AI_URL: 'http://ollama:11434', TRIMODAL_AI_MODEL: 'llama3.2-vision', TRIMODAL_AI_KEY: ' k ', TRIMODAL_AI_KEEP_LOADED: 'true' };
		expect(readAiSettings(deployed)).toEqual({ baseUrl: 'http://ollama:11434/v1', model: 'llama3.2-vision', apiKey: 'k', keepLoaded: true, from: 'env' });
		// An address with no model is not a setting: the file is used.
		expect(readAiSettings({ ...env, TRIMODAL_AI_URL: 'http://ollama:11434' })?.from).toBe('file');
	});

	it('reads a damaged file as nothing set', () => {
		writeFileSync(env.TRIMODAL_AI_FILE!, '{ not json');
		expect(readAiSettings(env)).toBeNull();
		writeFileSync(env.TRIMODAL_AI_FILE!, JSON.stringify({ baseUrl: BASE }));
		expect(readAiSettings(env)).toBeNull();
		writeFileSync(env.TRIMODAL_AI_FILE!, JSON.stringify({ baseUrl: 'ftp://x', model: MODEL }));
		expect(readAiSettings(env)).toBeNull();
		writeFileSync(env.TRIMODAL_AI_FILE!, JSON.stringify({ baseUrl: BASE, model: MODEL }));
		expect(readAiSettings(env)).toEqual({ baseUrl: BASE, model: MODEL, apiKey: '', keepLoaded: false, from: 'file' });
	});
});
