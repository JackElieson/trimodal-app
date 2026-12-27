import { answerLookup } from '#lib/server/lookup/answer.ts';
import type { RequestHandler } from './$types';

/** One food with every serving the database has for it. */
export const GET: RequestHandler = ({ params }) => answerLookup('food', async (lookup) => ({ food: await lookup.food(params.id) }));
