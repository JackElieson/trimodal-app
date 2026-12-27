import { answerLookup } from '#lib/server/lookup/answer.ts';
import type { RequestHandler } from './$types';

/** The food a barcode is printed on. */
export const GET: RequestHandler = ({ params }) =>
	answerLookup('barcode', async (lookup) => ({ food: await lookup.barcode(params.code) }));
