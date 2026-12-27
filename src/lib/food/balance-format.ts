// The wording of the Balance view of Food. Pure: dates and units are arguments.
//
// The rule is the one the rest of Food follows: a line states what the log,
// the watch and the scale show, and on which days. Nothing here says what to
// do about it, and nothing takes one of the three for the truth over another.

import type { UnitSystem } from '../core/enums.ts';
import {
	MIN_BURNED_DAYS,
	MIN_KIND_DAYS,
	SCALE,
	isCompared,
	type BalanceDay,
	type BurnedMean,
	type DayKind,
	type DaySession,
	type KindRow,
	type ScaleCheck,
	type WeekBalance
} from '../core/food/balance.ts';
import { KCAL_PER_KG, KCAL_PER_LB, LB_PER_KG, type WeightDirection } from '../core/food/plan.ts';
import { MIN_WEEK_DAYS, type WeightPoint } from '../core/food/trends.ts';
import { SPORT_LABELS, durationText } from '../today/format.ts';
import { plural, weightInUnits, weightText, weightUnit } from './format.ts';
import { shortDate, whole } from './trends-format.ts';

/** "under", "over", or null when the two are the same. */
const sideOf = (difference: number): 'under' | 'over' | null => (difference === 0 ? null : difference < 0 ? 'under' : 'over');

/** A day named with its year when that is not this year's: "Mar 13", "Dec 30, 2025". */
export function datedShort(day: string, today: string): string {
	return day.slice(0, 4) === today.slice(0, 4) ? shortDate(day) : `${shortDate(day)}, ${day.slice(0, 4)}`;
}

// ---- Seven days --------------------------------------------------------------------

/** The third of the week's figures: its number, and which side of burned it is on. */
export function differenceParts(difference: number): { value: string; side: string } {
	const side = sideOf(difference);
	return { value: whole(Math.abs(difference)), side: side ? `${side} burned` : 'the same as burned' };
}

/** "Run 36 min, Lift 45 min"; "No session". */
export function sessionsText(sessions: readonly DaySession[]): string {
	if (sessions.length === 0) return 'No session';
	return sessions.map((s) => `${SPORT_LABELS[s.sport]} ${durationText(s.minutes)}`).join(', ');
}

/**
 * One day in words. `figures` is what was eaten, what was burned, and the
 * difference when both are known; `detail` is what the day held and how the
 * watch's count splits.
 */
export function dayReadout(day: BalanceDay): { figures: string; detail: string } {
	const figures = [
		day.logged === null ? 'nothing logged' : `eaten ${whole(day.kcal)} kcal${day.logged === 'part' ? ', part-logged' : ''}`,
		day.burned === null ? 'no count from the watch' : `burned ${whole(day.burned.total)}`
	];
	if (isCompared(day)) {
		const difference = day.kcal - day.burned.total;
		const side = sideOf(difference);
		figures.push(side ? `${whole(Math.abs(difference))} ${side}` : 'the same');
	}
	const detail = [sessionsText(day.sessions)];
	if (day.burned && day.burned.resting !== null && day.burned.active !== null) {
		detail.push(`${whole(day.burned.resting)} resting, ${whole(day.burned.active)} active`);
	}
	return { figures: figures.join(' · '), detail: detail.join(' · ') };
}

/** Under the week's chart: what the three figures are over, and what a grey column is. Null when there is neither to say. */
export function weekNote(week: WeekBalance): string | null {
	const lines: string[] = [];
	if (week.eaten !== null) lines.push(`The three figures are means over the ${week.compared} whole days the watch has a count for.`);
	if (week.part > 0) {
		lines.push(
			`${week.part === 1 ? 'The grey column is a part-logged day' : 'Grey columns are part-logged days'}, left out of the figures.`
		);
	}
	return lines.join(' ') || null;
}

/**
 * The top of the week's scale: the next 500 above the largest thing drawn,
 * eaten or burned, with room left so a line at the largest is not on the top rule.
 */
export function balanceScaleTop(days: readonly BalanceDay[]): number {
	const largest = Math.max(0, ...days.map((d) => Math.max(d.kcal, d.burned?.total ?? 0)));
	return Math.max(500, Math.ceil((largest * 1.05) / 500) * 500);
}

