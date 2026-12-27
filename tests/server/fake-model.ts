// A stand-in for a home model server: Ollama's OpenAI-shaped API under /v1
// (models, chat completions, streamed or plain) and its native one under /api
// (generate, ps). It answers with one fixed meal, after "reasoning" for a
// while, the way a reasoning model does, and can be told to misbehave in each
// of the ways Vitto's client was written against.

export const BOWL = {
	id: 'chicken_rice_bowl',
	name: 'Chicken rice bowl',
	brand: null,
	source: 'photo',
	kcal: 640,
	protein: 48,
	carbs: 62,
	fat: 20,
	saturatedFat: 4,
	sugars: 5,
	fiber: 6,
	sodium: 900,
	servingUnit: 'bowl',
	servingGrams: 450,
	confidence: 'medium',
	confidenceReason: 'no size reference visible',
	servings: [],
	ingredients: [
		{ name: 'grilled chicken', amount: 6, unit: 'oz', servingGrams: 170, kcal: 280, protein: 42, carbs: 0, fat: 12, saturatedFat: 3, sugars: 0, fiber: 0, sodium: 400 },
		{ name: 'white rice', amount: 1.5, unit: 'cup', servingGrams: 240, kcal: 310, protein: 5, carbs: 60, fat: 1, saturatedFat: 0, sugars: 0, fiber: 1, sodium: 10 },
		{ name: 'teriyaki sauce', amount: 2, unit: 'tbsp', servingGrams: 40, kcal: 50, protein: 1, carbs: 2, fat: 7, saturatedFat: 1, sugars: 5, fiber: 5, sodium: 490 }
	]
};

export type FakeMode =
	| 'ok'
	/** The model says there is no food. */
	| 'notFood'
	/** It reasons, then stops with no answer and room to spare. */
	| 'thoughtOut'
	/** It reasons until the token ceiling and never answers. */
	| 'truncated'
	/** It refuses `stream: true` with a 400; a plain request works. */
	| 'noStream'
	/** The stream breaks before any of the answer has arrived. */
	| 'dropEarly'
	/** The stream breaks part-way through the answer. */
	| 'dropLate'
	/** It streams bare JSON lines, not `data:` frames. */
	| 'ndjson'
	/** It accepts the stream and sends nothing readable. */
	| 'silent'
	/** It accepts the request and never sends a byte. */
	| 'hang'
	| 'unauthorized'
	| 'serverError'
	| 'down';

