// What the session detail and edit pages both read: one saved session, the
// lifts in it, and how the athlete likes weights shown.

import { error } from '@sveltejs/kit';
import { appDb } from './app.ts';
import { loadLoggerContext } from './logger-context.ts';
import { getStrengthSession, resolveExercises } from './strength.ts';

export function loadSessionPage(userId: string, sessionId: string) {
	const db = appDb();
	const session = getStrengthSession(db, userId, sessionId);
	if (!session) error(404, 'This session is no longer available.');
	const context = loadLoggerContext(db, userId);
	return {
		session,
		units: context.units,
		bodyweightKg: context.bodyweightKg,
		// Retired lifts included, so a past session keeps its names.
		exercises: resolveExercises(
			db,
			userId,
			session.sets.map((s) => s.exerciseId)
		)
	};
}
