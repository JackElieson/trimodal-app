// Asking a model that speaks OpenAI's `/chat/completions` to read a meal:
// Ollama, LM Studio, OpenAI itself, OpenRouter, Groq. Ported from Vitto
// (`lib/ai/food_analyzer.dart`, `providers/openai_compatible_analyzer.dart`).
//
// The reply is streamed, because a reasoning model on home hardware spends
// most of a scan thinking before it writes a character, and a wait with
// nothing to show reads as a hang. Streaming is only ever about how the wait
// feels: the meal is parsed from the whole answer, exactly as it would be from
// a plain request, and anything that goes wrong before the model has written
// any answer falls back to the plain request.

import {
	AnalysisError,
	failureForStatus,
	isShowable,
	mealFromText,
	partialFood,
	samePartial,
	type AnalyzedMeal,
	type PartialFood
} from '../../core/food/analysis.ts';
import { ANALYZE_FOOD_SYSTEM_PROMPT, ANALYZE_PHOTO_USER_TEXT, describeMealUserText } from '../../core/food/analysis-prompt.ts';
import { decodePartialJson } from '../../core/food/partial-json.ts';

/** What is to be read: a JPEG, as base64, or a meal in words. */
export type AnalysisInput = { jpegBase64: string } | { description: string };

/** What a scan looks like while it is still happening. Display only: none of these is the meal. */
export type AnalysisProgress =
	/** The model is reasoning and has not started the answer; this is how much reasoning has arrived. */
	| { type: 'thinking'; characters: number }
	/** The answer has started and is this long so far. */
	| { type: 'writing'; characters: number }
	/** As much of the answer as can be read yet. Any of it may still change. */
	| { type: 'draft'; food: PartialFood };

type Json = Record<string, unknown>;
type Fetch = typeof globalThis.fetch;
const isRecord = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Eight times what a hosted model needs, because a reasoning model spends this
 * budget thinking before it writes the answer. Measured in Vitto against
 * Ollama: the answer is 300 to 460 tokens, the reasoning ahead of it ran to
 * 4,000 for a burrito bowl, and at 1,024 the model hit the ceiling mid-thought
 * and returned nothing, which reads exactly like a broken server.
 */
export const MAX_TOKENS = 8192;
/** A home server gets four minutes: the first request after the model was let go pays to load it. */
export const TIMEOUT_MS = 4 * 60_000;
/** How often progress may be reported. A one-line meal is some 600 frames; four updates a second still reads as live. */
export const PROGRESS_INTERVAL_MS = 250;
/** How long Ollama is asked to hold the model after a warm-up: its own five minutes is shorter than deciding to log a meal and photographing it. */
export const KEEP_ALIVE = '10m';
/** The hold asked for when the model is not to be kept loaded. Not zero: a retry arrives within a minute or two. */
export const RELEASE_KEEP_ALIVE = '2m';

/** A delta field as text. Servers send null for what a frame does not carry, and a few send a list of parts. */
function asText(raw: unknown): string {
	if (typeof raw === 'string') return raw;
	if (Array.isArray(raw)) return raw.map((part) => (isRecord(part) && typeof part.text === 'string' ? part.text : '')).join('');
	return '';
}

/** A provider's error body as one line: every shape they use nests it under `error` somewhere. */
function messageFromBody(raw: string, status: number): string {
	try {
		const decoded: unknown = JSON.parse(raw);
		if (isRecord(decoded)) {
			if (isRecord(decoded.error) && decoded.error.message !== null && decoded.error.message !== undefined) return String(decoded.error.message);
			if (typeof decoded.error === 'string' && decoded.error !== '') return decoded.error;
			if (decoded.message !== null && decoded.message !== undefined) return String(decoded.message);
		}
	} catch {
		// Not JSON: an HTML error page from a proxy lands here.
	}
	const body = raw.trim();
	if (body === '' || body.startsWith('<')) return `HTTP ${status}`;
	return body.length > 300 ? `${body.slice(0, 300)}…` : body;
}

