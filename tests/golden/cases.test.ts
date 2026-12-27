// The pure functions, call for call, against the Flutter app's own answers.
//
// cases.json is written by the oracle (oracle/run.mjs): each entry is one call
// of one function in the Dart code, with its inputs and what it returned. Every
// function here must return the same thing for the same inputs.

import { describe, expect, it } from 'vitest';
import {
	decodeHrHistogram,
	decodeTrainedSports,
	decodeTrainedSportsOrAll,
	encodeHrHistogram,
	encodeTrainedSports
} from '../../src/lib/core/codecs.ts';
import {
	exerciseAliases,
	exerciseAssistedFraction,
	exerciseBodyweightFraction,
	exerciseLibrary,
	exerciseLoadEquivalence,
	exerciseRegionOverride,
	libraryExercise
} from '../../src/lib/core/data/exercise-library.ts';
import { dayFromIso, isoOfDay } from '../../src/lib/core/days.ts';
import {
	FORECAST_DISCLAIMER,
	buildForecast
} from '../../src/lib/core/load/interference-forecast.ts';
import * as LoadMath from '../../src/lib/core/load/load-math.ts';
import * as Regions from '../../src/lib/core/load/modality-regions.ts';
import * as MuscleDose from '../../src/lib/core/load/muscle-dose.ts';
import * as Pace from '../../src/lib/core/load/pace-effort.ts';
import * as Search from '../../src/lib/core/strength/exercise-search.ts';
import * as LiftHistory from '../../src/lib/core/strength/lift-history.ts';
import * as Plates from '../../src/lib/core/strength/plate-math.ts';
import { estimateSessionRpe } from '../../src/lib/core/strength/session-rpe.ts';
import * as Volume from '../../src/lib/core/strength/session-volume.ts';
import { creditFor } from '../../src/lib/core/strength/weekly-volume.ts';
import { differences, forecastJson, readGolden, zonesJson } from './support.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Input = any;

const numericKeys = (m: ReadonlyMap<number, number>) =>
	Object.fromEntries([...m].sort((a, b) => a[0] - b[0]).map(([k, v]) => [String(k), v]));

