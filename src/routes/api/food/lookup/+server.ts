import { ok, readJson, refuse } from '#lib/server/http.ts';
import { LookupClient, checkLookup } from '#lib/server/lookup/client.ts';
import {
	deleteLookupSettings,
	lookupStatus,
	looksLikeToken,
	normalizeLookupUrl,
	readLookupSettings,
	writeLookupSettings
} from '#lib/server/lookup/settings.ts';
import type { RequestHandler } from './$types';

const fromEnvironment = "The lookup server is set in the server's environment and cannot be changed here.";

/** Where food lookup stands, and with `?check=1` whether the lookup server answers. Never includes the token. */
export const GET: RequestHandler = async ({ url }) => {
	const settings = readLookupSettings();
	if (!settings || url.searchParams.get('check') !== '1') return ok({ lookup: lookupStatus() });
	return ok({ lookup: lookupStatus(), check: await checkLookup(new LookupClient(settings)) });
};

/**
 * Saves the lookup server's address and token, then asks it whether they
 * work. They are kept either way, because the lookup server may simply not be
 * running yet; the answer says what was found.
 *
 * A blank token keeps the one already saved, but only for the address it was
 * saved with. Changing the address forgets it: otherwise anyone who can reach
 * this app could point it at a server of their own and be sent the token.
 */
export const PUT: RequestHandler = async ({ request }) => {
	const current = readLookupSettings();
	if (current?.from === 'env') return refuse(409, fromEnvironment);
	const body = await readJson(request);
	const given = typeof body === 'object' && body !== null ? (body as { url?: unknown; token?: unknown }) : {};
	const url = typeof given.url === 'string' ? normalizeLookupUrl(given.url) : null;
	if (!url) return refuse(422, 'That is not a server address. One looks like http://192.168.1.20:8787.');
	const typed = typeof given.token === 'string' ? given.token.trim() : '';
	if (typed !== '' && !looksLikeToken(typed)) {
		return refuse(422, 'That does not look like a token. Paste it exactly as the lookup server was given it.');
	}
	const token = typed !== '' ? typed : current?.url === url ? current.token : '';
	writeLookupSettings({ url, token });
	return ok({ lookup: lookupStatus(), check: await checkLookup(new LookupClient({ url, token })) });
};

/** Forgets the lookup server. Meals already logged keep their figures. */
export const DELETE: RequestHandler = () => {
	if (readLookupSettings()?.from === 'env') return refuse(409, fromEnvironment);
	deleteLookupSettings();
	return ok({ lookup: lookupStatus() });
};
