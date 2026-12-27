import { BackupRefused } from '#lib/core/food/vitto-backup.ts';
import { appDb } from '#lib/server/app.ts';
import { importVittoBackup } from '#lib/server/food.ts';
import { ok, refuse } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/**
 * Brings a Vitto backup in. The body is the backup file's own text. Importing
 * only ever adds, so sending the same file twice changes nothing the second time.
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const text = await request.text();
	try {
		return ok({ report: importVittoBackup(appDb(), locals.userId, text, new Date()) });
	} catch (e) {
		if (e instanceof BackupRefused) return refuse(422, e.message);
		throw e;
	}
};
