import { answerLookup } from '#lib/server/lookup/answer.ts';
import type { RequestHandler } from './$types';

/** Foods matching what was typed: at most a dozen rows, each to be opened by its id. */
export const GET: RequestHandler = ({ url }) =>
	answerLookup('search', async (lookup) => ({ results: await lookup.search(url.searchParams.get('q') ?? '') }));
