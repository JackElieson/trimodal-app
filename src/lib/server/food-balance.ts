// What the Balance view of Food is shown: the food log, the watch's count of
// calories burned, the sessions and the weigh-ins, gathered each time it is
// asked for and worked out by the pure rules in `core/food/balance.ts`.
// Nothing here is stored.

import { and, eq, gte, isNull, lt } from 'drizzle-orm';
import { dayFromIso, dayOfInstant, isoOfDay } from '../core/days.ts';
import type { UnitSystem } from '../core/enums.ts';
import {
	BALANCE_DAYS,
	BALANCE_WEEK_DAYS,
	SCALE_REACH_DAYS,
	balanceDays,
	burnedMean,
	byKind,
	freshWeight,
	scaleCheck,
	weekBalance,
	type BurnedMean,
	type DaySession,
	type KindRow,
	type ScaleCheck,
	type WeekBalance
} from '../core/food/balance.ts';
import { roundWhole } from '../core/food/nutrients.ts';
import { rateEnergyPerDay, type WeightDirection } from '../core/food/plan.ts';
import type { WeightPoint } from '../core/food/trends.ts';
import type { AppDb } from './db/client.ts';
import { sessions, strengthSessions } from './db/schema.ts';
import { countsOf, partDaysOf } from './food-days.ts';
import { weightHistory } from './food-trends.ts';
import { dayTotals, loadPlan, preferencesOf, timeZoneOf, todayFor } from './food.ts';

const MS_PER_DAY = 86_400_000;

export interface FoodBalance {
	today: string;
	units: UnitSystem;
	/** Zero is "no target". */
	goals: { calories: number; protein: number };
	/**
	 * The plan's direction and weekly rate, and what that rate comes to in kcal
	 * a day (unsigned). `perDay` is null when maintaining or when no rate is set.
	 */
	plan: { direction: WeightDirection; kgPerWeek: number; perDay: number | null };
	/** The seven days before today. */
	week: WeekBalance;
	/** The twenty-eight days before today. */
	month: {
		from: string;
		to: string;
		/** Days the watch has a full count for. */
		counted: number;
		burned: BurnedMean | null;
		kinds: KindRow[];
	};
	scale: ScaleCheck;
	/** The latest weigh-in, when it is recent enough to set protein against. */
	weight: WeightPoint | null;
}

/**
 * Every live session from `from` to `to`, by the athlete's day it started on,
 * in the order they were done. Lifting logged set by set and lifting known
 * only from the watch are both `strength`.
 */
export function sessionsByDay(db: AppDb, userId: string, from: string, to: string): Map<string, DaySession[]> {
	const timeZone = timeZoneOf(db, userId);
	// A day wider at each end than any zone can move a day, then cut to the athlete's own days below.
	const after = new Date((dayFromIso(from) - 1) * MS_PER_DAY);
	const before = new Date((dayFromIso(to) + 2) * MS_PER_DAY);
	const cardio = db
		.select({ sport: sessions.sport, start: sessions.startTime, minutes: sessions.durationMin })
		.from(sessions)
		.where(
			and(eq(sessions.userId, userId), isNull(sessions.deletedAt), gte(sessions.startTime, after), lt(sessions.startTime, before))
		)
		.all();
	const lifting = db
		.select({ start: strengthSessions.startTime, minutes: strengthSessions.durationMin })
		.from(strengthSessions)
		.where(
			and(
				eq(strengthSessions.userId, userId),
				isNull(strengthSessions.deletedAt),
				gte(strengthSessions.startTime, after),
				lt(strengthSessions.startTime, before)
			)
		)
		.all();
	const all = [...cardio, ...lifting.map((s) => ({ ...s, sport: 'strength' as const }))].sort(
		(a, b) => a.start.getTime() - b.start.getTime()
	);
	const out = new Map<string, DaySession[]>();
	for (const session of all) {
		const day = isoOfDay(dayOfInstant(session.start.getTime(), timeZone));
		if (day < from || day > to) continue;
		const list = out.get(day);
		const entry = { sport: session.sport, minutes: session.minutes };
		if (list) list.push(entry);
		else out.set(day, [entry]);
	}
	return out;
}

export function loadFoodBalance(db: AppDb, userId: string, now: Date): FoodBalance {
	const today = todayFor(db, userId, now);
	const { units } = preferencesOf(db, userId);
	const plan = loadPlan(db, userId);
	const goals = { calories: plan.targets.calories, protein: plan.targets.protein };

	// Every stretch ends yesterday: today's food is unfinished and its count is still running.
	const end = isoOfDay(dayFromIso(today) - 1);
	const reach = Math.max(BALANCE_DAYS, SCALE_REACH_DAYS);
	const from = isoOfDay(dayFromIso(end) - (reach - 1));

	const log = dayTotals(db, userId, from, end);
	const days = balanceDays({
		end,
		count: reach,
		log,
		part: partDaysOf(db, userId, { log, from, to: end, today, target: goals.calories }),
		burned: countsOf(db, userId, from, end),
		sessions: sessionsByDay(db, userId, from, end),
		proteinTarget: goals.protein
	});
	const month = days.slice(-BALANCE_DAYS);
	const weights = weightHistory(db, userId, today);
	const { direction, changeKgPerWeek } = plan.inputs;

	return {
		today,
		units,
		goals,
		plan: {
			direction,
			kgPerWeek: changeKgPerWeek,
			perDay:
				direction !== 'maintain' && changeKgPerWeek > 0
					? roundWhole(rateEnergyPerDay(changeKgPerWeek, units === 'imperial'))
					: null
		},
		week: weekBalance(days.slice(-BALANCE_WEEK_DAYS)),
		month: {
			from: month[0].day,
			to: end,
			counted: month.filter((d) => d.burned !== null).length,
			burned: burnedMean(month),
			kinds: byKind(month)
		},
		scale: scaleCheck({ today, weights, days }),
		weight: freshWeight(weights, today)
	};
}
