// The importer's own behaviour: what it refuses, what it leaves alone, and what
// a second import does. That it reads a good backup correctly is covered by
// tests/golden/pipeline.test.ts; this is everything around that.

import Database from 'better-sqlite3';
import { count, eq } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exerciseLibrary } from '../../src/lib/core/data/exercise-library.ts';
import { dayFromIso, isoOfDay } from '../../src/lib/core/days.ts';
import { loadAthleteLog } from '../../src/lib/server/athlete-log.ts';
import { closeDatabase, openDatabase, type AppDb } from '../../src/lib/server/db/client.ts';
import {
	exercises,
	sessions,
	sets,
	strengthSessions,
	users,
	wellnessEntries
} from '../../src/lib/server/db/schema.ts';
import { BackupImportError, importDriftBackup } from '../../src/lib/server/import/drift-backup.ts';
import { goldenDir, readGolden } from '../golden/support.ts';

const fixture = join(goldenDir, 'fixture.sqlite');
const meta = readGolden<{ meta: { timeZone: string; today: string } }>('golden.json').meta;
const zone = meta.timeZone;
const hybrid = 'oracle-hybrid';

const scratch = mkdtempSync(join(tmpdir(), 'trimodal-import-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let copies = 0;
/** A private copy of the fixture, changed by `mutate` the way a phone might have changed it. */
function backupWith(mutate: (backup: Database.Database) => void): string {
	const path = join(scratch, `backup-${copies++}.sqlite`);
	copyFileSync(fixture, path);
	const backup = new Database(path);
	try {
		mutate(backup);
	} finally {
		backup.close();
	}
	return path;
}

let db: AppDb;
beforeEach(() => {
	db = openDatabase(':memory:');
});
afterEach(() => closeDatabase(db));

const rows = (table: SQLiteTable) => db.select({ n: count() }).from(table).get()!.n;

function expectNothingWritten() {
	for (const table of [users, sessions, strengthSessions, sets, exercises, wellnessEntries]) {
		expect(rows(table)).toBe(0);
	}
}

describe('what the importer refuses', () => {
	it('an older schema, with the way out', () => {
		const old = backupWith((b) => b.pragma('user_version = 21'));
		expect(() => importDriftBackup(db, old, { timeZone: zone })).toThrow(BackupImportError);
		expect(() => importDriftBackup(db, old, { timeZone: zone })).toThrow(/version 21.*export again/s);
		expectNothingWritten();
	});

	it('a newer schema than it knows', () => {
		const newer = backupWith((b) => b.pragma('user_version = 23'));
		expect(() => importDriftBackup(db, newer, { timeZone: zone })).toThrow(/newer app/);
		expectNothingWritten();
	});

	it('a file that is not a database', () => {
		const path = join(scratch, 'notes.sqlite');
		writeFileSync(path, 'these are not the rows you are looking for\n'.repeat(40));
		expect(() => importDriftBackup(db, path, { timeZone: zone })).toThrow(BackupImportError);
		expectNothingWritten();
	});

	it('a file that is not there', () => {
		expect(() =>
			importDriftBackup(db, join(scratch, 'missing.sqlite'), { timeZone: zone })
		).toThrow(BackupImportError);
	});

	it('a time zone that does not exist', () => {
		expect(() => importDriftBackup(db, fixture, { timeZone: 'Mars/Olympus_Mons' })).toThrow(
			RangeError
		);
		expectNothingWritten();
	});

	it('a value it does not know, naming the row, before writing anything', () => {
		const odd = backupWith((b) =>
			b.prepare("UPDATE sessions SET sport = 'kayak' WHERE id = ?").run(`c-${hybrid}-import`)
		);
		expect(() => importDriftBackup(db, odd, { timeZone: zone })).toThrow(
			new RegExp(`sessions c-${hybrid}-import: sport.*kayak`)
		);
		expectNothingWritten();
	});
});

describe('what it carries over', () => {
	it("built-in exercises from this app's library, the athlete's own from the backup", () => {
		importDriftBackup(db, fixture, { timeZone: zone });
		const custom = db.select().from(exercises).where(eq(exercises.customByUserId, hybrid)).all();
		expect(custom.map((e) => e.id).sort()).toEqual([
			`custom-${hybrid}-curl`,
			`custom-${hybrid}-retired`
		]);
		expect(rows(exercises)).toBe(exerciseLibrary.length + custom.length);
		// A retired exercise arrives retired, and still resolves for its old sets.
		const retired = custom.find((e) => e.id.endsWith('retired'))!;
		expect(retired.deletedAt).toBeInstanceOf(Date);
		expect(loadAthleteLog(db, hybrid)!.exercises.map((e) => e.id)).toContain(retired.id);
	});

	it('sets whose session or exercise is gone, inert but present', () => {
		importDriftBackup(db, fixture, { timeZone: zone });
		const orphans = db.select().from(sets).where(eq(sets.strengthSessionId, 'missing-session')).all();
		expect(orphans).toHaveLength(2);
		expect(db.select().from(sets).where(eq(sets.exerciseId, 'ghost-exercise')).all()).toHaveLength(1);
	});

	it('every field an imported session carries', () => {
		importDriftBackup(db, fixture, { timeZone: zone });
		const s = db.select().from(sessions).where(eq(sessions.id, `c-${hybrid}-import`)).get()!;
		expect(s).toMatchObject({
			userId: hybrid,
			sport: 'run',
			durationMin: 38,
			rpe: 6,
			srpe: 228,
			distanceMeters: 6400.5,
			source: 'healthkit',
			externalId: 'HK-0001',
			avgHeartRate: 146,
			minutesZ1: 4,
			minutesZ2: 9,
			minutesZ3: 14,
			minutesThreshold: 8,
			minutesSevere: 3,
			rpeEstimated: true,
			rpeSource: 'heartRate',
			environment: 'treadmill',
			sessionType: 'endurance',
			modality: null,
			deletedAt: null,
			notes: 'Imported — "quoted", with a comma'
		});
		expect(s.hrHistogram).toMatch(/^118:\d+,119:\d+,/);
		expect(s.startTime).toBeInstanceOf(Date);
	});

	it('a check-in on the day it was on the phone', () => {
		importDriftBackup(db, fixture, { timeZone: zone });
		const days = db
			.select({ day: wellnessEntries.day })
			.from(wellnessEntries)
			.where(eq(wellnessEntries.userId, hybrid))
			.all()
			.map((r) => r.day)
			.sort();
		const today = dayFromIso(meta.today);
		expect(days).toEqual([isoOfDay(today - 6), meta.today]);
	});

	it('a check-in a day early when told the wrong zone', () => {
		// Local midnight in the fixture's zone is still the evening before in Samoa.
		importDriftBackup(db, fixture, { timeZone: 'Pacific/Pago_Pago' });
		const latest = loadAthleteLog(db, hybrid)!.latestWellness!;
		expect(isoOfDay(latest.day)).toBe(isoOfDay(dayFromIso(meta.today) - 1));
	});
});

describe('importing again', () => {
	it('brings across what changed on the phone since', () => {
		importDriftBackup(db, fixture, { timeZone: zone });
		const before = loadAthleteLog(db, hybrid)!.sessions.length;
		const edited = `c-${hybrid}-import`;
		const removed = `c-${hybrid}-import-pace`;

		const later = backupWith((b) => {
			b.prepare('UPDATE sessions SET rpe = 9, srpe = 342, rpe_estimated = 0 WHERE id = ?').run(edited);
			b.prepare('UPDATE sessions SET deleted_at = updated_at + 60 WHERE id = ?').run(removed);
		});
		importDriftBackup(db, later, { timeZone: zone });

		const row = db.select().from(sessions).where(eq(sessions.id, edited)).get()!;
		expect(row).toMatchObject({ rpe: 9, srpe: 342, rpeEstimated: false });
		// The deletion arrives as a tombstone: still a row, no longer in the log.
		expect(
			db.select().from(sessions).where(eq(sessions.id, removed)).get()!.deletedAt
		).toBeInstanceOf(Date);
		expect(loadAthleteLog(db, hybrid)!.sessions.length).toBe(before - 1);
	});

	it('leaves alone what was logged here', () => {
		importDriftBackup(db, fixture, { timeZone: zone });
		const stamp = new Date('2026-11-26T12:00:00Z');
		db.insert(sessions)
			.values({
				id: 'logged-on-the-web',
				userId: hybrid,
				sport: 'run',
				startTime: stamp,
				durationMin: 30,
				rpe: 5,
				srpe: 150,
				createdAt: stamp,
				updatedAt: stamp
			})
			.run();
		importDriftBackup(db, fixture, { timeZone: zone });
		expect(db.select().from(sessions).where(eq(sessions.id, 'logged-on-the-web')).get()).toBeDefined();
	});

	it('keeps the zone an athlete already has', () => {
		importDriftBackup(db, fixture, { timeZone: zone });
		importDriftBackup(db, fixture, { timeZone: 'Asia/Tokyo' });
		expect(db.select().from(users).where(eq(users.id, hybrid)).get()!.timeZone).toBe(zone);
	});
});
