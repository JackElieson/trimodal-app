// What the Food trends page is shown: gathered from the log each time it is
// asked for, and worked out by the pure rules in `core/food/trends.ts`.
// Nothing here is stored. Which days are whole is read each time too
// (`food-days.ts`), so a day changes sides as soon as its food does.

import { and, asc, eq, gte, isNull, lte } from 'drizzle-orm';
import { dayFromIso, isoOfDay, monthBounds } from '../core/days.ts';
import type { UnitSystem } from '../core/enums.ts';
import {
	calorieMark,
	foodPatterns,
	isLogged,
	proteinRun,
	weekFindings,
	weekOf,
	weightChange,
	weightNote,
	type CalendarMark,
	type Finding,
	type FoodPatterns,
	type Goals,
	type ProteinRun,
	type Week,
	type WeightChange,
	type WeightNote,
	type WeightPoint
} from '../core/food/trends.ts';
import type { AppDb } from './db/client.ts';
import { foodLogs, weightEntries } from './db/schema.ts';
import { partDaysOf } from './food-days.ts';
import { dayTotals, loadPlan, preferencesOf, todayFor } from './food.ts';

/** How many days back "what you eat" looks, today included. */
export const PATTERN_DAYS = 30;

export interface CalendarMonth {
	/** `YYYY-MM`. */
	month: string;
	/** A mark for each day of the month that has food logged. */
	marks: Record<string, CalendarMark>;
}

export interface FoodTrends {
	today: string;
	units: UnitSystem;
	weekStart: number;
	goals: Goals;
	/** The first day with any food logged; null when there is none at all. */
	earliest: string | null;
	week: Week;
	findings: Finding[];
	protein: ProteinRun;
	/** Every day's weight, oldest first: the last reading of each day, whoever took it. */
	weights: WeightPoint[];
	weightChange: { week: WeightChange | null; month: WeightChange | null };
	weightNote: WeightNote | null;
	/** Zero when the plan has none. */
	weightGoalKg: number;
	patterns: FoodPatterns;
	patternDays: number;
	/** The month today is in. */
	month: CalendarMonth;
}

function goalsOf(db: AppDb, userId: string): { goals: Goals; weightGoalKg: number } {
	const plan = loadPlan(db, userId);
	return {
		goals: { calories: plan.targets.calories, protein: plan.targets.protein, direction: plan.inputs.direction },
		weightGoalKg: plan.inputs.weightGoalKg
	};
}

/** One weight per day, oldest first: the last one measured on a day stands for it. */
export function weightHistory(db: AppDb, userId: string, through: string): WeightPoint[] {
	const rows = db
		.select({ day: weightEntries.day, kg: weightEntries.weightKg })
		.from(weightEntries)
		.where(and(eq(weightEntries.userId, userId), lte(weightEntries.day, through)))
		.orderBy(asc(weightEntries.day), asc(weightEntries.measuredAt))
		.all();
	const out: WeightPoint[] = [];
	for (const row of rows) {
		if (!(row.kg > 0)) continue;
		if (out.at(-1)?.day === row.day) out[out.length - 1] = row;
		else out.push(row);
	}
	return out;
}

function marksOf(db: AppDb, userId: string, month: string, goals: Goals, today: string): CalendarMonth {
	const { first, last } = monthBounds(month);
	const to = last < today ? last : today;
	const log = dayTotals(db, userId, first, to);
	const part = partDaysOf(db, userId, { log, from: first, to, today, target: goals.calories });
	const marks: Record<string, CalendarMark> = {};
	for (const [day, totals] of log) {
		const mark = calorieMark(totals, goals, part.has(day));
		if (mark) marks[day] = mark;
	}
	return { month, marks };
}

/** One month of the calendar, judged against the targets as they are now. */
export function loadCalendarMonth(db: AppDb, userId: string, month: string, now: Date): CalendarMonth {
	return marksOf(db, userId, month, goalsOf(db, userId).goals, todayFor(db, userId, now));
}

export function loadFoodTrends(db: AppDb, userId: string, now: Date): FoodTrends {
	const today = todayFor(db, userId, now);
	const { goals, weightGoalKg } = goalsOf(db, userId);
	// The whole log by day: one grouped read, and a run or a first is then true of all of it.
	const log = dayTotals(db, userId, '0000-01-01', today);
	let earliest: string | null = null;
	for (const [day, totals] of log) if (isLogged(totals) && (earliest === null || day < earliest)) earliest = day;

	const part = partDaysOf(db, userId, { log, from: '0000-01-01', to: today, today, target: goals.calories });

	const weights = weightHistory(db, userId, today);
	const week = weekOf(today, log, goals, part);
	const names = db
		.select({ name: foodLogs.name, day: foodLogs.day })
		.from(foodLogs)
		.where(
			and(
				eq(foodLogs.userId, userId),
				isNull(foodLogs.deletedAt),
				gte(foodLogs.day, isoOfDay(dayFromIso(today) - (PATTERN_DAYS - 1))),
				lte(foodLogs.day, today)
			)
		)
		.orderBy(asc(foodLogs.loggedAt), asc(foodLogs.createdAt))
		.all();

	return {
		today,
		...preferencesOf(db, userId),
		goals,
		earliest,
		week,
		findings: weekFindings({ today, log, goals, week, weights, part }),
		protein: proteinRun(today, log, goals.protein),
		weights,
		weightChange: { week: weightChange(weights, today, 7), month: weightChange(weights, today, 30) },
		weightNote: weightNote(weights, today),
		weightGoalKg,
		patterns: foodPatterns(names),
		patternDays: PATTERN_DAYS,
		month: marksOf(db, userId, today.slice(0, 7), goals, today)
	};
}
