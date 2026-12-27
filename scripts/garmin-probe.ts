// Asks the real Garmin for one small sample of everything the sync reads, and
// saves the answers exactly as they came, so the readers in
// `src/lib/core/garmin/parse.ts` can be checked against a real account.
//
//   npm run garmin:probe
//
// Needs the key saved first (Settings > Garmin in the app, or the
// GARMIN_PERSONAL_API_KEY variable). About fifteen requests, one a second.
// The answers go to data/garmin/probe/, which is git-ignored: they are
// personal health data and stay on this machine. Nothing is written to the
// database.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { classifyGarminActivity } from '../src/lib/core/garmin/activity-types.ts';
import {
	parseActivity,
	parseActivityTypes,
	parseDailySummaries,
	parseHrZones,
	parseHrvSummaries,
	parseSleepSummaries,
	parseVo2Max,
	parseWeights
} from '../src/lib/core/garmin/parse.ts';
import { defaultDatabasePath } from '../src/lib/server/db/client.ts';
import { GarminClient, GarminError } from '../src/lib/server/garmin/client.ts';
import { readGarminKey } from '../src/lib/server/garmin/key.ts';

const stored = readGarminKey();
if (!stored) {
	console.error('No Garmin key is saved. Save one in the app (Settings > Garmin) and run this again.');
	process.exit(1);
}

const out = resolve(dirname(defaultDatabasePath()), 'garmin/probe');
mkdirSync(out, { recursive: true });
const client = new GarminClient({ key: () => stored.key });

const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
const today = iso(0);

/** Fetches one thing, saves it, and says what came back. Returns the answer, or null. */
async function probe(name: string, path: string, query: Record<string, string | number | boolean> = {}) {
	try {
		const answer = await client.get(path, query);
		writeFileSync(resolve(out, `${name}.json`), JSON.stringify(answer, null, 1));
		const shape = Array.isArray(answer)
			? `${answer.length} entries`
			: answer && typeof answer === 'object'
				? `keys: ${Object.keys(answer).slice(0, 12).join(', ')}`
				: String(answer);
		console.log(`ok       ${name.padEnd(18)} ${shape}`);
		return answer;
	} catch (e) {
		if (e instanceof GarminError && (e.failure === 'refused' || e.failure === 'server')) {
			console.log(`REFUSED  ${name.padEnd(18)} ${e.message}`);
			return null;
		}
		throw e;
	}
}

try {
	await probe('profile-settings', '/userprofile-service/userprofile/settings');
	const types = parseActivityTypes(await probe('activity-types', '/activity-service/activity/activityTypes/simple'));
	const zones = parseHrZones(await probe('hr-zones', '/biometric-service/heartRateZones/v2'));
	const search = await probe('activities', '/activitylist-service/activities/search/activities', {
		start: 0,
		limit: 40,
		startDate: iso(60),
		endDate: iso(-1),
		sortBy: 'startLocal',
		sortOrder: 'asc',
		excludeChildren: false
	});
	const raw = Array.isArray(search) ? search : [];
	const activities = raw.flatMap((a) => parseActivity(a) ?? []);
	if (activities.length > 0) {
		await probe('activity-detail', `/activity-service/activity/${activities.at(-1)!.activityId}`);
	}
	const summaries = parseDailySummaries(
		await probe('daily-summaries', '/usersummary-service/v2/dailysummaries', { startDate: iso(7), endDate: today })
	);
	const hrv = parseHrvSummaries(await probe('hrv', `/hrv-service/hrv/daily/${iso(7)}/${today}`));
	const sleep = parseSleepSummaries(
		await probe('sleep', '/sleep-service/sleep/dailySleepSummariesByDate', { startDate: iso(7), endDate: today })
	);
	const vo2 = parseVo2Max(await probe('vo2max', `/metrics-service/metrics/maxmet/daily/${iso(28)}/${today}`));
	const weights = parseWeights(await probe('weight', `/weight-service/weight/all/${iso(60)}/${today}`));
	// How long a range Garmin takes where its document names no cap.
	await probe('hrv-180-days', `/hrv-service/hrv/daily/${iso(180)}/${today}`);
	await probe('vo2max-365-days', `/metrics-service/metrics/maxmet/daily/${iso(365)}/${today}`);

	console.log('\nWhat the readers made of it');
	console.log(`  activities read: ${activities.length} of ${raw.length} returned`);
	const kinds = new Map<string, number>();
	for (const a of activities) {
		const parent = a.typeKey ? (types.get(a.typeKey.toLowerCase()) ?? null) : null;
		const kind = classifyGarminActivity(a.typeKey, parent);
		const verdict =
			kind.kind === 'cardio' ? `${kind.sport}${kind.modality ? `/${kind.modality}` : ''}` : kind.kind === 'skip' ? `SKIPPED (${kind.reason})` : 'strength (paired, never imported)';
		const label = `${a.typeKey ?? 'no type'} [parent ${parent ?? 'none'}] -> ${verdict}`;
		kinds.set(label, (kinds.get(label) ?? 0) + 1);
	}
	for (const [label, n] of kinds) console.log(`    ${n} x ${label}`);
	const ratios = activities.map((a) => a.elapsedSec / a.timerSec);
	if (ratios.length > 0) {
		console.log(`  elapsed/timer ratio: ${Math.min(...ratios).toFixed(2)} to ${Math.max(...ratios).toFixed(2)} (near 1 means both are seconds)`);
		console.log(`  with heart rate: ${activities.filter((a) => a.avgHr !== null).length}, with zone seconds: ${activities.filter((a) => a.zoneSec !== null).length}`);
	}
	console.log(`  watch anchors: resting ${zones?.restingHr ?? 'none'}, max ${zones?.maxHr ?? 'none'}`);
	const have = (days: Map<string, object>, field: string) =>
		[...days.values()].filter((d) => (d as Record<string, unknown>)[field] != null).length;
	console.log(`  resting HR on ${have(summaries, 'restingHr')} of ${summaries.size} days; calories on ${have(summaries, 'kcalTotal')}; Body Battery on ${have(summaries, 'bodyBatteryHigh')}`);
	console.log(`  HRV on ${have(hrv, 'hrvLastNight')} of ${hrv.size} days, with a baseline on ${have(hrv, 'hrvBalancedLow')}`);
	console.log(`  sleep on ${sleep.size} days, with a score on ${have(sleep, 'sleepScore')}`);
	console.log(`  VO2 max on ${vo2.size} days; weigh-ins: ${weights.length}`);
	console.log(`\n${client.requests} requests. Raw answers are in ${out}`);
} catch (e) {
	console.error(e instanceof GarminError ? `Stopped: ${e.message}` : e);
	process.exit(1);
}
