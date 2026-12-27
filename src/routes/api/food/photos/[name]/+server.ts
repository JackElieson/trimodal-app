import { appDb } from '#lib/server/app.ts';
import { readPhoto } from '#lib/server/food-photos.ts';
import { refuse } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/**
 * A kept photo, as the JPEG it is. A photo's name never changes once kept, so
 * the browser may hold on to it for a day; it is marked private, and the
 * service worker keeps nothing under /api.
 */
export const GET: RequestHandler = ({ params, locals }) => {
	const bytes = readPhoto(appDb(), locals.userId, params.name);
	if (!bytes) return refuse(404, 'There is no such photo.');
	return new Response(new Uint8Array(bytes), {
		headers: {
			'content-type': 'image/jpeg',
			'content-length': String(bytes.length),
			'cache-control': 'private, max-age=86400, immutable',
			'x-content-type-options': 'nosniff'
		}
	});
};
