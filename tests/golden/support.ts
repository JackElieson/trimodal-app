// Shared by the golden tests: reading the Flutter oracle's outputs, comparing
// against them, and putting this app's results in the oracle's JSON shape.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isoOfDay } from '../../src/lib/core/days.ts';
import { INTENSITY_ZONES, type IntensityZone } from '../../src/lib/core/enums.ts';
import {
	flagged,
	quiet,
	type InterferenceForecast
} from '../../src/lib/core/load/interference-forecast.ts';
import type { DailyLoadPoint, LoadMetricsPoint } from '../../src/lib/core/load/load-math.ts';
import { REGIONS } from '../../src/lib/core/load/modality-regions.ts';
import type { Derived } from '../../src/lib/core/pipeline.ts';

export const goldenDir = dirname(fileURLToPath(import.meta.url));

export function readGolden<T>(...path: string[]): T {
	return JSON.parse(readFileSync(join(goldenDir, ...path), 'utf8')) as T;
}

/**
 * Every place `actual` differs from `expected`, as readable paths. Numbers
 * match within a relative 1e-9: the two runtimes agree on IEEE arithmetic but
 * not always on the last bit of `pow`, or on the order a day's deposits are
 * summed in. A missing value and null are the same thing.
 */
export function differences(expected: unknown, actual: unknown, limit = 12): string[] {
	const out: string[] = [];
	walk(expected, actual, '$', out, limit);
	return out;
}

function walk(expected: unknown, actual: unknown, path: string, out: string[], limit: number): void {
	if (out.length >= limit) return;
	if (expected === undefined) expected = null;
	if (actual === undefined) actual = null;
	if (typeof expected === 'number' && typeof actual === 'number') {
		const tolerance = 1e-9 * Math.max(1, Math.abs(expected), Math.abs(actual));
		if (!(Math.abs(expected - actual) <= tolerance)) {
			out.push(`${path}: expected ${expected}, got ${actual}`);
		}
		return;
	}
	if (
		expected === null ||
		actual === null ||
		typeof expected !== 'object' ||
		typeof actual !== 'object'
	) {
		if (expected !== actual) {
			out.push(`${path}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
		}
		return;
	}
	if (Array.isArray(expected) || Array.isArray(actual)) {
		if (!Array.isArray(expected) || !Array.isArray(actual)) {
			out.push(`${path}: one side is a list and the other is not`);
			return;
		}
		if (expected.length !== actual.length) {
			out.push(`${path}: expected ${expected.length} items, got ${actual.length}`);
			return;
		}
		for (let i = 0; i < expected.length; i++) {
			walk(expected[i], actual[i], `${path}[${i}]`, out, limit);
		}
		return;
	}
	const e = expected as Record<string, unknown>;
	const a = actual as Record<string, unknown>;
	const keys = new Set([...Object.keys(e), ...Object.keys(a)]);
	for (const key of [...keys].sort()) {
		if (!(key in e)) out.push(`${path}.${key}: not expected, got ${JSON.stringify(a[key])}`);
		else if (!(key in a)) out.push(`${path}.${key}: expected ${JSON.stringify(e[key])}, missing`);
		else walk(e[key], a[key], `${path}.${key}`, out, limit);
	}
}

export const dailyJson = (points: readonly DailyLoadPoint[]) =>
	points.map((p) => ({ day: isoOfDay(p.day), load: p.load }));

export const seriesJson = (points: readonly LoadMetricsPoint[]) =>
	points.map((p) => ({
		day: isoOfDay(p.day),
		load: p.load,
		ctl: p.ctl,
		atl: p.atl,
		tsb: p.tsb,
		acwr: p.acwr,
		acwrReliable: p.acwrReliable
	}));

export const forecastJson = (f: InterferenceForecast) => ({
	hasData: f.hasData,
	overall: f.overall,
	headline: f.headline,
	regions: f.regions,
	tracked: REGIONS.filter((r) => f.tracked.has(r)),
	flagged: flagged(f).map((r) => r.region),
	quiet: quiet(f).map((r) => r.region)
});

export const zonesJson = (zones: ReadonlyMap<IntensityZone, number>) =>
	Object.fromEntries(INTENSITY_ZONES.filter((z) => zones.has(z)).map((z) => [z, zones.get(z)]));

const mapValues = <V, R>(record: Record<string, V> | null, fn: (v: V) => R): Record<string, R> =>
	Object.fromEntries(Object.entries(record ?? {}).map(([k, v]) => [k, fn(v)]));

/** One athlete's derived metrics, in the shape the oracle wrote them. */
export function derivedJson(d: Derived) {
	return {
		loadSeries: seriesJson(d.loadSeries),
		weeklyLoads: d.weeklyLoads.map((w) => ({ ...w, weekStart: isoOfDay(w.weekStart) })),
		perSportSeries: mapValues(d.perSportSeries as Record<string, LoadMetricsPoint[]>, seriesJson),
		disciplineStatus: d.disciplineStatus,
		wellnessScore: d.wellnessScore,
		systemicReadiness: d.systemicReadiness,
		trainedSports: [...d.trainedSports],
		depositCount: d.regionDeposits.length,
		regionDailyLoad: mapValues(d.regionDailyLoad, dailyJson),
		baselineRegionLoad: d.baselineRegionLoad,
		regionalLoadSeries: mapValues(d.regionalLoadSeries, seriesJson),
		regionVolume: d.regionVolume,
		doseSetCount: d.doseSets.length,
		regionDailyDose: mapValues(d.regionDailyDose, dailyJson),
		regionDose: d.regionDose,
		regionUsualDose: d.regionUsualDose,
		regionFatigue: d.regionFatigue,
		weeklySetsByRegion: d.weeklySetsByRegion,
		trackedRegions: REGIONS.filter((r) => d.trackedRegions.has(r)),
		forecast: forecastJson(d.forecast)
	};
}