/** Why the week has no figures; null when it has them. */
export function weekShortfall(week: WeekBalance): string | null {
	if (week.eaten !== null) return null;
	const span = week.days.length;
	if (week.counted === 0) return `The watch has no count of calories burned for these ${span} days.`;
	const have =
		week.compared === 0
			? `None of these ${span} days is a whole day`
			: week.compared === 1
				? `1 of these ${span} days is a whole day`
				: `${week.compared} of these ${span} days are whole days`;
	return `${have} the watch has a count for. A week's figures start at ${MIN_WEEK_DAYS}.`;
}

// ---- What the watch counted over the longer stretch ------------------------------------------

/** Beside the watch's mean: the days it is over, and its two parts when the watch gave them. */
export function burnedDetail(burned: BurnedMean): string {
	const over = `over ${plural(burned.days, 'day', 'days')}`;
	if (burned.resting === null || burned.active === null) return over;
	return `${over} · ${whole(burned.resting)} resting, ${whole(burned.active)} active`;
}

const kcalPerUnit = (units: UnitSystem): number => (units === 'imperial' ? KCAL_PER_LB : KCAL_PER_KG);

/**
 * A weekly rate in the athlete's units: "1.0 lb", "0.5 kg", "0.25 kg". Two
 * places where the rate has them, since a quarter of a kilogram is a rate
 * people set and "0.3" would be a different one.
 */
export function rateText(kgPerWeek: number, units: UnitSystem): string {
	const value = Math.round(weightInUnits(kgPerWeek, units) * 100) / 100;
	const two = value.toFixed(2);
	return `${two.endsWith('0') ? value.toFixed(1) : two} ${weightUnit(units)}`;
}
const perUnitText = (units: UnitSystem): string =>
	units === 'imperial' ? `${whole(KCAL_PER_LB)} kcal a pound` : `${whole(KCAL_PER_KG)} kcal a kilogram`;

/**
 * What is set beside the watch's mean: the calorie target, and the rate the
 * plan aims for as kcal a day. Or, with no mean, why there is none.
 */
export function burnedLines(args: {
	span: number;
	counted: number;
	burned: BurnedMean | null;
	target: number;
	plan: { direction: WeightDirection; kgPerWeek: number; perDay: number | null };
	units: UnitSystem;
}): string[] {
	const { burned, target, plan, units } = args;
	if (!burned) {
		if (args.counted === 0) return [`The watch has no count of calories burned in these ${args.span} days.`];
		return [
			`The watch has a count for ${args.counted} of these ${args.span} days. A mean is given from ${MIN_BURNED_DAYS}.`
		];
	}
	const lines: string[] = [];
	if (target > 0) {
		const side = sideOf(target - burned.total);
		lines.push(
			side
				? `The calorie target is ${whole(target)} kcal: ${whole(Math.abs(target - burned.total))} ${side} that.`
				: `The calorie target is ${whole(target)} kcal: the same.`
		);
	}
	if (plan.perDay !== null && plan.direction !== 'maintain') {
		lines.push(
			`The plan is to ${plan.direction} ${rateText(plan.kgPerWeek, units)} a week, which at ${perUnitText(units)} is ${whole(plan.perDay)} kcal a day.`
		);
	}
	return lines;
}

// ---- By kind of day ---------------------------------------------------------------------------------

export const KIND_LABELS: Readonly<Record<DayKind, string>> = {
	lifting: 'Lifting days',
	training: 'Other training days',
	none: 'Days with no session'
};

/**
 * What one kind of day shows, a line per thing: what was burned on it, then
 * what was eaten. Nothing when there was no such day: its count of 0 says so.
 */
export function kindLines(row: KindRow): string[] {
	if (row.days === 0) return [];
	const burned =
		row.burned !== null
			? `Burned ${whole(row.burned)} kcal a day${row.counted < row.days ? `, over the ${row.counted} the watch has a count for` : ''}.`
			: row.counted === 0
				? 'No count from the watch.'
				: `The watch has a count for ${row.counted}; a mean is given from ${MIN_KIND_DAYS}.`;
	const eaten =
		row.eaten !== null && row.protein !== null
			? `Eaten ${whole(row.eaten)} kcal and ${whole(row.protein)} g of protein a day, over ${row.whole} whole days.`
			: row.whole === 0
				? 'No whole days of food.'
				: `${plural(row.whole, 'whole day', 'whole days')} of food; a mean is given from ${MIN_KIND_DAYS}.`;
	return [burned, eaten];
}

