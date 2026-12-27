import { checkModelServer } from '#lib/server/ai/check.ts';
import { ModelServer } from '#lib/server/ai/provider.ts';
import { aiStatus, deleteAiSettings, looksLikeKey, looksLikeModel, normalizeBaseUrl, readAiSettings, writeAiSettings } from '#lib/server/ai/settings.ts';
import { resetWarmth } from '#lib/server/ai/warmth.ts';
import { ok, readJson, refuse } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

const fromEnvironment = "The AI model is set in the server's environment and cannot be changed here.";
// Listing models is quick; the long wait a scan is allowed would make a wrong address look like a hang.
const CHECK_TIMEOUT_MS = 12_000;

/** Which model reads meals, and with `?check=1` whether its server answers and has it. Never includes the key. */
export const GET: RequestHandler = async ({ url }) => {
	const settings = readAiSettings();
	if (!settings || url.searchParams.get('check') !== '1') return ok({ ai: aiStatus() });
	const check = await checkModelServer(new ModelServer({ ...settings, timeoutMs: CHECK_TIMEOUT_MS }), settings.model);
	return ok({ ai: aiStatus(), check });
};

/**
 * Saves the model server's address, the model and the key, then asks the
 * server whether they are right. They are kept either way: the machine the
 * model runs on may simply be off.
 *
 * A blank key keeps the one already saved, but only for the address it was
 * saved with. Changing the address forgets it, so nobody who can reach this
 * app can have the key sent to a server of their own.
 */
export const PUT: RequestHandler = async ({ request }) => {
	const current = readAiSettings();
	if (current?.from === 'env') return refuse(409, fromEnvironment);
	const body = await readJson(request);
	const given = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
	const baseUrl = typeof given.baseUrl === 'string' ? normalizeBaseUrl(given.baseUrl) : null;
	if (!baseUrl) return refuse(422, 'That is not a server address. One looks like http://192.168.1.30:11434.');
	const model = typeof given.model === 'string' ? given.model.trim() : '';
	if (!looksLikeModel(model)) return refuse(422, 'Name the model, exactly as the server lists it.');
	const typed = typeof given.apiKey === 'string' ? given.apiKey.trim() : '';
	if (typed !== '' && !looksLikeKey(typed)) return refuse(422, 'That does not look like a key. Paste it exactly as the provider showed it.');
	const apiKey = typed !== '' ? typed : current?.baseUrl === baseUrl ? current.apiKey : '';
	const keepLoaded = given.keepLoaded === true;
	writeAiSettings({ baseUrl, model, apiKey, keepLoaded });
	resetWarmth();
	const check = await checkModelServer(new ModelServer({ baseUrl, model, apiKey, timeoutMs: CHECK_TIMEOUT_MS }), model);
	return ok({ ai: aiStatus(), check });
};

/** Forgets the model. Meals already logged are untouched. */
export const DELETE: RequestHandler = () => {
	if (readAiSettings()?.from === 'env') return refuse(409, fromEnvironment);
	deleteAiSettings();
	resetWarmth();
	return ok({ ai: aiStatus() });
};
