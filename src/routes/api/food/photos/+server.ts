import { appDb } from '#lib/server/app.ts';
import { photoUsage } from '#lib/server/food-photos.ts';
import { ok } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** How many meal photos are kept, and what they weigh on the server's disk. */
export const GET: RequestHandler = ({ locals }) => ok({ photos: photoUsage(appDb(), locals.userId) });
