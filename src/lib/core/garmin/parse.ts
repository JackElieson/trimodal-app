// Reading Garmin's Personal API responses into the few facts Trimodal keeps.
//
// Written against Garmin's published OpenAPI document (v1.0.0, read
// 2026-11-26), not yet against a real account, so every reader here is
// defensive: a field that is missing, null or the wrong type reads as "not
// known" and never throws. An activity without an id or a start is dropped.
// Pure: no clock, no network.

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const int = (v: unknown): number | null => {
	const n = num(v);
	return n === null ? null : Math.round(n);
};
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const obj = (v: unknown): Record<string, unknown> | null =>
	typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const positive = (v: number | null): number | null => (v !== null && v > 0 ? v : null);

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const isoDay = (v: unknown): string | null => (typeof v === 'string' && ISO_DAY.test(v) ? v : null);

/**
 * Garmin's `yyyy-MM-dd HH:mm:ss` in GMT (no offset, sometimes a `T`, sometimes
 * fractional seconds) as epoch milliseconds, or null.
 */
export function parseGmt(value: unknown): number | null {
	if (typeof value !== 'string') return null;
	const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z?$/.exec(value.trim());
	if (!m) return null;
	const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
	return Number.isFinite(ms) ? ms : null;
}

/** One watch activity, as summarised by the activity search. */
export interface GarminActivity {
	/** Garmin's id, as a decimal string: the dedupe key. */
	activityId: string;
	name: string | null;
	typeKey: string | null;
	/** The parent type's id; its key comes from the activity-types list. */
	parentTypeId: number | null;
	startMs: number;
	/** Timer time: what the watch counted while it was running, pauses left out. */
	timerSec: number;
	/** Wall-clock time from start to save, pauses included. Never below `timerSec`. */
	elapsedSec: number;
	movingSec: number | null;
	distanceMeters: number | null;
	avgHr: number | null;
	maxHr: number | null;
	/** Seconds in each of GARMIN's five zones, which are not Trimodal's. */
	zoneSec: [number, number, number, number, number] | null;
	aerobicEffect: number | null;
	anaerobicEffect: number | null;
	trainingLoad: number | null;
	vo2max: number | null;
	totalSets: number | null;
	activeSets: number | null;
	totalReps: number | null;
	calories: number | null;
	/** Typed into Connect rather than recorded. */
	manual: boolean;
}

/** One entry of the activity search, or null when it cannot be used. */
export function parseActivity(raw: unknown): GarminActivity | null {
	const a = obj(raw);
	if (!a) return null;
	const id = num(a.activityId);
	const startMs = parseGmt(a.startTimeGMT);
	const timer = num(a.duration);
	if (id === null || id <= 0 || startMs === null || timer === null || timer <= 0) return null;

	// The document says seconds. Garmin's older interfaces sent this one field
	// in milliseconds, so a value hundreds of times the timer is read as that
	// rather than as a pause lasting weeks. To be confirmed against real data.
	let elapsed = num(a.elapsedDuration) ?? timer;
	if (elapsed > timer * 500) elapsed /= 1000;
	if (elapsed < timer) elapsed = timer;

	const type = obj(a.activityType);
	const zones = [1, 2, 3, 4, 5].map((z) => num(a[`hrTimeInZone_${z}`]));
	// Five zeros are an answer: the heart rate never reached zone 1. Zeros with a
	// zone missing are not.
	const hasZones = zones.every((z) => z !== null) || zones.some((z) => z !== null && z > 0);

	return {
		activityId: String(Math.trunc(id)),
		name: str(a.activityName),
		typeKey: str(type?.typeKey),
		parentTypeId: int(type?.parentTypeId),
		startMs,
		timerSec: timer,
		elapsedSec: elapsed,
		movingSec: positive(num(a.movingDuration)),
		distanceMeters: positive(num(a.distance)),
		avgHr: positive(int(a.averageHR)),
		maxHr: positive(int(a.maxHR)),
		zoneSec: hasZones
			? (zones.map((z) => Math.max(0, Math.round(z ?? 0))) as GarminActivity['zoneSec'])
			: null,
		aerobicEffect: num(a.aerobicTrainingEffect),
		anaerobicEffect: num(a.anaerobicTrainingEffect),
		trainingLoad: num(a.activityTrainingLoad),
		vo2max: positive(num(a.vO2MaxValue)),
		totalSets: int(a.totalSets),
		activeSets: int(a.activeSets),
		totalReps: int(a.totalReps),
		calories: positive(num(a.calories)),
		manual: a.manualActivity === true || a.isManualActivity === true
	};
}