const implementations: Record<string, (i: Input) => unknown> = {
	estimatedRpe: (i) => LoadMath.estimatedRpe(i),
	zoneForHeartRate: (i) => LoadMath.zoneForHeartRate(i.bpm, i),
	zoneBandBpm: (i) => LoadMath.zoneBandBpm(i.zone, i),
	defaultZone: (i) => LoadMath.defaultZone(i.rpe),
	formZone: (i) => LoadMath.formZone(i.tsb, i.ctl),
	acwrZone: (i) => LoadMath.acwrZone(i.acwr),
	brzycki1rm: (i) => LoadMath.brzycki1rm(i.weight, i.reps),
	maxHrForAge: (i) => LoadMath.maxHrForAge(i.birthYear, i.currentYear),
	usableHrAnchors: (i) => LoadMath.usableHrAnchors(i),
	baselineDailyLoad: (i) => LoadMath.baselineDailyLoad(i),
	baselineRegionLoad: (i) => LoadMath.baselineRegionLoad(i),
	regionFatigue: (i) => LoadMath.regionFatigue(i),
	systemicReadiness: (i) => LoadMath.systemicReadiness(i),
	regionVolume: (i) => LoadMath.regionVolume(i),
	wellnessScore: (i) => LoadMath.wellnessScore(i),
	monotony: (i) => LoadMath.monotony(i.loads),
	strain: (i) => LoadMath.strain(i.loads),
	rampRatePercent: (i) => LoadMath.rampRatePercent(i.previous, i.current),
	startOfWeek: (i) => isoOfDay(LoadMath.startOfWeek(dayFromIso(i.day), i.firstDayOfWeek)),
	heartRateSeries: (i) => {
		const histogram = LoadMath.hrHistogram(i.samples, i);
		const encoded = encodeHrHistogram(histogram);
		return {
			histogram: numericKeys(histogram),
			average: LoadMath.averageFromHistogram(histogram),
			zones: zonesJson(LoadMath.zonesFromHistogram(histogram, i)),
			timeInZone: zonesJson(LoadMath.timeInZone(i.samples, i)),
			encoded,
			decoded: numericKeys(decodeHrHistogram(encoded))
		};
	},
	decodeHrHistogram: (i) => [...decodeHrHistogram(i.encoded)],
	decodeTrainedSports: (i) => {
		const sports = decodeTrainedSports(i.raw);
		return sports ? [...sports] : null;
	},
	decodeTrainedSportsOrAll: (i) => [...decodeTrainedSportsOrAll(i.raw)],
	encodeTrainedSports: (i) => encodeTrainedSports(new Set(i.sports)),

	regionsReachableBy: (i) => {
		const reachable = Regions.regionsReachableBy(i.sports);
		return Regions.REGIONS.filter((r) => reachable.has(r));
	},
	decompose: (i) => Regions.decompose(i.modality, i.srpe),
	forSession: (i) => Regions.forSession(i.sport, i.modality),
	atlAlphaFor: (i) => Regions.atlAlphaFor(i.region),
	strengthProfileFor: (i) => Regions.strengthProfileFor(i.region, i.loadingType),
	profileForFocus: (i) => Regions.profileForFocus(i.focus),
	effortWeightFor: (i) => Regions.effortWeightFor(i.setType),
	breakdownForStrengthSession: (i) =>
		Regions.breakdownForStrengthSession(
			i,
			i.withLookups
				? {
						profileOverride: exerciseRegionOverride,
						bodyweightFractionFor: exerciseBodyweightFraction,
						loadEquivalenceFor: exerciseLoadEquivalence,
						assistedFractionFor: exerciseAssistedFraction,
						isBodyweightFor: (id) => libraryExercise(id)?.category === 'bodyweight',
						bodyweightKg: i.bodyweightKg
					}
				: {}
		),

	steadyStateFactor: (i) => MuscleDose.steadyStateFactor(i.region),
	decay: (i) => MuscleDose.decay(i.region, i.daysAgo),
	usualResidual: (i) => MuscleDose.usualResidual(i.region, i.usualDaily),
	effortFactor: (i) => MuscleDose.effortFactor(i.rpe, i.setType),
	intensityFactor: (i) => MuscleDose.intensityFactor(i),
	bandFor: (i) => MuscleDose.bandFor(i),
	setDose: (i) =>
		MuscleDose.setDose({ ...i, day: 0 }, i.withOverride ? exerciseRegionOverride : undefined),
	withPriorBests: (i) => {
		const stamped = MuscleDose.withPriorBests(
			i.sets.map((s: Input) => ({ ...s, day: dayFromIso(s.day) })),
			new Set(i.excludeIds)
		);
		return Object.fromEntries(
			stamped.map((s) => [`${s.exerciseId}|${isoOfDay(s.day)}`, s.priorBestE1rm])
		);
	},
	loadDose: (i) => MuscleDose.loadDose(i.load),
	creditFor: (i) => creditFor(i.profile),

	paceIsMeaningfulFor: (i) => Pace.paceIsMeaningfulFor(i.sport),
	speedMps: (i) => Pace.speedMps(i),
	paceReferenceSpeed: (i) => Pace.paceReferenceSpeed(i.speeds),
	estimatedRpeFromPace: (i) => Pace.estimatedRpeFromPace(i),
	costModalityForRun: (i) => Pace.costModalityForRun(i),

	buildForecast: (i) =>
		forecastJson(
			buildForecast(i.fatigue, { hasTraining: i.hasTraining, tracked: i.tracked ?? undefined })
		),
	disclaimer: () => FORECAST_DISCLAIMER,

	solvePlates: (i) => Plates.solvePlates(i),
	sanitizePlates: (i) => Plates.sanitizePlates(i.plates),
	encodePlates: (i) => Plates.encodePlates(i.plates),
	decodePlates: (i) => Plates.decodePlates(i.encoded),

	normaliseForSearch: (i) => Search.normaliseForSearch(i.s),
	matchScore: (i) => Search.matchScore(i.name, i.query, i),
	exerciseRegionLabel: (i) => Search.exerciseRegionLabel(i.region),
	rankExercises: (i) =>
		Search.rankExercises(
			exerciseLibrary,
			i.query,
			i.full
				? {
						nameOf: (e) => e.name,
						lastUsedOf: (e) => (Object.hasOwn(i.lastUsed, e.id) ? i.lastUsed[e.id] : null),
						aliasesOf: (e) => exerciseAliases(e.id) ?? [],
						groupOf: (e) => Search.exerciseRegionLabel(e.region)
					}
				: { nameOf: (e) => e.name }
		).map((e) => e.id),

	lastPerformedByExercise: (i) =>
		Object.fromEntries(
			LiftHistory.lastPerformedByExercise({
				sets: i.sets,
				sessionStarts: new Map(Object.entries<number>(i.sessionStarts))
			})
		),
	liftHistory: (i) => {
		const history = LiftHistory.forExercise({
			sets: i.sets.map((s: Input) => ({ ...s })),
			sessionStarts: new Map(Object.entries<number>(i.sessionStarts)),
			exerciseId: i.exerciseId
		});
		const out: Record<string, unknown> = {
			history,
			last: LiftHistory.lastPerformance(history)
		};
		for (const isBodyweight of [false, true]) {
			out[`records.${isBodyweight}`] = LiftHistory.records(history, { isBodyweight });
			out[`repMaxes.${isBodyweight}`] = [...LiftHistory.repMaxes(history, { isBodyweight })].map(
				([key, record]) => ({ key, ...record })
			);
			out[`e1rmSeries.${isBodyweight}`] = LiftHistory.e1rmSeries(history, { isBodyweight });
		}
		return out;
	},
	isWorkingSet: (i) => LiftHistory.isWorkingSet(i.type),

	estimateSessionRpe: (i) =>
		estimateSessionRpe(i.sets, (id) =>
			Object.hasOwn(i.bestE1rmKg, id) ? i.bestE1rmKg[id] : undefined
		),

	kgMoved: (i) => Volume.kgMoved(i.set, i.bodyweightKg),
	totalKgMoved: (i) => Volume.totalKgMoved(i.sets, i.bodyweightKg),
	impossibleBelowMinutes: (i) => Volume.impossibleBelowMinutes(i.sets),
	suggestedMinutes: (i) => Volume.suggestedMinutes(i.workingSets),
	doubtfulBelowMinutes: (i) => Volume.doubtfulBelowMinutes(i.workingSets),
	formatVolume: (i) => Volume.formatVolume(i.kg, i)
};

interface Case {
	fn: string;
	in: Input;
	out: unknown;
}

const byFunction = new Map<string, Case[]>();
for (const c of readGolden<Case[]>('cases.json')) {
	const list = byFunction.get(c.fn);
	if (list) list.push(c);
	else byFunction.set(c.fn, [c]);
}

describe('pure functions match the Flutter app call for call', () => {
	it('covers every function the oracle exercised', () => {
		expect([...byFunction.keys()].filter((fn) => !(fn in implementations))).toEqual([]);
	});

	it.each([...byFunction].map(([fn, cases]) => [fn, cases.length, cases] as const))(
		'%s (%i cases)',
		(fn, _count, cases) => {
			const run = implementations[fn];
			const failures: string[] = [];
			for (const c of cases) {
				const diff = differences(c.out, run(c.in), 3);
				if (diff.length > 0) {
					failures.push(`${JSON.stringify(c.in).slice(0, 300)}\n    ${diff.join('\n    ')}`);
					if (failures.length >= 5) break;
				}
			}
			expect(failures).toEqual([]);
		}
	);
});
