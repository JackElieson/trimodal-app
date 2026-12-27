// Reading a Vitto backup (Settings › Backup & Restore in the phone app).
//
// Pure: text in, rows out. The format is Vitto's own, version 1:
//   { format: "vitto-backup", version: 1, exportedAt, profile,
//     foodLogs: [...], favorites: [...], weights: [...], water: [...] }
// Photos are not in it. Times are written the way the phone's clock read them,
// usually with no zone, so they are read in the athlete's own zone.

import { instantOfWallTime, isIsoDay, isoOfDay, dayOfInstant } from '../days.ts';
import { ingredientsFromJson, type MealIngredient } from './ingredient.ts';
import { foodNameKey } from './names.ts';
import { nutrientsOf, roundWhole, toNumber, type Nutrients } from './nutrients.ts';
import {
	ACTIVITY_KEYS,
	DEFAULT_PLAN_INPUTS,
	DEFAULT_TARGETS,
	LB_PER_KG,
	ML_PER_FL_OZ,
	type ActivityLevel,
	type PlanInputs,
	type PlanSex,
	type Targets,
	type WeightDirection
} from './plan.ts';

export const BACKUP_FORMAT = 'vitto-backup';
export const BACKUP_VERSION = 1;

/** The file is not a backup this app can read. The message is for the athlete. */
export class BackupRefused extends Error {}

export interface BackupMeal extends Nutrients {
	/** Stable for the same meal in any export, so importing twice adds nothing. */
	identity: string;
	loggedAtMs: number;
	day: string;
	name: string;
	ingredients: MealIngredient[];
	imageUrl: string | null;
}

export interface BackupFavorite extends Nutrients {
	nameKey: string;
	createdAtMs: number;
	name: string;
	ingredients: MealIngredient[];
	imageUrl: string | null;
}

export interface BackupWeight {
	day: string;
	measuredAtMs: number;
	weightKg: number;
}

export interface BackupWater {
	identity: string;
	day: string;
	loggedAtMs: number;
	ml: number;
}

export interface BackupPlan {
	inputs: PlanInputs;
	targets: Targets;
	suggested: Omit<Targets, 'waterMl'>;
}

export interface VittoBackup {
	meals: BackupMeal[];
	favorites: BackupFavorite[];
	weights: BackupWeight[];
	water: BackupWater[];
	plan: BackupPlan | null;
	/** Rows that could not be read at all and were left out. */
	unreadable: number;
}

const WALL =
	/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?\s*(Z|z|[+-]\d{2}(?::?\d{2})?)?$/;

/**
 * An instant from a backup's timestamp: epoch milliseconds, an ISO time with
 * an offset, or (what the phone writes) an ISO time with none, which is read
 * as the clock in `timeZone`. Null when it is none of these.
 */
export function readInstant(raw: unknown, timeZone: string): number | null {
	if (typeof raw === 'number') return Number.isFinite(raw) ? Math.trunc(raw) : null;
	if (typeof raw !== 'string') return null;
	const m = WALL.exec(raw.trim());
	if (!m) return null;
	const [year, month, day, hour, minute, second] = [m[1], m[2], m[3], m[4] ?? '0', m[5] ?? '0', m[6] ?? '0'].map(Number);
	if (!isIsoDay(`${m[1]}-${m[2]}-${m[3]}`) || hour > 23 || minute > 59 || second > 59) return null;
	const ms = m[7] ? Math.trunc(Number(`0.${m[7]}`) * 1000) : 0;
	const zone = m[8];
	if (!zone) return instantOfWallTime({ year, month, day, hour, minute, second, ms }, timeZone);
	const asUtc = Date.UTC(year, month - 1, day, hour, minute, second, ms);
	if (zone === 'Z' || zone === 'z') return asUtc;
	const sign = zone[0] === '-' ? -1 : 1;
	const digits = zone.slice(1).replace(':', '');
	const offsetMin = Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2) || '0');
	return asUtc - sign * offsetMin * 60_000;
}

const record = (v: unknown): Record<string, unknown> | null =>
	typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

const text = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

const optionalText = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);

/**
 * The day a row belongs to and when it was logged. The stored day wins: a meal
 * stays on the day it was filed under. A row with neither a usable day nor a
 * usable time cannot be placed and is left out.
 */
function placeOf(json: Record<string, unknown>, timeKey: string, timeZone: string): { day: string; atMs: number } | null {
	const at = readInstant(json[timeKey], timeZone);
	const storedDay = isIsoDay(json.dateKey) ? json.dateKey : null;
	if (storedDay !== null) {
		const [year, month, day] = storedDay.split('-').map(Number);
		// A meal with no readable time is put at midday on its day.
		return { day: storedDay, atMs: at ?? instantOfWallTime({ year, month, day, hour: 12 }, timeZone) };
	}
	if (at === null) return null;
	return { day: isoOfDay(dayOfInstant(at, timeZone)), atMs: at };
}

function readSex(v: unknown): PlanSex {
	const s = text(v).trim().toLowerCase();
	return s === 'male' || s === 'female' ? s : 'other';
}

function readDirection(v: unknown): WeightDirection {
	// Loose on purpose: older exports carry "Lose Weight" where newer ones carry "lose".
	const s = text(v).toLowerCase();
	if (s.includes('lose')) return 'lose';
	if (s.includes('gain')) return 'gain';
	return 'maintain';
}

