// Meal photos on disk and in the log, against a real (in-memory) database and
// a throwaway folder.

import { eq } from 'drizzle-orm';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Meal } from '../../src/lib/core/food/meal.ts';
import { isPhotoName } from '../../src/lib/core/food/photo.ts';
import { closeDatabase, openDatabase, type AppDb } from '../../src/lib/server/db/client.ts';
import { foodLogs, users } from '../../src/lib/server/db/schema.ts';
import {
	PhotoStoreError,
	deleteMealAndPhoto,
	dropPhoto,
	keepPhoto,
	photoOf,
	photoUsage,
	photosDir,
	photosOfDay,
	readPhoto
} from '../../src/lib/server/food-photos.ts';
import { createMeal, loadMeal, updateMeal } from '../../src/lib/server/food.ts';

const ME = 'athlete-1';
const OTHER = 'athlete-2';
const NOW = new Date(Date.UTC(2026, 10, 26, 17, 0, 0));
const LATER = new Date(NOW.getTime() + 60_000);
const DAY = '2026-11-26';
/** Bytes that start as a JPEG does, `size` long, filled with `fill`. */
const jpeg = (size: number, fill = 1) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size - 4, fill)]);

let db: AppDb;
let dir: string;
let before: string | undefined;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'trimodal-photos-'));
	before = process.env.TRIMODAL_PHOTOS_DIR;
	process.env.TRIMODAL_PHOTOS_DIR = join(dir, 'meal-photos');
	db = openDatabase(':memory:');
	db.insert(users)
		.values([
			{ id: ME, timeZone: 'America/Denver', createdAt: NOW },
			{ id: OTHER, timeZone: 'America/Denver', createdAt: NOW }
		])
		.run();
});
afterEach(() => {
	closeDatabase(db);
	if (before === undefined) delete process.env.TRIMODAL_PHOTOS_DIR;
	else process.env.TRIMODAL_PHOTOS_DIR = before;
	rmSync(dir, { recursive: true, force: true });
});

const meal = (id: string, over: Partial<Meal> = {}): Meal => ({
	id: `meal-${id}-000`,
	loggedAtMs: NOW.getTime(),
	day: DAY,
	name: `Meal ${id}`,
	kcal: 500,
	protein: 30,
	carbs: 50,
	fat: 20,
	saturatedFat: 6,
	sugars: 8,
	fiber: 5,
	sodium: 700,
	ingredients: [],
	imageUrl: null,
	origin: 'photo',
	...over
});
const eat = (id: string, userId = ME, over: Partial<Meal> = {}) => {
	const m = meal(id, over);
	createMeal(db, userId, m, NOW);
	return m.id;
};
const files = () => (existsSync(photosDir()) ? readdirSync(photosDir()).sort() : []);

describe('where photos are kept', () => {
	it('is the folder named in the environment, or meal-photos beside the database', () => {
		expect(photosDir({ TRIMODAL_PHOTOS_DIR: '/srv/photos' })).toBe('/srv/photos');
		expect(photosDir({ TRIMODAL_DB: '/data/trimodal.sqlite' })).toMatch(/meal-photos$/);
	});
});

describe('keeping a photo', () => {
	it('writes the bytes under a name minted here, and names it on the meal', () => {
		const id = eat('a');
		const bytes = jpeg(40_000);
		const name = keepPhoto(db, ME, id, bytes, LATER)!;
		expect(isPhotoName(name)).toBe(true);
		expect(files()).toEqual([name]);
		expect(readFileSync(join(photosDir(), name)).equals(bytes)).toBe(true);
		expect(photoOf(db, ME, id)).toBe(name);
		expect(photosOfDay(db, ME, DAY)).toEqual({ [id]: name });
		// Only the server's own user can read the file.
		expect(statSync(join(photosDir(), name)).mode & 0o777).toBe(0o600);
	});

	it('leaves the meal itself as it was', () => {
		const id = eat('a');
		const was = loadMeal(db, ME, id);
		keepPhoto(db, ME, id, jpeg(1000), LATER);
		expect(loadMeal(db, ME, id)).toEqual(was);
		// And correcting the meal afterwards does not lose the photo.
		const name = photoOf(db, ME, id);
		updateMeal(db, ME, { ...meal('a'), kcal: 640 }, LATER);
		expect(photoOf(db, ME, id)).toBe(name);
	});

	it('replaces a photo the meal already had, and removes the old file', () => {
		const id = eat('a');
		const first = keepPhoto(db, ME, id, jpeg(1000, 1), LATER)!;
		const second = keepPhoto(db, ME, id, jpeg(2000, 2), LATER)!;
		expect(second).not.toBe(first);
		expect(files()).toEqual([second]);
		expect(photoOf(db, ME, id)).toBe(second);
	});

	it('keeps nothing for a meal that is not there, is deleted, or is someone else\'s', () => {
		const theirs = eat('b', OTHER);
		const gone = eat('c');
		deleteMealAndPhoto(db, ME, gone, LATER);
		for (const id of ['meal-none-000', theirs, gone]) expect(keepPhoto(db, ME, id, jpeg(1000), LATER)).toBeNull();
		expect(files()).toEqual([]);
	});

	it('says so when the disk will not take it', () => {
		const id = eat('a');
		// A file where the folder should be.
		writeFileSync(join(dir, 'meal-photos'), 'not a folder');
		expect(() => keepPhoto(db, ME, id, jpeg(1000), LATER)).toThrow(PhotoStoreError);
		expect(photoOf(db, ME, id)).toBeNull();
	});
});

