import { readPhotoUpload } from '#lib/core/food/photo.ts';
import { appDb } from '#lib/server/app.ts';
import { PhotoStoreError, dropPhoto, keepPhoto } from '#lib/server/food-photos.ts';
import { ok, readJson, refuse } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** Keeps a photo with a logged meal (`{ image: <base64 JPEG> }`), in place of any it had. */
export const PUT: RequestHandler = async ({ request, params, locals }) => {
	const read = readPhotoUpload(await readJson(request));
	if (!read.ok) return refuse(422, read.message);
	try {
		const name = keepPhoto(appDb(), locals.userId, params.id, Buffer.from(read.value, 'base64'), new Date());
		return name ? ok({ photo: name }) : refuse(404, 'That meal is no longer available.');
	} catch (e) {
		if (e instanceof PhotoStoreError) return refuse(507, e.message);
		throw e;
	}
};

/** Takes a meal's photo away. The meal stays. */
export const DELETE: RequestHandler = ({ params, locals }) =>
	dropPhoto(appDb(), locals.userId, params.id, new Date()) ? ok() : refuse(404, 'That meal has no photo.');
