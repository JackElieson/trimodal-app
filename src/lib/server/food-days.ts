// Which days of the food log are whole: what the athlete has said about a
// day, what the watch counted burned on it, and the two put through the rule
// in `core/food/whole-day.ts`. Only what the athlete said is stored; how a day
// is read is worked out each time.

import { and, eq, gte, isNotNull, lte } from 'drizzle-orm';
import { dayFromIso, dayOfInstant } from '../core/days.ts';
import type { BurnedCount } from '../core/food/balance.ts';
import type { DayTotals } from '../core/food/meal.ts';
import { partDays, readDay, type DayReading, type Logged } from '../core/food/whole-day.ts';
import type { AppDb } from './db/client.ts';
import { dailyReadings, foodDays } from './db/schema.ts';
import { timeZoneOf } from './food.ts';

/** What the athlete has said about each day from `from` to `to`. */
export function saidOf(db: AppDb, userId: string, from: string, to: string): Map<string, Logged> {
	const rows = db
		.select({ day: foodDays.day, logged: foodDays.logged })
		.from(foodDays)
		.where(and(eq(foodDays.userId, userId), gte(foodDays.day, from), lte(foodDays.day, to)))
		.all();
	return new Map(rows.map((r) => [r.day, r.logged]));
}

/**
 * What the watch counted burned on each day from `from` to `to`: the total,
 * and its resting and active parts where the watch gave them.
 *
 * Only a count read after its day was over is given. One read during its own
 * day is that day so far, and it stays in the table until the next sync reads
 * the day again; food set beside it would pass as a whole day too easily.
 */
export function countsOf(db: AppDb, userId: string, from: string, to: string): Map<string, BurnedCount> {
	const timeZone = timeZoneOf(db, userId);
	const rows = db
		.select({
			day: dailyReadings.day,
			kcal: dailyReadings.kcalTotal,
			resting: dailyReadings.kcalResting,
			active: dailyReadings.kcalActive,
			readAt: dailyReadings.updatedAt
		})
		.from(dailyReadings)
		.where(
			and(
				eq(dailyReadings.userId, userId),
				isNotNull(dailyReadings.kcalTotal),
				gte(dailyReadings.day, from),
				lte(dailyReadings.day, to)
			)
		)
		.all();
	const out = new Map<string, BurnedCount>();
	for (const row of rows) {
		if (row.kcal === null || row.kcal <= 0) continue;
		if (dayOfInstant(row.readAt.getTime(), timeZone) > dayFromIso(row.day)) {
			out.set(row.day, { total: row.kcal, resting: row.resting, active: row.active });
		}
	}
	return out;
}

/** The totals of `countsOf`: what a day's food is read against. */
export function burnedOf(db: AppDb, userId: string, from: string, to: string): Map<string, number> {
	return new Map([...countsOf(db, userId, from, to)].map(([day, count]) => [day, count.total]));
}

/** The days of `log` read as part-logged. `from` and `to` bound the days the log covers. */
export function partDaysOf(
	db: AppDb,
	userId: string,
	args: { log: ReadonlyMap<string, DayTotals>; from: string; to: string; today: string; target: number }
): Set<string> {
	return partDays({
		log: args.log,
		today: args.today,
		target: args.target,
		burned: burnedOf(db, userId, args.from, args.to),
		said: saidOf(db, userId, args.from, args.to)
	});
}

/** How one day is read, and why. Null when no food is logged on it. */
export function readingOfDay(
	db: AppDb,
	userId: string,
	args: { day: string; totals: DayTotals; today: string; target: number }
): DayReading | null {
	return readDay({
		day: args.day,
		today: args.today,
		totals: args.totals,
		said: saidOf(db, userId, args.day, args.day).get(args.day),
		burned: burnedOf(db, userId, args.day, args.day).get(args.day),
		target: args.target
	});
}

/**
 * Records what the athlete says about a day, over anything said before. Null
 * takes it back, and the day is read by the rule again.
 */
export function sayLogged(db: AppDb, userId: string, day: string, logged: Logged | null, now: Date): void {
	if (logged === null) {
		db.delete(foodDays)
			.where(and(eq(foodDays.userId, userId), eq(foodDays.day, day)))
			.run();
		return;
	}
	db.insert(foodDays)
		.values({ userId, day, logged, updatedAt: now })
		.onConflictDoUpdate({ target: [foodDays.userId, foodDays.day], set: { logged, updatedAt: now } })
		.run();
}