function readActivity(v: unknown): ActivityLevel {
	const s = text(v).trim().toLowerCase();
	return (ACTIVITY_KEYS as readonly string[]).includes(s) ? (s as ActivityLevel) : DEFAULT_PLAN_INPUTS.activityLevel;
}

function readPlan(raw: unknown): BackupPlan | null {
	const json = record(raw);
	if (!json) return null;
	const whole = (key: string, fallback: number) => {
		const n = toNumber(json[key], Number.NaN);
		return Number.isNaN(n) ? fallback : Math.max(0, roundWhole(n));
	};
	const amount = (key: string) => Math.max(0, toNumber(json[key], 0));
	const dob = typeof json.dob === 'string' && isIsoDay(json.dob.slice(0, 10)) ? json.dob.slice(0, 10) : null;
	const inPounds = text(json.weightUnit).toLowerCase() !== 'kg';
	const rate = amount('weightChangePerWeek');
	const waterOz = whole('waterOz', -1);
	return {
		inputs: {
			dob,
			sex: readSex(json.sex),
			activityLevel: readActivity(json.activityLevel),
			heightCm: amount('heightCm'),
			weightKg: amount('weightKg'),
			weightGoalKg: amount('weightGoalKg'),
			direction: readDirection(json.weightDirection),
			changeKgPerWeek: inPounds ? rate / LB_PER_KG : rate
		},
		targets: {
			calories: whole('calories', DEFAULT_TARGETS.calories),
			protein: whole('protein', DEFAULT_TARGETS.protein),
			fat: whole('fats', DEFAULT_TARGETS.fat),
			carbs: whole('carbs', DEFAULT_TARGETS.carbs),
			waterMl: waterOz < 0 ? DEFAULT_TARGETS.waterMl : roundWhole(waterOz * ML_PER_FL_OZ)
		},
		suggested: {
			calories: whole('suggestedCalories', 0),
			protein: whole('suggestedProtein', 0),
			fat: whole('suggestedFats', 0),
			carbs: whole('suggestedCarbs', 0)
		}
	};
}

/**
 * Reads a backup file's text. Refuses, before anything is stored, a file that
 * is not a Vitto backup or was written by a newer format than this reads.
 */
export function readVittoBackup(fileText: string, timeZone: string): VittoBackup {
	let decoded: unknown;
	try {
		decoded = JSON.parse(fileText);
	} catch {
		throw new BackupRefused("That file isn't valid JSON.");
	}
	const map = record(decoded);
	if (!map || map.format !== BACKUP_FORMAT) throw new BackupRefused("That file isn't a Vitto backup.");
	const version = Math.trunc(toNumber(map.version, 0));
	if (version > BACKUP_VERSION) {
		throw new BackupRefused(
			`That backup was written in a newer format (${version}) than this app reads (${BACKUP_VERSION}).`
		);
	}

	const out: VittoBackup = { meals: [], favorites: [], weights: [], water: [], plan: readPlan(map.profile), unreadable: 0 };
	const rows = (key: string): unknown[] => (Array.isArray(map[key]) ? (map[key] as unknown[]) : []);

	for (const raw of rows('foodLogs')) {
		const json = record(raw);
		const place = json ? placeOf(json, 'loggedAt', timeZone) : null;
		if (!json || !place) {
			out.unreadable++;
			continue;
		}
		const name = text(json.name);
		out.meals.push({
			// The same three things Vitto's own merge compares: day, name, instant.
			identity: `${place.day}|${name.trim().toLowerCase()}|${new Date(place.atMs).toISOString()}`,
			loggedAtMs: place.atMs,
			day: place.day,
			name,
			...nutrientsOf(json),
			ingredients: ingredientsFromJson(json.ingredients),
			imageUrl: optionalText(json.imageUrl)
		});
	}

	for (const raw of rows('favorites')) {
		const json = record(raw);
		const name = json ? text(json.name) : '';
		if (!json || foodNameKey(name) === '') {
			out.unreadable++;
			continue;
		}
		out.favorites.push({
			nameKey: foodNameKey(name),
			createdAtMs: readInstant(json.createdAt, timeZone) ?? 0,
			name,
			...nutrientsOf(json),
			ingredients: ingredientsFromJson(json.ingredients),
			imageUrl: optionalText(json.imageUrl)
		});
	}

	for (const raw of rows('weights')) {
		const json = record(raw);
		const place = json ? placeOf(json, 'loggedAt', timeZone) : null;
		const weightKg = json ? toNumber(json.weightKg, 0) : 0;
		if (!json || !place || !(weightKg > 0)) {
			out.unreadable++;
			continue;
		}
		out.weights.push({ day: place.day, measuredAtMs: place.atMs, weightKg });
	}

	const waterSeen = new Map<string, number>();
	for (const raw of rows('water')) {
		const json = record(raw);
		const place = json ? placeOf(json, 'loggedAt', timeZone) : null;
		const oz = json ? roundWhole(toNumber(json.oz, 0)) : 0;
		if (!json || !place || oz <= 0) {
			out.unreadable++;
			continue;
		}
		// Two identical glasses in the same instant are two glasses: number them.
		const base = `${place.day}|${new Date(place.atMs).toISOString()}|${oz}`;
		const nth = waterSeen.get(base) ?? 0;
		waterSeen.set(base, nth + 1);
		out.water.push({ identity: `${base}|${nth}`, day: place.day, loggedAtMs: place.atMs, ml: roundWhole(oz * ML_PER_FL_OZ) });
	}

	return out;
}
