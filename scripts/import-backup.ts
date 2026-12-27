// Imports a backup exported by the Flutter app into this app's database.
//
//   npm run import:backup -- <backup.sqlite> [--tz America/Denver] [--db data/trimodal.sqlite]
//
// --tz is the zone the phone was in; it defaults to this machine's. Safe to
// run again with a newer backup of the same phone.

import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isoOfDay, systemTimeZone } from '../src/lib/core/days.ts';
import { deriveForAthlete } from '../src/lib/server/athlete-log.ts';
import { closeDatabase, defaultDatabasePath, openDatabase } from '../src/lib/server/db/client.ts';
import { BackupImportError, importDriftBackup } from '../src/lib/server/import/drift-backup.ts';

const { values, positionals } = parseArgs({
	allowPositionals: true,
	options: { tz: { type: 'string' }, db: { type: 'string' } }
});
const backupPath = positionals[0];
if (!backupPath) {
	console.error('Usage: npm run import:backup -- <backup.sqlite> [--tz <zone>] [--db <path>]');
	process.exit(2);
}
const timeZone = values.tz ?? systemTimeZone();
const dbPath = values.db ? resolve(values.db) : defaultDatabasePath();

const db = openDatabase(dbPath);
try {
	const report = importDriftBackup(db, resolve(backupPath), { timeZone });
	console.log(`Imported ${resolve(backupPath)} (schema ${report.schemaVersion})`);
	console.log(`  into ${dbPath}, counting days in ${timeZone}\n`);
	for (const [table, r] of Object.entries(report.rows)) {
		const note = r.note ? `  (${r.note})` : '';
		console.log(`  ${table.padEnd(18)} ${String(r.imported).padStart(6)} of ${r.inBackup}${note}`);
	}
	for (const warning of report.warnings) console.log(`\n  Warning: ${warning}`);

	const now = Date.now();
	for (const userId of report.users) {
		const d = deriveForAthlete(db, userId, now);
		if (!d) continue;
		const last = d.loadSeries.at(-1);
		console.log(`\nAthlete ${userId}, as of ${isoOfDay(d.today)}:`);
		if (!d.forecast.hasData) {
			console.log('  No sessions yet.');
			continue;
		}
		console.log(`  ${d.regionDeposits.length} sessions over ${d.loadSeries.length} days`);
		if (last) {
			console.log(
				`  Fitness ${last.ctl.toFixed(1)}  Fatigue ${last.atl.toFixed(1)}  Form ${last.tsb.toFixed(1)}`
			);
		}
		console.log(`  ${d.forecast.headline}`);
	}
} catch (error) {
	if (error instanceof BackupImportError) {
		console.error(`Import failed, nothing was written: ${error.message}`);
		process.exitCode = 1;
	} else {
		throw error;
	}
} finally {
	closeDatabase(db);
}
