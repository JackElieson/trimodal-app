// From an athlete's logged rows to everything the app shows about them.
//
// This is the composition the Flutter app did in its Riverpod providers
// (`lib/core/providers.dart`), written as one pure function: rows in, derived
// metrics out, with the clock and the time zone passed in. Nothing here is
// ever stored; it is recomputed from the log.
//
// The golden tests hold this to the Flutter app's own output for the same
// database, so a change here that moves a number is a change to the model.

import { decodeTrainedSportsOrAll } from './codecs.ts';
import {
	assistedExerciseIds,
	exerciseAssistedFraction,
	exerciseBodyweightFraction,
	exerciseLoadEquivalence,
	exerciseRegionOverride
} from './data/exercise-library.ts';
import { dayOfInstant, type Day } from './days.ts';
import {
	SPORTS,
	type ExerciseCategory,
	type LoadingType,
	type SetType,
	type Sport,
	type StrengthFocus
} from './enums.ts';
import { LoadConstants } from './load/constants.ts';
import { buildForecast, type InterferenceForecast } from './load/interference-forecast.ts';
import * as LoadMath from './load/load-math.ts';
import type {
	AcwrZone,
	DailyLoadPoint,
	DatedRegionLoad,
	FormZone,
	LoadMetricsPoint,
	RegionFatigue,
	RegionVolume,
	TrainingStatus,
	WeeklyLoad
} from './load/load-math.ts';
import {
	REGIONS,
	breakdownForStrengthSession,
	decompose,
	forSession,
	regionsReachableBy,
	type Modality,
	type Region,
	type RegionLoad,
	type StrengthLookups
} from './load/modality-regions.ts';
import * as MuscleDose from './load/muscle-dose.ts';
import type { DoseSet, Muscle } from './load/muscle-dose.ts';
import { setsPerRegion } from './strength/weekly-volume.ts';

// ---- input: the rows, as plain values ---------------------------------------
// Instants are epoch milliseconds. Only LIVE rows belong here (no soft-deleted
// sessions or sets), except `exercises`, which must include the athlete's
// retired ones so already-logged sets still resolve.

export interface CardioSessionRow {
	sport: Sport;
	startMs: number;
	srpe: number;
	/** The pattern recorded at import, when finer than the sport. */
	modality: Modality | null;
}

export interface StrengthSessionRow {
	id: string;
	startMs: number;
	srpe: number;
	focus: StrengthFocus | null;
}

export interface SetRow {
	strengthSessionId: string;
	exerciseId: string;
	reps: number;
	weight: number;
	rpe: number | null;
	setType: SetType;
}

export interface ExerciseRow {
	id: string;
	region: Region;
	loadingType: LoadingType;
	category: ExerciseCategory;
}

export interface ProfileRow {
	weightKg: number | null;
	weekStart: number;
	baselineSessionsPerWeek: number | null;
	baselineMinutesPerSession: number | null;
	baselineRpe: number | null;
	modalities: string | null;
}

export interface WellnessRow {
	day: Day;
	sleep: number;
	soreness: number;
	mood: number;
	energy: number;
	motivation: number;
}

export interface AthleteLog {
	/** The IANA zone whose calendar this athlete's days are counted in. */
	timeZone: string;
	sessions: readonly CardioSessionRow[];
	strengthSessions: readonly StrengthSessionRow[];
	/** Every live set the athlete owns, across all sessions. */
	sets: readonly SetRow[];
	/** Built-ins plus the athlete's own, retired ones included. */
	exercises: readonly ExerciseRow[];
	profile: ProfileRow | null;
	/** The most recent check-in, if any. */
	latestWellness: WellnessRow | null;
}

// ---- output ------------------------------------------------------------------