/** The activity-types list as `key -> parent key`, plus `typeId`-free lookups by key. */
export function parseActivityTypes(raw: unknown): Map<string, string | null> {
	const out = new Map<string, string | null>();
	for (const entry of list(raw)) {
		const t = obj(entry);
		const key = str(t?.key);
		if (key) out.set(key.toLowerCase(), str(t?.parent)?.toLowerCase() ?? null);
	}
	return out;
}

/** What one calendar day's device readings can hold. Every field is optional evidence. */
export interface DailyReading {
	restingHr: number | null;
	/** Overnight HRV average, in milliseconds. */
	hrvLastNight: number | null;
	hrvWeeklyAvg: number | null;
	/** The athlete's own "balanced" band, as Garmin draws it. */
	hrvBalancedLow: number | null;
	hrvBalancedUpper: number | null;
	hrvStatus: string | null;
	sleepSeconds: number | null;
	sleepScore: number | null;
	deepSleepSeconds: number | null;
	remSleepSeconds: number | null;
	awakeSeconds: number | null;
	bodyBatteryHigh: number | null;
	bodyBatteryLow: number | null;
	stressAvg: number | null;
	kcalResting: number | null;
	kcalActive: number | null;
	kcalTotal: number | null;
	vo2max: number | null;
	vo2maxCycling: number | null;
}

export type DailyPatch = Partial<DailyReading>;

/** The daily summaries response as `day -> what it says`. */
export function parseDailySummaries(raw: unknown): Map<string, DailyPatch> {
	const out = new Map<string, DailyPatch>();
	for (const entry of list(obj(raw)?.data ?? raw)) {
		const d = obj(entry);
		const day = isoDay(d?.calendarDate);
		if (!d || !day) continue;
		const hr = obj(d.heartRate);
		const bb = obj(d.bodyBattery);
		const stress = obj(d.stress);
		const kcal = obj(d.calories);
		out.set(day, {
			restingHr: positive(int(hr?.restingValue)),
			bodyBatteryHigh: int(bb?.maxValue),
			bodyBatteryLow: int(bb?.minValue),
			// Garmin reports "no reading" as a negative level.
			stressAvg: positive(int(stress?.avgLevel)),
			kcalResting: positive(int(kcal?.burnedResting)),
			kcalActive: positive(int(kcal?.burnedActive)),
			kcalTotal: positive(int(kcal?.burnedTotal))
		});
	}
	return out;
}

/** The HRV range response as `day -> what it says`. */
export function parseHrvSummaries(raw: unknown): Map<string, DailyPatch> {
	const out = new Map<string, DailyPatch>();
	for (const entry of list(obj(raw)?.hrvSummaries ?? raw)) {
		const h = obj(entry);
		const day = isoDay(h?.calendarDate);
		if (!h || !day) continue;
		const baseline = obj(h.baseline);
		out.set(day, {
			hrvLastNight: positive(int(h.lastNightAvg)),
			hrvWeeklyAvg: positive(int(h.weeklyAvg)),
			hrvBalancedLow: positive(int(baseline?.balancedLow)),
			hrvBalancedUpper: positive(int(baseline?.balancedUpper)),
			hrvStatus: str(h.status)?.toLowerCase() ?? null
		});
	}
	return out;
}

/** The sleep summaries response as `day -> what it says`. */
export function parseSleepSummaries(raw: unknown): Map<string, DailyPatch> {
	const out = new Map<string, DailyPatch>();
	for (const entry of list(raw)) {
		const s = obj(entry);
		const day = isoDay(s?.calendarDate);
		if (!s || !day) continue;
		const seconds = positive(int(s.sleepTimeSeconds));
		if (seconds === null) continue;
		const overall = obj(obj(s.sleepScores)?.overall);
		out.set(day, {
			sleepSeconds: seconds,
			sleepScore: positive(int(overall?.value)),
			deepSleepSeconds: int(s.deepSleepSeconds),
			remSleepSeconds: int(s.remSleepSeconds),
			awakeSeconds: int(s.awakeSleepSeconds)
		});
	}
	return out;
}

