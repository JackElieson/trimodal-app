// The Food section's wording and unit conversions. Pure: every date and unit
// system is an argument.

import { dayFromIso, isoOfDay, weekdayOf } from '../core/days.ts';
import type { UnitSystem } from '../core/enums.ts';
import { LB_PER_KG, ML_PER_FL_OZ } from '../core/food/plan.ts';
import { roundWhole } from '../core/food/nutrients.ts';
import type { DayReading, Logged } from '../core/food/whole-day.ts';

// ---- Days -------------------------------------------------------------------

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export const shiftIsoDay = (day: string, by: number): string => isoOfDay(dayFromIso(day) + by);

/** "Today, November 26", "Yesterday, November 25", or "Tuesday, November 24". */
export function dayHeading(day: string, today: string): string {
	const [, month, date] = day.split('-').map(Number);
	const rest = `${MONTHS[month - 1]} ${date}`;
	const apart = dayFromIso(today) - dayFromIso(day);
	if (apart === 0) return `Today, ${rest}`;
	if (apart === 1) return `Yesterday, ${rest}`;
	return `${WEEKDAYS[weekdayOf(dayFromIso(day)) - 1]}, ${rest}`;
}

/** A day inside a sentence: "today", "yesterday", or "Tuesday, November 24". */
export function dayPhrase(day: string, today: string): string {
	const apart = dayFromIso(today) - dayFromIso(day);
	if (apart === 0) return 'today';
	if (apart === 1) return 'yesterday';
	return dayHeading(day, today);
}

/** The seven days of the week that holds `day`, starting on `weekStart` (ISO, Monday = 1). */
export function weekHolding(day: string, weekStart: number): string[] {
	const d = dayFromIso(day);
	const first = d - ((weekdayOf(d) - weekStart + 7) % 7);
	return Array.from({ length: 7 }, (_, i) => isoOfDay(first + i));
}

/** One letter for a day's column, and its date in the month. */
export function dayCell(day: string): { letter: string; date: number; name: string } {
	const weekday = WEEKDAYS[weekdayOf(dayFromIso(day)) - 1];
	const [, month, date] = day.split('-').map(Number);
	return { letter: weekday[0], date, name: `${weekday}, ${MONTHS[month - 1]} ${date}` };
}

/** "8:05 AM", on the clock of whoever is reading. */
export function clockText(ms: number): string {
	return new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

// ---- Water ------------------------------------------------------------------

export const waterUnit = (units: UnitSystem): string => (units === 'imperial' ? 'oz' : 'ml');

/** Millilitres as the athlete reads them: whole fluid ounces, or millilitres. */
export const waterInUnits = (ml: number, units: UnitSystem): number =>
	units === 'imperial' ? roundWhole(ml / ML_PER_FL_OZ) : roundWhole(ml);

export const waterFromUnits = (amount: number, units: UnitSystem): number =>
	roundWhole(units === 'imperial' ? amount * ML_PER_FL_OZ : amount);

/** The amounts one tap adds: on the day's card, and in the sheet. */
export const WATER_QUICK: Record<UnitSystem, { card: number[]; sheet: number[] }> = {
	imperial: { card: [8, 16], sheet: [8, 16, 32] },
	metric: { card: [250, 500], sheet: [250, 500, 1000] }
};

/** "24 of 64 oz", or "24 oz" when there is no target. */
export function waterText(totalMl: number, targetMl: number, units: UnitSystem): string {
	const unit = waterUnit(units);
	const total = waterInUnits(totalMl, units);
	return targetMl > 0 ? `${total} of ${waterInUnits(targetMl, units)} ${unit}` : `${total} ${unit}`;
}

// ---- Weight -----------------------------------------------------------------

export const weightUnit = (units: UnitSystem): string => (units === 'imperial' ? 'lb' : 'kg');
export const weightInUnits = (kg: number, units: UnitSystem): number => (units === 'imperial' ? kg * LB_PER_KG : kg);
export const weightFromUnits = (amount: number, units: UnitSystem): number => (units === 'imperial' ? amount / LB_PER_KG : amount);

/** "181.4 lb". */
export const weightText = (kg: number, units: UnitSystem): string => `${weightInUnits(kg, units).toFixed(1)} ${weightUnit(units)}`;

/** A number for a field: one decimal, without a trailing ".0"; nothing for zero or less. */
export function fieldNumber(value: number): string {
	if (!(value > 0)) return '';
	return value.toFixed(1).replace(/\.0$/, '');
}

// ---- A day against its targets ------------------------------------------------

export function calorieStatus(total: number, target: number): string {
	if (target <= 0) return 'No calorie target set';
	if (total === 0) return 'Nothing logged yet';
	const remaining = target - total;
	if (remaining > 0) return `${remaining} kcal left`;
	if (remaining === 0) return 'Right on target';
	return `${-remaining} kcal over`;
}

export function proteinStatus(total: number, target: number): string {
	if (target <= 0) return 'No protein target set';
	if (total >= target) return 'Target met';
	return `${target - total} g to go`;
}

const thousands = (n: number): string => roundWhole(n).toLocaleString('en-US');

/**
 * How a day with food is read, in a sentence, with the one thing that can be
 * done about it: say the opposite of what the rule read, or take back what
 * was said. `says` is what the button sends (null takes back).
 */
export function loggedLine(reading: DayReading): { text: string; action: string; says: Logged | null } {
	if (reading.by === 'athlete') {
		return reading.logged === 'whole'
			? { text: 'Marked as a whole day, so it is in the averages.', action: 'Undo', says: null }
			: { text: 'Marked as part-logged, so it is left out of the averages.', action: 'Undo', says: null };
	}
	if (reading.logged === 'whole' || reading.yardstick === null) {
		return { text: 'Counted as a whole day.', action: 'Mark as part-logged', says: 'part' };
	}
	const against =
		reading.yardstick.from === 'watch'
			? `the ${thousands(reading.yardstick.kcal)} kcal the watch counted burned`
			: `the ${thousands(reading.yardstick.kcal)} kcal target`;
	return {
		text: `Looks part-logged: ${thousands(reading.kcal)} kcal is under half of ${against}. Left out of the averages.`,
		action: 'Count as a whole day',
		says: 'whole'
	};
}

/**
 * Everyday reference amounts for what has no target of its own. Fiber is an
 * amount to reach; the other three are amounts to stay under.
 */
export const REFERENCE = [
	{ key: 'fiber', label: 'Fiber', unit: 'g', amount: 28, kind: 'reach' },
	{ key: 'saturatedFat', label: 'Saturated fat', unit: 'g', amount: 22, kind: 'limit' },
	{ key: 'sugars', label: 'Sugars', unit: 'g', amount: 36, kind: 'limit' },
	{ key: 'sodium', label: 'Sodium', unit: 'mg', amount: 2300, kind: 'limit' }
] as const;

/** "64%", "reached", or "over" for a value against a reference amount. */
export function referenceText(value: number, amount: number, kind: 'reach' | 'limit'): string {
	if (kind === 'reach') return value >= amount ? 'reached' : `${roundWhole((value / amount) * 100)}%`;
	return value > amount ? 'over' : `${roundWhole((value / amount) * 100)}%`;
}

export const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
