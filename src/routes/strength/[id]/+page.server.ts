import { loadSessionPage } from '#lib/server/session-page.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params, locals }) => loadSessionPage(locals.userId, params.id);
