// A lookup asked on the phone's behalf, answered in the API's own shape.

import { ok, refuse } from '../http.ts';
import { LookupError, lookupClient, lookupRefusal, type LookupAsk, type LookupClient } from './client.ts';

export async function answerLookup(
	ask: LookupAsk,
	run: (client: LookupClient) => Promise<Record<string, unknown>>
): Promise<Response> {
	try {
		return ok(await run(lookupClient()));
	} catch (e) {
		if (!(e instanceof LookupError)) throw e;
		const { status, message } = lookupRefusal(e, ask);
		return refuse(status, message, { failure: e.failure });
	}
}