/** The first choice's message text, or null when the reply carries none. */
export function extractText(json: Json): string | null {
	const first = Array.isArray(json.choices) ? json.choices[0] : undefined;
	if (!isRecord(first) || !isRecord(first.message)) return null;
	const text = asText(first.message.content);
	return text.trim() === '' ? null : text;
}

export class ModelServer {
	readonly #baseUrl: string;
	readonly #model: string;
	readonly #apiKey: string;
	readonly #fetch: Fetch;
	readonly #timeoutMs: number;
	readonly #progressIntervalMs: number;

	constructor(options: { baseUrl: string; model: string; apiKey?: string; fetch?: Fetch; timeoutMs?: number; progressIntervalMs?: number }) {
		this.#baseUrl = options.baseUrl;
		this.#model = options.model;
		this.#apiKey = options.apiKey?.trim() ?? '';
		this.#fetch = options.fetch ?? globalThis.fetch;
		this.#timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
		this.#progressIntervalMs = options.progressIntervalMs ?? PROGRESS_INTERVAL_MS;
	}

	/** Some servers reject an `Authorization` header they did not ask for, so it is sent only when there is a key. */
	#headers(extra: Record<string, string> = {}): Record<string, string> {
		return { ...(this.#apiKey === '' ? {} : { authorization: `Bearer ${this.#apiKey}` }), ...extra };
	}

	/** One request, with every way it can fail to arrive turned into a `network` failure. */
	async #send(url: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
		const limits = [AbortSignal.timeout(this.#timeoutMs), ...(signal ? [signal] : [])];
		try {
			// The key must not follow a redirect to somewhere it was not typed for.
			return await this.#fetch(url, { ...init, redirect: 'error', signal: AbortSignal.any(limits) });
		} catch {
			throw new AnalysisError('network');
		}
	}

	async #json(response: Response): Promise<Json> {
		let raw: string;
		try {
			raw = await response.text();
		} catch {
			throw new AnalysisError('network');
		}
		if (!response.ok) throw new AnalysisError(failureForStatus(response.status), messageFromBody(raw, response.status), response.status);
		try {
			const decoded: unknown = JSON.parse(raw);
			if (isRecord(decoded)) return decoded;
		} catch {
			// falls through
		}
		throw new AnalysisError('badResponse');
	}

	#body(input: AnalysisInput): Json {
		const content =
			'jpegBase64' in input
				? [
						{ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${input.jpegBase64}` } },
						{ type: 'text', text: ANALYZE_PHOTO_USER_TEXT }
					]
				: [{ type: 'text', text: describeMealUserText(input.description) }];
		// The same for a streamed scan and a plain one, so both see the same model.
		return {
			model: this.#model,
			messages: [
				{ role: 'system', content: ANALYZE_FOOD_SYSTEM_PROMPT },
				{ role: 'user', content }
			],
			temperature: 0,
			max_tokens: MAX_TOKENS,
			response_format: { type: 'json_object' }
		};
	}

	/** The plain request: one answer, when it is all there. */
	async #plain(input: AnalysisInput, signal?: AbortSignal): Promise<AnalyzedMeal> {
		const response = await this.#send(
			`${this.#baseUrl}/chat/completions`,
			{ method: 'POST', headers: this.#headers({ 'content-type': 'application/json' }), body: JSON.stringify(this.#body(input)) },
			signal
		);
		const json = await this.#json(response);
		const text = extractText(json);
		if (text === null) {
			// No answer. Which failure it is depends on why.
			const first = Array.isArray(json.choices) ? json.choices[0] : undefined;
			if (isRecord(first)) {
				if (first.finish_reason === 'length') throw new AnalysisError('truncated');
				const message = isRecord(first.message) ? first.message : {};
				if (asText(message.reasoning).length + asText(message.reasoning_content).length > 0) throw new AnalysisError('noAnswer');
			}
		}
		return mealFromText(text);
	}

	/** The `data:` payloads of a streamed reply, in order, up to `[DONE]`. */
	async *#frames(input: AnalysisInput, signal?: AbortSignal): AsyncGenerator<Json> {
		// The limit is on silence, not on the whole reply: a model that writes
		// steadily for two minutes is working, one that goes quiet is not.
		const quiet = new AbortController();
		let timer = setTimeout(() => quiet.abort(), this.#timeoutMs);
		const heard = () => {
			clearTimeout(timer);
			timer = setTimeout(() => quiet.abort(), this.#timeoutMs);
		};
		try {
			let response: Response;
			try {
				response = await this.#fetch(`${this.#baseUrl}/chat/completions`, {
					method: 'POST',
					headers: this.#headers({ 'content-type': 'application/json', accept: 'text/event-stream' }),
					body: JSON.stringify({ ...this.#body(input), stream: true }),
					redirect: 'error',
					signal: signal ? AbortSignal.any([quiet.signal, signal]) : quiet.signal
				});
			} catch {
				throw new AnalysisError('network');
			}
			if (!response.ok) {
				const raw = await response.text().catch(() => '');
				throw new AnalysisError(failureForStatus(response.status), messageFromBody(raw, response.status), response.status);
			}
			if (!response.body) throw new AnalysisError('badResponse');

			const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
			let pending = '';
			try {
				for (;;) {
					const { done, value } = await reader.read();
					heard();
					pending += done ? '\n' : value;
					const lines = pending.split(/\r?\n/);
					pending = lines.pop() ?? '';
					for (const line of lines) {
						// `event:`, `id:` and comment lines carry nothing read here. A bare
						// `{` line is NDJSON, which some servers stream instead.
						const payload = line.startsWith('data:') ? line.slice(5).trim() : line.startsWith('{') ? line : '';
						if (payload === '') continue;
						if (payload === '[DONE]') return;
						try {
							const frame: unknown = JSON.parse(payload);
							if (isRecord(frame)) yield frame;
						} catch {
							// A frame that cannot be read is skipped: streams carry keep-alives and noise.
						}
					}
					if (done) return;
				}
			} catch (e) {
				if (e instanceof AnalysisError) throw e;
				throw new AnalysisError('network');
			} finally {
				void reader.cancel().catch(() => {});
			}
		} finally {
			clearTimeout(timer);
		}
	}

	/**
	 * Reads a meal from a photo or a description, reporting how it is going.
	 * Resolves with the meal, or rejects with an `AnalysisError`.
	 */
	async analyze(input: AnalysisInput, report: (progress: AnalysisProgress) => void = () => {}, signal?: AbortSignal): Promise<AnalyzedMeal> {
		let answer = '';
		let reasoning = 0;
		let finishReason: string | null = null;
		let lastReport = Number.NEGATIVE_INFINITY;
		let lastDraft: PartialFood | null = null;
		const due = () => {
			const now = Date.now();
			if (now - lastReport < this.#progressIntervalMs) return false;
			lastReport = now;
			return true;
		};

		try {
			for await (const frame of this.#frames(input, signal)) {
				const first = Array.isArray(frame.choices) ? frame.choices[0] : undefined;
				if (!isRecord(first)) continue;
				if (typeof first.finish_reason === 'string' && first.finish_reason !== '') finishReason = first.finish_reason;
				if (!isRecord(first.delta)) continue;
				// `reasoning` is what Ollama sends; `reasoning_content` is the other spelling in use.
				const thought = asText(first.delta.reasoning) + asText(first.delta.reasoning_content);
				const content = asText(first.delta.content);
				reasoning += thought.length;
				if (content === '') {
					// Once the answer has started, more reasoning is nothing to look at.
					if (thought !== '' && answer === '' && due()) report({ type: 'thinking', characters: reasoning });
					continue;
				}
				answer += content;
				if (!due()) continue;
				// Reported before any attempt to read it: that writing has begun is worth
				// knowing while the text is still a brace and an id.
				report({ type: 'writing', characters: answer.length });
				const json = decodePartialJson(answer);
				if (!json) continue;
				const draft = partialFood(json);
				if (!isShowable(draft) || (lastDraft && samePartial(draft, lastDraft))) continue;
				lastDraft = draft;
				report({ type: 'draft', food: draft });
			}
		} catch (e) {
			// Whoever asked has gone: nothing more is owed.
			if (signal?.aborted) throw new AnalysisError('network');
			// Nothing of the answer yet: a server that will not stream, a body that
			// could not be read, a connection that dropped early. Ask the plain way.
			if (answer === '') return this.#plain(input, signal);
			throw e instanceof AnalysisError ? e : new AnalysisError('network');
		}

		if (answer.trim() === '') {
			// The model answered and the answer is unusable. Not asked again: the
			// same input ends the same way, a minute later.
			if (finishReason === 'length') throw new AnalysisError('truncated');
			if (reasoning > 0) throw new AnalysisError('noAnswer');
			// Streamed, and nothing readable came: a dialect not spoken here.
			return this.#plain(input, signal);
		}
		return mealFromText(answer);
	}

	/** The models the server offers, for the settings page to pick from. */
	async listModels(): Promise<string[]> {
		const response = await this.#send(`${this.#baseUrl}/models`, { headers: this.#headers() });
		const json = await this.#json(response);
		return (Array.isArray(json.data) ? json.data : [])
			.map((entry) => (isRecord(entry) && entry.id !== null && entry.id !== undefined ? String(entry.id) : ''))
			.filter((id) => id !== '');
	}

	/** The server's own root: Ollama serves its native API there and the OpenAI-shaped one under `/v1`. */
	#native(endpoint: string): string {
		return `${this.#baseUrl.replace(/\/v1$/, '')}/api/${endpoint}`;
	}

	/** Sets how long the server holds the model. The same call loads it if it is not loaded, which is what makes it a warm-up. */
	async #setKeepAlive(value: string): Promise<boolean> {
		const response = await this.#send(this.#native('generate'), {
			method: 'POST',
			headers: this.#headers({ 'content-type': 'application/json' }),
			body: JSON.stringify({ model: this.#model, keep_alive: value })
		});
		void response.body?.cancel().catch(() => {});
		return response.ok;
	}

	async #isLoaded(): Promise<boolean> {
		const response = await this.#send(this.#native('ps'), { headers: this.#headers() });
		if (!response.ok) return false;
		const json: unknown = await response.json().catch(() => null);
		const models = isRecord(json) && Array.isArray(json.models) ? json.models : [];
		return models.some((m) => isRecord(m) && (m.model === this.#model || m.name === this.#model));
	}

	/**
	 * Loads the model ahead of a scan and asks for it to be held ten minutes.
	 * A server that is not Ollama answers the native call with a 404, and gets
	 * a one-token completion instead, which loads the model the slow but
	 * universal way. Never throws: a cold model still works.
	 */
	async warmUp(): Promise<void> {
		try {
			if (await this.#setKeepAlive(KEEP_ALIVE)) return;
			const response = await this.#send(`${this.#baseUrl}/chat/completions`, {
				method: 'POST',
				headers: this.#headers({ 'content-type': 'application/json' }),
				body: JSON.stringify({ model: this.#model, messages: [{ role: 'user', content: 'hi' }], max_tokens: 1 })
			});
			void response.body?.cancel().catch(() => {});
		} catch {
			// The scan that follows will simply be slower.
		}
	}

	/**
	 * Asks the server to let the model go sooner, once a scan is done with it.
	 * Checked first whether it is loaded at all, and that is the whole reason
	 * for the check: the call that shortens a loaded model's hold would LOAD an
	 * absent one. A scan that failed before the server loaded anything must not
	 * end by pulling twenty gigabytes onto the GPU. Never throws.
	 */
	async release(): Promise<void> {
		try {
			if (!(await this.#isLoaded())) return;
			await this.#setKeepAlive(RELEASE_KEEP_ALIVE);
		} catch {
			// The server's own default applies, and the scan still ran.
		}
	}
}
