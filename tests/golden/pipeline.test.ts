// End to end against the Flutter app: import the database it wrote, derive
// everything, and require the numbers its own providers produced.
//
// fixture.sqlite and golden.json come from one oracle run (oracle/run.mjs).
// The fixture holds five synthetic athletes chosen to reach the branches that
// matter: a four-month hybrid athlete with one of everything the store can
// hold, a novice nine days in, an athlete with a profile and no sessions, one
// who stopped five weeks ago, and a runner who runs every day.
//
// If the oracle was also run against a real backup (`node oracle/run.mjs
// --backup <file>`), that is checked the same way; those files are not
// committed.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { count } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { derive } from '../../src/lib/core/pipeline.ts';
import { loadAthleteLog } from '../../src/lib/server/athlete-log.ts';
import { closeDatabase, openDatabase, type AppDb } from '../../src/lib/server/db/client.ts';
import {
	exerciseBars,
	exercises,
	routineItems,
	routines,
	sessions,
	sets,
	strengthSessions,
	wellnessEntries
} from '../../src/lib/server/db/schema.ts';
import { importDriftBackup, type ImportReport } from '../../src/lib/server/import/drift-backup.ts';
import { derivedJson, differences, goldenDir, readGolden } from './support.ts';

interface Golden {
	meta: {
		nowMs: number;
		today: string;
		timeZone: string;
		schemaVersion: number;
		tableCounts?: Record<string, number>;
	};
	users: ({
		uid: string;
		counts: { sessions: number; strengthSessions: number; sets: number };
	} & Record<string, unknown>)[];
}

function suite(name: string, backupFile: string, goldenFile: string) {
	describe(name, () => {
		const golden = readGolden<Golden>(goldenFile);
		let db: AppDb;
		let report: ImportReport;

		beforeAll(() => {
			db = openDatabase(':memory:');
			report = importDriftBackup(db, join(goldenDir, backupFile), {
				timeZone: golden.meta.timeZone
			});
		});
		afterAll(() => closeDatabase(db));
		const rows = (table: SQLiteTable) => db.select({ n: count() }).from(table).get()!.n;

		it('reads every row the backup holds', () => {
			const counts = golden.meta.tableCounts;
			if (counts) {
				for (const [table, n] of Object.entries(counts)) {
					expect(report.rows[table]?.inBackup, table).toBe(n);
				}
			}
			// Everything but built-in exercises is carried over row for row.
			for (const table of ['sessions', 'strength_sessions', 'sets', 'routines', 'routine_items']) {
				expect(report.rows[table].imported, table).toBe(report.rows[table].inBackup);
			}
			expect(rows(sessions)).toBe(report.rows.sessions.inBackup);
			expect(rows(strengthSessions)).toBe(report.rows.strength_sessions.inBackup);
			expect(rows(sets)).toBe(report.rows.sets.inBackup);
			expect(rows(routines)).toBe(report.rows.routines.inBackup);
			expect(rows(routineItems)).toBe(report.rows.routine_items.inBackup);
			expect(rows(exerciseBars)).toBe(report.rows.exercise_bars.inBackup);
			expect(rows(wellnessEntries)).toBe(report.rows.wellness_entries.imported);
			expect(report.users).toEqual(expect.arrayContaining(golden.users.map((u) => u.uid)));
		});

		it('importing the same backup again changes nothing', () => {
			const before = {
				sessions: rows(sessions),
				sets: rows(sets),
				exercises: rows(exercises)
			};
			const again = importDriftBackup(db, join(goldenDir, backupFile), {
				timeZone: golden.meta.timeZone
			});
			expect(again.rows).toEqual(report.rows);
			expect({
				sessions: rows(sessions),
				sets: rows(sets),
				exercises: rows(exercises)
			}).toEqual(before);
		});

		it.each(golden.users.map((u) => [u.uid, u] as const))(
			'%s derives what the Flutter app derived',
			(uid, expected) => {
				const log = loadAthleteLog(db, uid);
				expect(log, `athlete ${uid} was imported`).not.toBeNull();
				expect({
					sessions: log!.sessions.length,
					strengthSessions: log!.strengthSessions.length,
					sets: log!.sets.length
				}).toEqual(expected.counts);

				const { uid: _uid, counts: _counts, ...expectedDerived } = expected;
				// Without the ordinary-week floor, which the Flutter app does not have:
				// this checks the port, and the floor has tests of its own.
				const actual = derivedJson(derive(log!, golden.meta.nowMs, { ordinaryWeekFloor: false }));
				expect(differences(expectedDerived, actual)).toEqual([]);
			}
		);
	});
}

suite('synthetic fixture', 'fixture.sqlite', 'golden.json');

if (existsSync(join(goldenDir, 'real', 'golden.real.json'))) {
	suite('real backup', join('real', 'real.sqlite'), join('real', 'golden.real.json'));
}
