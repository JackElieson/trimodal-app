// The built-in exercise library and the per-exercise lookup tables the load
// model reads. The data itself is generated from the Flutter app's
// `exercise_library.dart` (see oracle/run.mjs); this file only types it.

import type { ExerciseCategory, LoadingType } from '../enums.ts';
import type { Region, RegionProfile } from '../load/modality-regions.ts';
import { exerciseLibraryData } from './exercise-library.generated.ts';

/** One built-in exercise. `id` is a stable slug. */
export interface ExerciseDef {
	id: string;
	name: string;
	/** Routes each logged set to a body part. The load-bearing field. */
	region: Region;
	category: ExerciseCategory;
	loadingType: LoadingType;
	primaryMuscle: string | null;
	isUnilateral: boolean;
}

export const exerciseLibrary: readonly ExerciseDef[] = exerciseLibraryData.library;

const byId = new Map(exerciseLibrary.map((e) => [e.id, e]));

/** A built-in exercise by slug. */
export function libraryExercise(id: string): ExerciseDef | undefined {
	return byId.get(id);
}

// Lookups go through `Object.hasOwn` so an id can never resolve to something
// inherited from Object.prototype.
function lookup<T>(table: Readonly<Record<string, T>>): (id: string) => T | undefined {
	return (id) => (Object.hasOwn(table, id) ? table[id] : undefined);
}

/**
 * A named lift's own cost profile, where its fatigue lands somewhere other
 * than its primary mover (the deadlift and row family reach the lower back and
 * grip this way). Absent means "use the region's generic profile".
 */
export const exerciseRegionOverride: (id: string) => RegionProfile | undefined = lookup(
	exerciseLibraryData.regionOverrides
);

/**
 * What a machine's kilograms are worth against the free-weight movement they
 * stand in for (a leg press is not a squat of the same number).
 */
export const exerciseLoadEquivalence: (id: string) => number | undefined = lookup(
	exerciseLibraryData.loadEquivalence
);

/** The share of bodyweight a bodyweight movement actually supports. */
export const exerciseBodyweightFraction: (id: string) => number | undefined = lookup(
	exerciseLibraryData.bodyweightFraction
);

/**
 * Present for an assist machine, where the logged weight is help, not load.
 * The value is the share of bodyweight the unassisted movement would carry.
 */
export const exerciseAssistedFraction: (id: string) => number | undefined = lookup(
	exerciseLibraryData.assistedFraction
);

/** The ids of the assist-machine exercises. */
export const assistedExerciseIds: readonly string[] = Object.keys(
	exerciseLibraryData.assistedFraction
);

/** What people call an exercise in a gym, for search. */
export const exerciseAliases: (id: string) => readonly string[] | undefined = lookup(
	exerciseLibraryData.aliases
);