export interface Derived {
	today: Day;
	/** CTL/ATL/TSB/ACWR for the whole athlete: cardio plus strength. */
	loadSeries: LoadMetricsPoint[];
	weeklyLoads: WeeklyLoad[];
	/** Per-discipline series, each zero-filled over the athlete's full history. */
	perSportSeries: Partial<Record<Sport, LoadMetricsPoint[]>>;
	disciplineStatus: Partial<Record<Sport, TrainingStatus>>;
	/** 0–1 from the latest check-in, or null when there is none or it is stale. */
	wellnessScore: number | null;
	systemicReadiness: TrainingStatus;
	trainedSports: Set<Sport>;
	/** Every session's per-region sRPE deposit. */
	regionDeposits: DatedRegionLoad[];
	/** Each region's zero-filled daily sRPE, or null with no sessions. */
	regionDailyLoad: Record<Region, DailyLoadPoint[]> | null;
	baselineRegionLoad: RegionLoad;
	/**
	 * Form's and the ramp's bands as they are shown: after the ordinary-week
	 * floor, with whether the floor is what set each. Null with no history. The
	 * ramp is `unknown` until its window is full.
	 */
	loadBands: { form: FormZone; formFloored: boolean; ramp: AcwrZone; rampFloored: boolean } | null;
	/** Whether the ordinary-week floor is what set the systemic region's band. */
	systemicFloored: boolean;
	/** Per-region CTL/ATL/TSB series, or null with no sessions. */
	regionalLoadSeries: Record<Region, LoadMetricsPoint[]> | null;
	regionVolume: Record<Region, RegionVolume>;
	doseSets: DoseSet[];
	/** Each muscle's zero-filled daily dose over the last six weeks. */
	regionDailyDose: Record<Muscle, DailyLoadPoint[]>;
	/** The dose still in each muscle today, in hard-set equivalents. */
	regionDose: Record<Muscle, number>;
	/** Each muscle's usual DAY, in hard-set equivalents. */
	regionUsualDose: Record<Muscle, number>;
	regionFatigue: Record<Region, RegionFatigue>;
	/** Hard sets per muscle over the trailing week. */
	weeklySetsByRegion: Partial<Record<Region, number>>;
	trackedRegions: Set<Region>;
	forecast: InterferenceForecast;
}

export interface DeriveOptions {
	/**
	 * Whether a week no bigger than an ordinary active one is kept from reading
	 * as a strain (`LoadConstants.ordinaryWeekLoad`). On unless said otherwise;
	 * off reproduces the Flutter app, which is how the port is checked.
	 */
	ordinaryWeekFloor?: boolean;
}

function lastOf<T>(list: readonly T[]): T {
	return list[list.length - 1];
}