describe('reading a photo back', () => {
	it('gives the bytes to the athlete whose meal it is, and to nobody else', () => {
		const id = eat('a');
		const bytes = jpeg(3000);
		const name = keepPhoto(db, ME, id, bytes, LATER)!;
		expect(readPhoto(db, ME, name)?.equals(bytes)).toBe(true);
		expect(readPhoto(db, OTHER, name)).toBeNull();
	});

	it('gives nothing for a name that is not a kept photo\'s', () => {
		const id = eat('a');
		const name = keepPhoto(db, ME, id, jpeg(3000), LATER)!;
		// A real file in the same folder that no meal names, and ways out of the folder.
		writeFileSync(join(photosDir(), '00000000-0000-4000-8000-000000000000.jpg'), jpeg(100));
		writeFileSync(join(dir, 'lookup.json'), '{"token":"secret"}');
		for (const asked of ['00000000-0000-4000-8000-000000000000.jpg', '../lookup.json', `../meal-photos/${name}`, `${name}.part`, '']) {
			expect(readPhoto(db, ME, asked)).toBeNull();
		}
	});

	it('does not name a photo whose file is gone', () => {
		const id = eat('a');
		const name = keepPhoto(db, ME, id, jpeg(3000), LATER)!;
		rmSync(join(photosDir(), name));
		expect(photoOf(db, ME, id)).toBeNull();
		expect(photosOfDay(db, ME, DAY)).toEqual({});
		expect(readPhoto(db, ME, name)).toBeNull();
		expect(photoUsage(db, ME)).toEqual({ count: 0, bytes: 0 });
	});
});

describe('taking a photo away', () => {
	it('removes the file and the name, and leaves the meal', () => {
		const id = eat('a');
		keepPhoto(db, ME, id, jpeg(3000), LATER);
		expect(dropPhoto(db, ME, id, LATER)).toBe(true);
		expect(files()).toEqual([]);
		expect(photoOf(db, ME, id)).toBeNull();
		expect(loadMeal(db, ME, id)?.name).toBe('Meal a');
		// There is nothing to take away twice, or from someone else's meal.
		expect(dropPhoto(db, ME, id, LATER)).toBe(false);
		const theirs = eat('b', OTHER);
		const kept = keepPhoto(db, OTHER, theirs, jpeg(3000), LATER)!;
		expect(dropPhoto(db, ME, theirs, LATER)).toBe(false);
		expect(files()).toEqual([kept]);
	});

	it('goes with the meal when the meal is deleted', () => {
		const id = eat('a');
		const name = keepPhoto(db, ME, id, jpeg(3000), LATER)!;
		const other = eat('b');
		const stays = keepPhoto(db, ME, other, jpeg(3000), LATER)!;
		expect(deleteMealAndPhoto(db, ME, id, LATER)).toBe(true);
		expect(files()).toEqual([stays]);
		expect(readPhoto(db, ME, name)).toBeNull();
		// The row stays as a tombstone, with no photo named on it.
		expect(db.select({ photo: foodLogs.photo, deletedAt: foodLogs.deletedAt }).from(foodLogs).where(eq(foodLogs.id, id)).get()).toEqual({
			photo: null,
			deletedAt: LATER
		});
		expect(deleteMealAndPhoto(db, ME, id, LATER)).toBe(false);
		expect(deleteMealAndPhoto(db, ME, 'meal-none-000', LATER)).toBe(false);
	});

	it('deletes a meal that has no photo just the same', () => {
		const id = eat('a');
		expect(deleteMealAndPhoto(db, ME, id, LATER)).toBe(true);
		expect(loadMeal(db, ME, id)).toBeNull();
	});
});

describe('what the photos weigh', () => {
	it('counts this athlete\'s kept photos and their bytes on disk', () => {
		expect(photoUsage(db, ME)).toEqual({ count: 0, bytes: 0 });
		keepPhoto(db, ME, eat('a'), jpeg(40_000), LATER);
		keepPhoto(db, ME, eat('b'), jpeg(25_000), LATER);
		keepPhoto(db, OTHER, eat('c', OTHER), jpeg(90_000), LATER);
		eat('d');
		expect(photoUsage(db, ME)).toEqual({ count: 2, bytes: 65_000 });
		expect(photoUsage(db, OTHER)).toEqual({ count: 1, bytes: 90_000 });
	});

	it('gives the photos of one day only', () => {
		const today = eat('a');
		const name = keepPhoto(db, ME, today, jpeg(1000), LATER)!;
		keepPhoto(db, ME, eat('b', ME, { day: '2026-11-25' }), jpeg(1000), LATER);
		eat('c');
		expect(photosOfDay(db, ME, DAY)).toEqual({ [today]: name });
	});
});
