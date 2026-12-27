// The wording of the Food trends page, and the small layouts it draws (a
// month's grid, a chart's scale). Pure: dates and units are arguments.
//
// One rule, the same as on the day: a line states what the log shows. Nothing
// here tells the athlete what to do about it, and nothing is said to cheer or
// to warn.

import { dayFromIso, dayFromYmd, isoOfDay, monthBounds, weekdayOf, ymdOfDay } from '../core/days.ts';
import type { UnitSystem } from '../core/enums.ts';
import { roundWhole } from '../core/food/nutrients.ts';
import type {
	CalendarMark,
	CalorieSide,
	ChartPoint,
	Finding,
	WeightChange,
	WeightNote,
	WeightRange
} from '../core/food/trends.ts';
import { weightInUnits, weightUnit } from './format.ts';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** "1,840". */
export const whole = (n: number): string => roundWhole(n).toLocaleString('en-US');

/** "Nov 24". */
export function shortDate(day: string): string {
	const [, month, date] = day.split('-').map(Number);
	return `${MONTHS[month - 1].slice(0, 3)} ${date}`;
}

/** "Tue, Nov 24". */
export const weekdayDate = (day: string): string => `${WEEKDAYS[weekdayOf(dayFromIso(day)) - 1].slice(0, 3)}, ${shortDate(day)}`;

/** One letter for a day's column. */
export const weekdayLetter = (day: string): string => WEEKDAYS[weekdayOf(dayFromIso(day)) - 1][0];

const days = (n: number): string => `${n} ${n === 1 ? 'day' : 'days'}`;

// ---- The last seven days --------------------------------------------------------

/** "120 over target", "80 g under target", "on target"; null when there is no target. */
export function againstTarget(average: number, target: number, unit = ''): string | null {
	if (target <= 0) return null;
	const gap = average - target;
	if (gap === 0) return 'on target';
	return `${whole(Math.abs(gap))}${unit} ${gap > 0 ? 'over' : 'under'} target`;
}

/** A weight difference with no sign: "1.2 lb". */
export const weightAmount = (kg: number, units: UnitSystem): string =>
	`${weightInUnits(Math.abs(kg), units).toFixed(1)} ${weightUnit(units)}`;

/** Whether a difference shows as 0.0 in the athlete's units: too small to call a direction. */
const isLevel = (kg: number, units: UnitSystem): boolean => weightInUnits(Math.abs(kg), units).toFixed(1) === '0.0';

/** "down 1.2 lb since Nov 19", "up 0.4 lb since Nov 19", "the same as on Nov 19". */
export function changeText(change: WeightChange, units: UnitSystem): string {
	if (isLevel(change.kg, units)) return `the same as on ${shortDate(change.since)}`;
	return `${change.kg < 0 ? 'down' : 'up'} ${weightAmount(change.kg, units)} since ${shortDate(change.since)}`;
}

const pct = (value: number): string => `${roundWhole(Math.abs(value))}%`;
const side = (value: number): string => (value < 0 ? 'below' : 'above');

const SIDE_WORDS: Record<CalorieSide, string> = { atOrUnder: 'at or under', atOrOver: 'at or over' };