/** Everything derived from an athlete's log, as of `nowMs`. */
export function derive(log: AthleteLog, nowMs: number, options: DeriveOptions = {}): Derived {
	const floorDaily = options.ordinaryWeekFloor === false ? 0 : LoadConstants.ordinaryWeekLoad / 7;
	const dayOf = (ms: number) => dayOfInstant(ms, log.timeZone);
	const today = dayOf(nowMs);
	const profile = log.profile;

	const cardio = log.sessions.map((s) => ({ ...s, day: dayOf(s.startMs) }));
	const strength = log.strengthSessions.map((s) => ({ ...s, day: dayOf(s.startMs) }));
	const hasAny = cardio.length > 0 || strength.length > 0;

	// ---- whole-athlete load ---------------------------------------------------
	// sRPE is the universal currency, so both kinds of session feed one series.
	const dailyBaseline = LoadMath.baselineDailyLoad({
		sessionsPerWeek: profile?.baselineSessionsPerWeek,
		minutesPerSession: profile?.baselineMinutesPerSession,
		typicalRpe: profile?.baselineRpe
	});
	let loadSeries: LoadMetricsPoint[] = [];
	if (hasAny) {
		const daily: DailyLoadPoint[] = [
			...cardio.map((s) => ({ day: s.day, load: s.srpe })),
			...strength.map((s) => ({ day: s.day, load: s.srpe }))
		];
		const filled = LoadMath.zeroFillDaily(daily, { to: today });
		// Fitness and Fatigue start at the same described baseline, so Form opens
		// at zero instead of handing a new athlete a fake taper.
		const seed = dailyBaseline ?? 0;
		loadSeries = LoadMath.computeSeries(filled, { initialCtl: seed, initialAtl: seed });
	}

	const weeklyLoads =
		loadSeries.length === 0
			? []
			: LoadMath.weeklyRollup(
					loadSeries.map((p) => ({ day: p.day, load: p.load })),
					{ firstDayOfWeek: profile?.weekStart ?? LoadConstants.defaultFirstDayOfWeek }
				);

	// ---- per discipline ---------------------------------------------------------
	// Zero-filled over the FULL history, so a neglected discipline visibly decays.
	const perSportSeries: Partial<Record<Sport, LoadMetricsPoint[]>> = {};
	const disciplineStatus: Partial<Record<Sport, TrainingStatus>> = {};
	if (hasAny) {
		let start = Infinity;
		for (const s of cardio) if (s.day < start) start = s.day;
		for (const s of strength) if (s.day < start) start = s.day;
		for (const sport of SPORTS) {
			const points: DailyLoadPoint[] = cardio
				.filter((s) => s.sport === sport)
				.map((s) => ({ day: s.day, load: s.srpe }));
			if (sport === 'strength') {
				for (const s of strength) points.push({ day: s.day, load: s.srpe });
			}
			if (points.length === 0) continue;
			const series = LoadMath.computeSeries(
				LoadMath.zeroFillDaily(points, { from: start, to: today })
			);
			perSportSeries[sport] = series;
			disciplineStatus[sport] = LoadMath.disciplineStatus(series);
		}
	}

	// ---- wellness and whole-athlete readiness -----------------------------------
	let wellnessScore: number | null = null;
	if (log.latestWellness) {
		const ageDays = today - log.latestWellness.day;
		if (ageDays <= LoadConstants.wellnessRecencyDays) {
			wellnessScore = LoadMath.wellnessScore(log.latestWellness);
		}
	}

	let systemicReadiness: TrainingStatus = 'noData';
	let loadBands: Derived['loadBands'] = null;
	if (loadSeries.length > 0) {
		const last = lastOf(loadSeries);
		const recent = loadSeries.length >= 7 ? loadSeries.slice(loadSeries.length - 7) : loadSeries;
		const acute = loadSeries.slice(-LoadConstants.acwrAcuteDays);
		const form = LoadMath.flooredFormZone({ tsb: last.tsb, ctl: last.ctl, floorDaily });
		const ramp = LoadMath.flooredAcwrZone({
			// ACWR counts only once it is reliable; a partial window misfires.
			acwr: last.acwrReliable ? last.acwr : null,
			acuteDaily: acute.reduce((sum, p) => sum + p.load, 0) / acute.length,
			floorDaily
		});
		loadBands = { form: form.zone, formFloored: form.floored, ramp: ramp.zone, rampFloored: ramp.floored };
		systemicReadiness = LoadMath.systemicReadiness({
			tsb: last.tsb,
			ctl: last.ctl,
			zones: { form: form.zone, ramp: ramp.zone },
			hasEnoughData: loadSeries.length >= LoadConstants.formReadyDays,
			acwr: last.acwrReliable ? last.acwr : null,
			wellnessScore,
			monotony: LoadMath.monotony(recent.map((p) => p.load))
		});
	}

	const trainedSports = decodeTrainedSportsOrAll(profile?.modalities);

	// ---- per-region sRPE deposits ----------------------------------------------
	// The one place a session becomes a modality, shared by the sRPE series and
	// the muscle dose so the two can never disagree about what a session was.
	const cardioDeposits: DatedRegionLoad[] = cardio.map((s) => ({
		day: s.day,
		load: decompose(forSession(s.sport, s.modality), s.srpe)
	}));

	const regionOf = new Map<string, Region>();
	const loadingOf = new Map<string, LoadingType>();
	const bodyweightIds = new Set<string>();
	for (const e of log.exercises) {
		regionOf.set(e.id, e.region);
		loadingOf.set(e.id, e.loadingType);
		if (e.category === 'bodyweight') bodyweightIds.add(e.id);
	}

	const setsBySession = new Map<string, SetRow[]>();
	for (const set of log.sets) {
		const list = setsBySession.get(set.strengthSessionId);
		if (list) list.push(set);
		else setsBySession.set(set.strengthSessionId, [set]);
	}

	const regionDeposits: DatedRegionLoad[] = [...cardioDeposits];
	if (strength.length > 0) {
		const lookups: StrengthLookups = {
			profileOverride: exerciseRegionOverride,
			bodyweightFractionFor: exerciseBodyweightFraction,
			loadEquivalenceFor: exerciseLoadEquivalence,
			assistedFractionFor: exerciseAssistedFraction,
			isBodyweightFor: (id) => bodyweightIds.has(id),
			// Today's bodyweight is applied to old sessions too: the effort proxy
			// only decides proportions within one session.
			bodyweightKg: profile?.weightKg ?? LoadConstants.defaultBodyweightKg
		};
		for (const s of strength) {
			const theseSets = setsBySession.get(s.id) ?? [];
			regionDeposits.push({
				day: s.day,
				load: breakdownForStrengthSession(
					{
						srpe: s.srpe,
						focus: s.focus,
						sets: theseSets.map((set) => ({
							exerciseId: set.exerciseId,
							// An exercise this athlete cannot resolve is whole-body.
							region: regionOf.get(set.exerciseId) ?? 'systemic',
							loadingType: loadingOf.get(set.exerciseId) ?? 'compound',
							setType: set.setType,
							reps: set.reps,
							weight: set.weight,
							rpe: set.rpe
						}))
					},
					lookups
				)
			});
		}
	}

	const regionDailyLoad =
		regionDeposits.length === 0 ? null : LoadMath.regionDailySeries(regionDeposits, { to: today });

	const baselineRegionLoad = LoadMath.baselineRegionLoad({ dailyBaseline, sports: trainedSports });

	// Only systemic starts from the described baseline. A muscle's colour is its
	// dose, so seeding its series would only claim history nobody logged.
	let regionalLoadSeries: Record<Region, LoadMetricsPoint[]> | null = null;
	if (regionDailyLoad) {
		regionalLoadSeries = {} as Record<Region, LoadMetricsPoint[]>;
		for (const region of REGIONS) {
			regionalLoadSeries[region] = LoadMath.computeRegionSeries(
				regionDailyLoad[region],
				region,
				region === 'systemic' ? (baselineRegionLoad.systemic ?? 0) : 0
			);
		}
	}

	const regionVolume = {} as Record<Region, RegionVolume>;
	for (const region of REGIONS) {
		const points = regionDailyLoad?.[region];
		regionVolume[region] = points
			? LoadMath.regionVolume({
					everTouched: points.some((p) => p.load > 0),
					sessionDaysInWindow: LoadMath.regionSessionDays(points)
				})
			: 'untouched';
	}

	// ---- muscle dose -------------------------------------------------------------
	// A set whose session is missing is dropped, not dated to now.
	const startDayOf = new Map<string, Day>(strength.map((s) => [s.id, s.day]));
	const datedSets = log.sets.flatMap((set) => {
		const day = startDayOf.get(set.strengthSessionId);
		return day == null ? [] : [{ set, day }];
	});

	// Lifts whose weight column is not the load get no prior best, so their
	// intensity reads exactly 1.
	const doseSets =
		log.sets.length === 0
			? []
			: MuscleDose.withPriorBests(
					datedSets.map(({ set, day }) => ({
						day,
						exerciseId: set.exerciseId,
						region: regionOf.get(set.exerciseId) ?? 'systemic',
						loadingType: loadingOf.get(set.exerciseId) ?? 'compound',
						setType: set.setType,
						reps: set.reps,
						weight: set.weight,
						rpe: set.rpe
					})),
					new Set([...bodyweightIds, ...assistedExerciseIds])
				);

	// Every session doses through exactly one door: its sets, or its deposit.
	const doseDeposits: DatedRegionLoad[] = [...cardioDeposits];
	let setsForDose: DoseSet[] = [];
	if (strength.length > 0) {
		setsForDose = doseSets;
		const logged = new Set(log.sets.map((s) => s.strengthSessionId));
		for (const s of strength) {
			if (logged.has(s.id)) continue;
			doseDeposits.push({
				day: s.day,
				load: breakdownForStrengthSession({ srpe: s.srpe, focus: s.focus, sets: [] })
			});
		}
	}
	const regionDailyDose = MuscleDose.dailyDose({
		sets: setsForDose,
		deposits: doseDeposits,
		from: today - (LoadConstants.doseHabitualDays - 1),
		to: today,
		profileOverride: exerciseRegionOverride
	});

	const regionDose = {} as Record<Muscle, number>;
	const regionUsualDose = {} as Record<Muscle, number>;
	for (const muscle of MuscleDose.MUSCLES) {
		regionDose[muscle] = MuscleDose.residual(regionDailyDose[muscle], muscle, { today });
		regionUsualDose[muscle] = MuscleDose.usualDailyDose(regionDailyDose[muscle], { today });
	}

	// ---- fatigue bands -----------------------------------------------------------
	// Two models, one ramp: a muscle on its dose against what it usually carries,
	// the systemic bar on its sRPE ratio.
	const regionFatigue = {} as Record<Region, RegionFatigue>;
	let systemicFloored = false;
	for (const region of REGIONS) {
		if (!regionalLoadSeries || !regionDailyLoad) {
			regionFatigue[region] = 'fresh';
			continue;
		}
		// "Recently" is read off the sRPE deposits for both models, so a set and a
		// run that landed in the same muscle agree on when.
		const own = regionDailyLoad[region];
		const recent = LoadMath.trainedRecently(own, today);
		if (region !== 'systemic') {
			regionFatigue[region] = MuscleDose.bandFor({
				residualHse: regionDose[region],
				trainedRecently: recent,
				usualHse: MuscleDose.usualResidual(region, regionUsualDose[region]),
				wellnessScore
			});
			continue;
		}
		const points = regionalLoadSeries[region];
		if (points.length === 0) {
			regionFatigue[region] = 'fresh';
			continue;
		}
		const last = lastOf(points);
		const reading = {
			// Today's fitness minus today's fatigue, not the stored `tsb`: the map
			// answers "what did I just do", and the lagged value has not looked yet.
			tsb: last.ctl - last.atl,
			ctl: last.ctl,
			trainedRecently: recent,
			historyEstablished: LoadMath.regionHistoryEstablished({
				firstDeposit: LoadMath.regionDepositBounds(own).first,
				today
			}),
			wellnessScore
		};
		// The floor as this region sees it: its share of an ordinary week spread
		// over the athlete's sports, the same way the described baseline is.
		const regionFloor =
			LoadMath.baselineRegionLoad({ dailyBaseline: floorDaily, sports: trainedSports })[region] ?? 0;
		regionFatigue[region] = LoadMath.regionFatigue({ ...reading, floorDaily: regionFloor });
		systemicFloored = regionFatigue[region] !== LoadMath.regionFatigue(reading);
	}

	const weeklySetsByRegion =
		log.sets.length === 0
			? {}
			: setsPerRegion(
					datedSets.map(({ set, day }) => ({
						day,
						exerciseId: set.exerciseId,
						region: regionOf.get(set.exerciseId) ?? 'systemic',
						loadingType: loadingOf.get(set.exerciseId) ?? 'compound',
						setType: set.setType
					})),
					{ today, profileOverride: exerciseRegionOverride }
				);

	// What the athlete said they train, unioned with what they have actually
	// loaded: intent never gets to contradict the log.
	const trackedRegions = regionsReachableBy(trainedSports);
	if (regionDailyLoad) {
		for (const region of REGIONS) {
			if (LoadMath.regionDepositBounds(regionDailyLoad[region]).first != null) {
				trackedRegions.add(region);
			}
		}
	}

	const forecast = buildForecast(regionFatigue, {
		// The bands cannot say there is no history, so the gate reads the deposits.
		hasTraining: regionDeposits.length > 0,
		tracked: trackedRegions
	});

	return {
		today,
		loadSeries,
		weeklyLoads,
		perSportSeries,
		disciplineStatus,
		wellnessScore,
		systemicReadiness,
		loadBands,
		systemicFloored,
		trainedSports,
		regionDeposits,
		regionDailyLoad,
		baselineRegionLoad,
		regionalLoadSeries,
		regionVolume,
		doseSets,
		regionDailyDose,
		regionDose,
		regionUsualDose,
		regionFatigue,
		weeklySetsByRegion,
		trackedRegions,
		forecast
	};
}
