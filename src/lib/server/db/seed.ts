// Seeding the built-in exercise library. Idempotent: library rows carry stable
// slug ids, so re-running refreshes definitions in place and never duplicates.
// Changing a region tag in the library re-tags every past set on the next seed,
// which is the intent — built-in rows are reference data, not user data.

import { sql } from 'drizzle-orm';
import { exerciseLibrary } from '../../core/data/exercise-library.ts';
import type { AppDb } from './client.ts';
import { exercises } from './schema.ts';

/** A fixed stamp, so re-seeding does not churn `updated_at`. */
const LIBRARY_STAMP = new Date(Date.UTC(2024, 0, 1));

export function seedExerciseLibrary(db: Pick<AppDb, 'insert'>): number {
	const rows = exerciseLibrary.map((e) => ({
		id: e.id,
		name: e.name,
		primaryMuscle: e.primaryMuscle,
		region: e.region,
		category: e.category,
		loadingType: e.loadingType,
		isUnilateral: e.isUnilateral,
		customByUserId: null,
		deletedAt: null,
		createdAt: LIBRARY_STAMP,
		updatedAt: LIBRARY_STAMP
	}));
	for (let i = 0; i < rows.length; i += 200) {
		db.insert(exercises)
			.values(rows.slice(i, i + 200))
			.onConflictDoUpdate({
				target: exercises.id,
				set: {
					name: sql`excluded.name`,
					primaryMuscle: sql`excluded.primary_muscle`,
					region: sql`excluded.region`,
					category: sql`excluded.category`,
					loadingType: sql`excluded.loading_type`,
					isUnilateral: sql`excluded.is_unilateral`,
					updatedAt: sql`excluded.updated_at`
				}
			})
			.run();
	}
	return rows.length;
}
