import { serverRefusal } from '#lib/server/ai/check.ts';
import { ModelServer } from '#lib/server/ai/provider.ts';
import { looksLikeKey, normalizeBaseUrl, readAiSettings } from '#lib/server/ai/settings.ts';
import { ok, readJson, refuse } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/**
 * The models a server offers, for an address that may not be saved yet. The
 * saved key is used only for the address it was saved with.
 */
export const POST: RequestHandler = async ({ request }) => {
	const body = await readJson(request);
	const given = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
	const baseUrl = typeof given.baseUrl === 'string' ? normalizeBaseUrl(given.baseUrl) : null;
	if (!baseUrl) return refuse(422, 'That is not a server address. One looks like http://192.168.1.30:11434.');
	const typed = typeof given.apiKey === 'string' ? given.apiKey.trim() : '';
	if (typed !== '' && !looksLikeKey(typed)) return refuse(422, 'That does not look like a key. Paste it exactly as the provider showed it.');
	const saved = readAiSettings();
	const apiKey = typed !== '' ? typed : saved?.baseUrl === baseUrl ? saved.apiKey : '';
	try {
		// A model's name is not needed to list them.
		return ok({ baseUrl, models: await new ModelServer({ baseUrl, model: '', apiKey, timeoutMs: 12_000 }).listModels() });
	} catch (e) {
		return refuse(502, serverRefusal(e));
	}
};