/** The sentence for one finding. */
export function findingText(finding: Finding, units: UnitSystem): string {
	switch (finding.kind) {
		case 'proteinRunFirst':
			return `The protein target has been met ${finding.days} days in a row, for the first time.`;
		case 'daysLoggedFirst':
			return `Food has now been logged on ${finding.days} days.`;
		case 'weight': {
			const week = changeText(finding.week, units);
			return finding.month ? `Weight is ${week}, and ${changeText(finding.month, units)}.` : `Weight is ${week}.`;
		}
		case 'calories':
			return `Calories are ${pct(finding.pct)} ${side(finding.pct)} your usual: ${whole(finding.current)} a day, against ${whole(finding.usual)} over the 30 days before.`;
		case 'protein':
			return `Protein is ${pct(finding.pct)} ${side(finding.pct)} your usual: ${whole(finding.current)} g a day, against ${whole(finding.usual)} g over the 30 days before.`;
		case 'water':
			return `Water is ${pct(finding.pct)} ${side(finding.pct)} your usual.`;
		case 'onTarget': {
			const of = `${finding.days} whole ${finding.days === 1 ? 'day' : 'days'}`;
			if (finding.calories && finding.protein) {
				return `Calories were ${SIDE_WORDS[finding.calories.side]} target on ${finding.calories.hits} of ${of}, and the protein target was met on ${finding.protein.hits}.`;
			}
			if (finding.calories) return `Calories were ${SIDE_WORDS[finding.calories.side]} target on ${finding.calories.hits} of ${of}.`;
			return `The protein target was met on ${finding.protein?.hits ?? 0} of ${of}.`;
		}
		case 'loggingRun':
			return `Food has been logged ${days(finding.days)} in a row.`;
		case 'tooFewDays': {
			const whole =
				finding.whole === 0
					? 'None of the last 7 days is a whole day'
					: `${finding.whole} of the last 7 days ${finding.whole === 1 ? 'is a whole day' : 'are whole days'}`;
			const part = finding.part === 0 ? '' : `, and ${finding.part} ${finding.part === 1 ? 'is' : 'are'} part-logged`;
			return `${whole}${part}. The averages and the comparison with your usual start at ${finding.needed} whole days.`;
		}
		case 'noUsual':
			return `There is no usual to compare with yet: that takes ${finding.needed} whole days in the 30 before this week, and there ${finding.whole === 1 ? 'is' : 'are'} ${finding.whole}.`;
	}
}

/**
 * The top of the calorie chart's scale: the next 500 above the largest day,
 * and far enough above the target that its line and the top rule do not touch.
 */
export function calorieScaleTop(largest: number, target: number): number {
	return Math.max(500, Math.ceil(Math.max(largest, target * 1.25) / 500) * 500);
}

// ---- The calendar -------------------------------------------------------------------

/** What a day's mark stands for, read after its date: "over the calorie target". */
export function markName(mark: CalendarMark | null, calories: CalorieSide): string {
	if (mark === null) return 'nothing logged';
	if (mark === 'logged') return 'food logged';
	if (mark === 'part') return 'part-logged';
	const under = calories === 'atOrUnder';
	if (mark === 'met') return under ? 'at or under the calorie target' : 'at or over the calorie target';
	return under ? 'over the calorie target' : 'under the calorie target';
}

/** The key under the calendar: one entry per mark that can appear. */
export function markLegend(calories: CalorieSide, hasTarget: boolean): { mark: CalendarMark; label: string }[] {
	const part = { mark: 'part' as const, label: 'Part-logged' };
	if (!hasTarget) return [{ mark: 'logged', label: 'Food logged' }, part];
	return calories === 'atOrUnder'
		? [{ mark: 'met', label: 'At or under target' }, { mark: 'missed', label: 'Over target' }, part]
		: [{ mark: 'met', label: 'At or over target' }, { mark: 'missed', label: 'Under target' }, part];
}

/** The rule a day is read by, said once where part-logged days are shown. */
export const PART_RULE =
	'A day is read as part-logged when its food comes to under half of what the watch counted burned that day, or of the calorie target where the watch has no count. A day can be marked either way on its own page.';

/** Under the week's chart: what its averages are over, and what its grey columns are. Null when there is nothing to say. */
export function weekNote(week: { wholeDays: number; loggedDays: number; avgCalories: number | null }): string | null {
	const part = week.loggedDays - week.wholeDays;
	const averages =
		week.avgCalories === null ? '' : `The two averages are over the ${week.wholeDays} whole ${week.wholeDays === 1 ? 'day' : 'days'}.`;
	const grey =
		part === 0
			? ''
			: `${part === 1 ? 'The grey column is a part-logged day' : 'Grey columns are part-logged days'}, left out of the averages and the counts.`;
	return [averages, grey].filter((t) => t !== '').join(' ') || null;
}

