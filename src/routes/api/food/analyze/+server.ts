import { AnalysisError, analysisMessage, confidenceNote, readAnalysisRequest } from '#lib/core/food/analysis.ts';
import { ModelServer } from '#lib/server/ai/provider.ts';
import { readAiSettings } from '#lib/server/ai/settings.ts';
import { releaseIfWanted } from '#lib/server/ai/warmth.ts';
import { readJson, refuse } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/**
 * Reads a meal from a photo or a description. Nothing is stored: the meal goes
 * back to the phone to be reviewed, and the photo is dropped once the model
 * has seen it.
 *
 * The answer is a stream of JSON lines, because a model on home hardware can
 * take a minute and a silent minute reads as a hang: `thinking`, `writing` and
 * `draft` lines while it works, then exactly one `done` (with the meal) or
 * `failed` (with the sentence to show).
 */
export const POST: RequestHandler = async ({ request }) => {
	const settings = readAiSettings();
	if (!settings) return refuse(409, analysisMessage('notConfigured', null, 'photo'), { failure: 'notConfigured' });
	const asked = readAnalysisRequest(await readJson(request));
	if (!asked.ok) return refuse(422, asked.message);
	const { source } = asked.value;
	const input = asked.value.source === 'photo' ? { jpegBase64: asked.value.jpegBase64 } : { description: asked.value.description };

	const gone = new AbortController();
	const encoder = new TextEncoder();
	const stream = new ReadableStream<Uint8Array>({
		async start(controller) {
			const line = (value: unknown) => {
				try {
					controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`));
				} catch {
					// The phone has gone; there is nobody to tell.
				}
			};
			try {
				const meal = await new ModelServer(settings).analyze(input, line, gone.signal);
				line({ type: 'done', meal, note: confidenceNote(meal, source) });
			} catch (e) {
				const failure = e instanceof AnalysisError ? e.failure : 'badResponse';
				line({ type: 'failed', failure, message: analysisMessage(failure, e instanceof AnalysisError ? e.detail : null, source) });
			}
			// The model is handed back now if it is not to be kept loaded.
			releaseIfWanted(settings);
			try {
				controller.close();
			} catch {
				// Already closed by the phone leaving.
			}
		},
		cancel() {
			gone.abort();
		}
	});
	return new Response(stream, {
		headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' }
	});
};