/**
 * Protein on lifting days: on how many the target was met, and what the mean
 * comes to for each unit of body weight. Empty when there is nothing to say.
 */
export function liftingProteinLines(row: KindRow, target: number, weight: WeightPoint | null, units: UnitSystem): string[] {
	const lines: string[] = [];
	if (row.days > 0 && row.logged > 0 && target > 0) {
		lines.push(
			row.days === 1
				? `Food is logged on the 1 lifting day, and the ${whole(target)} g protein target was ${row.proteinMet === 1 ? 'met' : 'not met'} on it.`
				: `Food is logged on ${row.logged} of the ${row.days} lifting days, and the ${whole(target)} g protein target was met on ${row.proteinMet}.`
		);
	}
	if (row.protein !== null && weight && weight.kg > 0) {
		const ratio = units === 'imperial' ? (row.protein / (weight.kg * LB_PER_KG)).toFixed(2) : (row.protein / weight.kg).toFixed(1);
		lines.push(
			`${whole(row.protein)} g a day on lifting days is ${ratio} g per ${units === 'imperial' ? 'pound' : 'kilogram'} of body weight, at the ${weightText(weight.kg, units)} weighed on ${shortDate(weight.day)}.`
		);
	}
	return lines;
}

// ---- Against the scale ---------------------------------------------------------------------------------

/** A change in the athlete's units, already converted: "1.3 lb down", "0.4 lb up", "no change". */
function moveText(amount: number, units: UnitSystem): string {
	const shown = Math.abs(amount).toFixed(1);
	if (shown === '0.0') return 'no change';
	return `${shown} ${weightUnit(units)} ${amount < 0 ? 'down' : 'up'}`;
}

/** What the log and the watch come to between two weigh-ins, beside the scale; or why that cannot be said. */
export function scaleLines(scale: ScaleCheck, units: UnitSystem, today: string): string[] {
	switch (scale.kind) {
		case 'noWeighIn':
			return scale.latest === null
				? ['No weight is logged.']
				: [`The latest weigh-in is ${datedShort(scale.latest, today)}, more than ${SCALE.recentDays} days ago.`];
		case 'noEarlier':
			return [
				`The latest weigh-in is ${shortDate(scale.to)}. There is none from ${SCALE.minSpanDays / 7} to ${SCALE.maxSpanDays / 7} weeks before it to measure a change from.`
			];
		case 'tooFewDays': {
			const have =
				scale.compared === 0
					? 'there is no whole day'
					: scale.compared === 1
						? 'there is 1 whole day'
						: `there are ${scale.compared} whole days`;
			return [
				`Between the weigh-ins of ${shortDate(scale.from)} and ${shortDate(scale.to)} ${have} the watch has a count for, of ${scale.days}. Setting eaten and burned beside the scale takes ${scale.needed}.`
			];
		}
		case 'compared': {
			const side = sideOf(scale.perDay);
			const implied = (scale.perDay * scale.days) / kcalPerUnit(units);
			const measured = weightInUnits(scale.measuredKg, units);
			const gap = measured - implied;
			const gapShown = Math.abs(gap).toFixed(1);
			return [
				`From ${shortDate(scale.from)} to ${shortDate(scale.to)}, eaten came to ${
					side ? `${whole(Math.abs(scale.perDay))} kcal a day ${side} burned` : 'the same as burned'
				}, over the ${scale.compared} whole days of those ${scale.days} that the watch has a count for.`,
				`At ${perUnitText(units)} that is ${moveText(implied, units)} over the ${scale.days} days. The scale reads ${moveText(measured, units)}.`,
				gapShown === '0.0'
					? 'The two agree.'
					: `The two differ by ${gapShown} ${weightUnit(units)}, about ${whole(Math.round((Math.abs(gap) * kcalPerUnit(units)) / scale.days / 10) * 10)} kcal a day.`
			];
		}
	}
}