export interface FakeModel {
	fetch: typeof globalThis.fetch;
	asked: Array<{ method: string; path: string; body: Record<string, unknown> | null; authorization: string | null; redirect: RequestRedirect | undefined }>;
	mode: FakeMode;
	/** What the model writes. */
	answer: unknown;
	/** The models it lists. */
	models: string[];
	/** Whether Ollama's native API is there at all. */
	ollama: boolean;
	/** Whether the model is in memory, as /api/ps reports. */
	loaded: boolean;
	/** The key it asks for, if any. */
	key: string | null;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const REASONING = ['The photo shows a bowl. ', 'There is chicken, about six ounces. ', 'Rice underneath, perhaps a cup and a half. ', 'A glossy sauce, teriyaki. '];

export function fakeModel(options: Partial<Pick<FakeModel, 'mode' | 'answer' | 'models' | 'ollama' | 'loaded' | 'key'>> = {}): FakeModel {
	const fake: FakeModel = {
		asked: [],
		mode: options.mode ?? 'ok',
		answer: options.answer ?? BOWL,
		models: options.models ?? ['qwen3.8:27b', 'llama3.2-vision'],
		ollama: options.ollama ?? true,
		loaded: options.loaded ?? false,
		key: options.key ?? null,
		fetch: async (input, init) => {
			const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
			const headers = new Headers(init?.headers);
			const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null;
			fake.asked.push({ method: init?.method ?? 'GET', path: url.pathname, body, authorization: headers.get('authorization'), redirect: init?.redirect });
			const signal = init?.signal ?? undefined;
			if (signal?.aborted) throw new DOMException('aborted', 'AbortError');

			if (fake.mode === 'down') throw new TypeError('fetch failed');
			if (fake.mode === 'unauthorized' || (fake.key !== null && headers.get('authorization') !== `Bearer ${fake.key}`)) {
				return json(401, { error: { message: 'invalid api key' } });
			}

			if (url.pathname === '/api/ps') {
				if (!fake.ollama) return new Response('404 page not found', { status: 404 });
				return json(200, { models: fake.loaded ? [{ name: body?.model ?? fake.models[0], model: fake.models[0] }] : [] });
			}
			if (url.pathname === '/api/generate') {
				if (!fake.ollama) return new Response('404 page not found', { status: 404 });
				fake.loaded = true;
				return json(200, { model: body?.model, done: true });
			}
			if (url.pathname === '/v1/models') return json(200, { object: 'list', data: fake.models.map((id) => ({ id, object: 'model' })) });
			if (url.pathname !== '/v1/chat/completions') return new Response('404 page not found', { status: 404 });

			if (fake.mode === 'serverError') return json(500, { error: { message: 'CUDA out of memory' } });
			const text = fake.mode === 'notFood' ? '{"error":"No recognizable food detected"}' : JSON.stringify(fake.answer);
			const reasoning = REASONING.join('');

			if (body?.stream !== true) {
				if (fake.mode === 'hang') return new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
				if (fake.mode === 'truncated') return json(200, { choices: [{ finish_reason: 'length', message: { role: 'assistant', content: '', reasoning } }] });
				if (fake.mode === 'thoughtOut') return json(200, { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '', reasoning } }] });
				return json(200, { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: text, reasoning } }] });
			}

			if (fake.mode === 'noStream') return json(400, { error: { message: 'stream is not supported' } });
			const frame = (delta: Record<string, unknown>, finish: string | null = null) => {
				const payload = JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] });
				return fake.mode === 'ndjson' ? `${payload}\n` : `data: ${payload}\n\n`;
			};
			const frames: string[] = [frame({ role: 'assistant', content: '' })];
			if (fake.mode !== 'silent') for (const thought of REASONING) frames.push(frame({ reasoning: thought, content: null }));
			const answers = fake.mode === 'thoughtOut' || fake.mode === 'truncated' || fake.mode === 'silent' ? [] : (text.match(/[\s\S]{1,11}/g) ?? []);
			if (fake.mode === 'dropEarly') frames.push('BREAK');
			answers.forEach((piece, i) => {
				frames.push(frame({ content: piece }));
				if (fake.mode === 'dropLate' && i === 3) frames.push('BREAK');
			});
			frames.push(frame({}, fake.mode === 'truncated' ? 'length' : 'stop'));
			if (fake.mode !== 'ndjson') frames.push(': keep-alive\n\n', 'data: [DONE]\n\n');

			const encoder = new TextEncoder();
			// Each frame is cut mid-line, as a network does, so lines have to be put
			// back together; and one piece is handed over per read, so a break
			// arrives after what came before it has been read, as on a real connection.
			const pieces = frames.flatMap((part) => {
				if (part === 'BREAK') return [part];
				const cut = Math.max(1, Math.floor(part.length / 2));
				return [part.slice(0, cut), part.slice(cut)];
			});
			let next = 0;
			const stream = new ReadableStream<Uint8Array>({
				start(controller) {
					if (fake.mode === 'hang') signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')));
				},
				pull(controller) {
					if (fake.mode === 'hang') return new Promise(() => {});
					const piece = pieces[next++];
					if (piece === undefined) controller.close();
					else if (piece === 'BREAK') controller.error(new TypeError('terminated'));
					else controller.enqueue(encoder.encode(piece));
					return undefined;
				}
			});
			return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
		}
	};
	return fake;
}