/** The month a day is in: `YYYY-MM`. */
export const monthOf = (day: string): string => day.slice(0, 7);

/** "November 2026". */
export function monthTitle(month: string): string {
	const [year, m] = month.split('-').map(Number);
	return `${MONTHS[m - 1]} ${year}`;
}

export function shiftMonth(month: string, by: number): string {
	const [year, m] = month.split('-').map(Number);
	return isoOfDay(dayFromYmd(year, m + by, 1)).slice(0, 7);
}

/**
 * A month as rows of seven, starting on `weekStart` (ISO, Monday = 1). The
 * days before the 1st and after the last are null, so every row is whole.
 */
export function monthGrid(month: string, weekStart: number): (string | null)[] {
	const { first, last } = monthBounds(month);
	const start = dayFromIso(first);
	const lead = (weekdayOf(start) - weekStart + 7) % 7;
	const length = ymdOfDay(dayFromIso(last)).day;
	const cells: (string | null)[] = Array.from({ length: lead }, () => null);
	for (let i = 0; i < length; i++) cells.push(isoOfDay(start + i));
	while (cells.length % 7 !== 0) cells.push(null);
	return cells;
}

/** The seven weekday letters above a month, from the athlete's first day of the week. */
export function weekdayHeads(weekStart: number): { letter: string; name: string }[] {
	return Array.from({ length: 7 }, (_, i) => {
		const name = WEEKDAYS[(weekStart - 1 + i) % 7];
		return { letter: name[0], name };
	});
}

/** A day spoken in full: "Tuesday, November 24". */
export function fullDate(day: string): string {
	const [, month, date] = day.split('-').map(Number);
	return `${WEEKDAYS[weekdayOf(dayFromIso(day)) - 1]}, ${MONTHS[month - 1]} ${date}`;
}

// ---- Weight ---------------------------------------------------------------------------

export const rangeLabel = (range: WeightRange): string => (range === 0 ? 'All' : `${range} days`);

/** What a point of the weight chart is, in words: a reading, or the mean of several. */
export function chartPointText(point: ChartPoint, units: UnitSystem): string {
	const weight = `${weightInUnits(point.kg, units).toFixed(1)} ${weightUnit(units)}`;
	if (point.readings === 1) return `${shortDate(point.from)}: ${weight}`;
	return `${shortDate(point.from)} to ${shortDate(point.to)}: ${weight}, the mean of ${point.readings} readings`;
}

/** Said under the chart when its points are means, not readings. */
export function stretchText(stretchDays: number): string | null {
	if (stretchDays <= 1) return null;
	const stretch = stretchDays === 7 ? 'a week' : `${stretchDays} days`;
	return `There are too many readings to draw one by one, so each point is the mean of ${stretch} of them.`;
}

/** What the last week's readings show beside the month before, one sentence per thing shown. */
export function weightNoteLines(note: WeightNote | null, units: UnitSystem): string[] {
	if (!note) return [];
	const lines: string[] = [];
	if (note.shiftKg !== null && !isLevel(note.shiftKg, units)) {
		lines.push(`The last 7 days average ${weightAmount(note.shiftKg, units)} ${side(note.shiftKg)} the 30 days before.`);
	}
	if (note.steady) {
		lines.push(`The ${note.steady.readings} readings of the last 7 days are within ${weightAmount(note.steady.spreadKg, units)} of each other.`);
	}
	return lines;
}

/** Where the latest reading stands against the goal weight: "8.4 lb above the goal of 170.0 lb". */
export function goalText(latestKg: number, goalKg: number, units: UnitSystem): string | null {
	if (goalKg <= 0) return null;
	const goal = `${weightInUnits(goalKg, units).toFixed(1)} ${weightUnit(units)}`;
	const gap = latestKg - goalKg;
	if (isLevel(gap, units)) return `At the goal of ${goal}`;
	return `${weightAmount(gap, units)} ${side(gap)} the goal of ${goal}`;
}

// ---- Runs --------------------------------------------------------------------------------

/** "12 days", "1 day". */
export const runLength = days;