/** The VO2 max range response as `day -> what it says`. */
export function parseVo2Max(raw: unknown): Map<string, DailyPatch> {
	const out = new Map<string, DailyPatch>();
	const read = (v: unknown): { day: string; value: number } | null => {
		const m = obj(v);
		const day = isoDay(m?.calendarDate);
		const value = positive(num(m?.vo2MaxPreciseValue) ?? num(m?.vo2MaxValue));
		return day && value !== null ? { day, value } : null;
	};
	for (const entry of list(raw)) {
		const e = obj(entry);
		const generic = read(e?.generic);
		const cycling = read(e?.cycling);
		if (generic) out.set(generic.day, { ...out.get(generic.day), vo2max: generic.value });
		if (cycling) out.set(cycling.day, { ...out.get(cycling.day), vo2maxCycling: cycling.value });
	}
	return out;
}

/** The heart-rate anchors the watch is using, from its zone settings. */
export interface GarminHrAnchors {
	restingHr: number | null;
	maxHr: number | null;
	lactateThresholdHr: number | null;
}

/**
 * The rating the athlete gave on the watch when saving an activity, from the
 * activity's own page (the search does not carry it). Garmin stores its 1 to 10
 * effort scale as 10 to 100; anything outside that is not a rating this app
 * can read, and is left out rather than guessed at.
 */
export function parseActivityRating(raw: unknown): { rpe: number | null; feel: number | null } {
	const summary = obj(obj(raw)?.summaryDTO);
	const effort = num(summary?.directWorkoutRpe);
	const feel = num(summary?.directWorkoutFeel);
	return {
		rpe: effort !== null && effort >= 10 && effort <= 100 ? Math.round(effort / 10) : null,
		feel: feel !== null && feel >= 0 && feel <= 100 ? Math.round(feel) : null
	};
}

/** The zones response: the default sport's entry, or the first there is. */
export function parseHrZones(raw: unknown): GarminHrAnchors | null {
	const entries = list(raw)
		.map(obj)
		.filter((z): z is Record<string, unknown> => z !== null);
	if (entries.length === 0) return null;
	const chosen = entries.find((z) => str(z.sport)?.toUpperCase() === 'DEFAULT') ?? entries[0];
	return {
		restingHr: positive(int(chosen.restingHeartRateUsed)),
		maxHr: positive(int(chosen.maxHeartRateUsed)),
		lactateThresholdHr: positive(int(chosen.lactateThresholdHeartRateUsed))
	};
}

export interface GarminWeight {
	day: string;
	measuredAtMs: number;
	weightKg: number;
	bodyFatPercent: number | null;
}

/** The weight entries response. */
export function parseWeights(raw: unknown): GarminWeight[] {
	const out: GarminWeight[] = [];
	for (const entry of list(raw)) {
		const w = obj(entry);
		const day = isoDay(w?.calendarDate);
		let kg = positive(num(w?.weight));
		const at = num(w?.timestampGMT) ?? num(w?.date);
		if (!w || !day || kg === null || at === null) continue;
		// The document says kilograms; Garmin's older interfaces sent grams.
		if (kg > 1000) kg /= 1000;
		if (kg < 20 || kg > 400) continue;
		out.push({ day, measuredAtMs: Math.round(at), weightKg: kg, bodyFatPercent: positive(num(w.bodyFat)) });
	}
	return out;
}

/**
 * `from..to` (inclusive ISO days) cut into consecutive ranges of at most
 * `maxDays` days, oldest first. Garmin refuses a range longer than its cap.
 */
export function chunkDays(
	fromDay: number,
	toDay: number,
	maxDays: number
): Array<{ from: number; to: number }> {
	const out: Array<{ from: number; to: number }> = [];
	for (let start = fromDay; start <= toDay; start += maxDays) {
		out.push({ from: start, to: Math.min(toDay, start + maxDays - 1) });
	}
	return out;
}
