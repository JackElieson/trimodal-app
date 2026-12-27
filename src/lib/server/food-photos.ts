// The athlete's own photos of their meals, on disk.
//
// A photo is a small JPEG in a folder beside the database, named by a UUID
// minted here; the meal's row holds that name and nothing else. Keeping the
// pictures out of the database keeps it small enough to copy, and a photo is
// only ever read back for the athlete whose live meal names it.
//
// A deleted meal keeps its row (so an import cannot bring it back) but not its
// picture: the file is removed, which is also how photos stop taking space.

import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { isPhotoName } from '../core/food/photo.ts';
import { defaultDatabasePath, type AppDb } from './db/client.ts';
import { foodLogs } from './db/schema.ts';
import { deleteMeal } from './food.ts';

type Env = Record<string, string | undefined>;

/** The photos folder: `TRIMODAL_PHOTOS_DIR`, or `meal-photos` beside the database. */
export function photosDir(env: Env = process.env): string {
	if (env.TRIMODAL_PHOTOS_DIR) return resolve(env.TRIMODAL_PHOTOS_DIR);
	return resolve(dirname(defaultDatabasePath()), 'meal-photos');
}

/** The disk would not take the photo. The message is for the athlete. */
export class PhotoStoreError extends Error {}

const live = (userId: string) => and(eq(foodLogs.userId, userId), isNull(foodLogs.deletedAt));
const fileOf = (name: string) => resolve(photosDir(), name);
/** A name the row holds whose file is really there: a database moved without its folder has names and no pictures. */
const kept = (name: string | null): name is string => isPhotoName(name) && existsSync(fileOf(name));

function removeFile(name: string | null): void {
	if (!isPhotoName(name)) return;
	try {
		unlinkSync(fileOf(name));
	} catch {
		// Already gone, which is where it was going.
	}
}

/** The name of a live meal's photo, or null when it has none. */
export function photoOf(db: AppDb, userId: string, mealId: string): string | null {
	const row = db
		.select({ photo: foodLogs.photo })
		.from(foodLogs)
		.where(and(live(userId), eq(foodLogs.id, mealId)))
		.get();
	return row && kept(row.photo) ? row.photo : null;
}

/** The photos of a day's meals, by meal id. A meal with none is absent. */
export function photosOfDay(db: AppDb, userId: string, day: string): Record<string, string> {
	const rows = db
		.select({ id: foodLogs.id, photo: foodLogs.photo })
		.from(foodLogs)
		.where(and(live(userId), eq(foodLogs.day, day), isNotNull(foodLogs.photo)))
		.all();
	const out: Record<string, string> = {};
	for (const row of rows) if (kept(row.photo)) out[row.id] = row.photo;
	return out;
}

/**
 * Keeps `bytes` as a live meal's photo, in place of any it had, and returns
 * the new file's name. Null when there is no such meal, and nothing is then
 * left on disk. Throws `PhotoStoreError` when the file cannot be written.
 */
export function keepPhoto(db: AppDb, userId: string, mealId: string, bytes: Buffer, now: Date): string | null {
	const meal = db
		.select({ photo: foodLogs.photo })
		.from(foodLogs)
		.where(and(live(userId), eq(foodLogs.id, mealId)))
		.get();
	if (!meal) return null;
	const name = `${randomUUID()}.jpg`;
	try {
		mkdirSync(photosDir(), { recursive: true });
		// Written whole under another name first, so a photo is never half there.
		const part = `${fileOf(name)}.part`;
		writeFileSync(part, bytes, { mode: 0o600 });
		renameSync(part, fileOf(name));
	} catch {
		throw new PhotoStoreError('The server could not store the photo.');
	}
	const done = db
		.update(foodLogs)
		.set({ photo: name, updatedAt: now })
		.where(and(live(userId), eq(foodLogs.id, mealId)))
		.run();
	if (done.changes === 0) {
		removeFile(name);
		return null;
	}
	removeFile(meal.photo);
	return name;
}

/** Takes a live meal's photo away, file and all. False when it had none. */
export function dropPhoto(db: AppDb, userId: string, mealId: string, now: Date): boolean {
	const row = db
		.select({ photo: foodLogs.photo })
		.from(foodLogs)
		.where(and(live(userId), eq(foodLogs.id, mealId)))
		.get();
	if (!row || row.photo === null) return false;
	db.update(foodLogs)
		.set({ photo: null, updatedAt: now })
		.where(and(live(userId), eq(foodLogs.id, mealId)))
		.run();
	removeFile(row.photo);
	return true;
}

/** Deletes a meal and, with it, its photo. */
export function deleteMealAndPhoto(db: AppDb, userId: string, mealId: string, now: Date): boolean {
	const row = db
		.select({ photo: foodLogs.photo })
		.from(foodLogs)
		.where(and(live(userId), eq(foodLogs.id, mealId)))
		.get();
	if (!deleteMeal(db, userId, mealId, now)) return false;
	if (row?.photo) {
		db.update(foodLogs)
			.set({ photo: null })
			.where(and(eq(foodLogs.userId, userId), eq(foodLogs.id, mealId)))
			.run();
		removeFile(row.photo);
	}
	return true;
}

/**
 * A kept photo's bytes, for the athlete whose live meal names it. Null for any
 * other name: one that is not a photo's, another athlete's, a deleted meal's.
 */
export function readPhoto(db: AppDb, userId: string, name: string): Buffer | null {
	if (!isPhotoName(name)) return null;
	const owned = db
		.select({ id: foodLogs.id })
		.from(foodLogs)
		.where(and(live(userId), eq(foodLogs.photo, name)))
		.get();
	if (!owned) return null;
	try {
		return readFileSync(fileOf(name));
	} catch {
		return null;
	}
}

/** How many photos this athlete's meals keep, and what they weigh on disk. */
export function photoUsage(db: AppDb, userId: string): { count: number; bytes: number } {
	const rows = db
		.select({ photo: foodLogs.photo })
		.from(foodLogs)
		.where(and(live(userId), isNotNull(foodLogs.photo)))
		.all();
	let count = 0;
	let bytes = 0;
	for (const { photo } of rows) {
		if (!isPhotoName(photo)) continue;
		try {
			bytes += statSync(fileOf(photo)).size;
			count++;
		} catch {
			// Named, and not on disk.
		}
	}
	return { count, bytes };
}
