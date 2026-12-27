import { warmIfDue } from '#lib/server/ai/warmth.ts';
import { ok } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/**
 * Said by the phone when a scan has become likely (the Add food page opened).
 * The model is loaded in the background if it is to be kept loaded and was not
 * warmed in the last five minutes; otherwise nothing happens.
 */
export const POST: RequestHandler = () => ok({ warming: warmIfDue(Date.now()) });
