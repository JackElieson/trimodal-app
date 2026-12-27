// Calendar days, with no time zone attached.
//
// Every load series in the model is day-by-day in the athlete's own calendar.
// The Flutter app got that from `DateTime.toLocal()` on the phone; a server has
// no "local", so the conversion from an instant to the athlete's day happens
// once, here, with an explicit IANA zone — and everything downstream works in
// plain day numbers. Day arithmetic is then integer arithmetic, which is also
// what makes it immune to daylight-saving changes (a local-midnight difference
// across one is 23 or 25 hours, not 24).

/** A civil calendar day: whole days since 1970-01-01. */
export type Day = number;

const MS_PER_DAY = 86_400_000;

/** The day for a calendar date. Out-of-range parts roll over (day 0, month 13). */
export function dayFromYmd(year: number, month: number, day: number): Day {
	return Math.floor(Date.UTC(year, month - 1, day) / MS_PER_DAY);
}

export function ymdOfDay(day: Day): { year: number; month: number; day: number } {
	const d = new Date(day * MS_PER_DAY);
	return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** `YYYY-MM-DD`. */
export function isoOfDay(day: Day): string {
	return new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Parses `YYYY-MM-DD`. Throws on anything else: a bad date must not become day NaN. */
export function dayFromIso(iso: string): Day {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
	if (!m) throw new RangeError(`Not a YYYY-MM-DD date: ${iso}`);
	return dayFromYmd(Number(m[1]), Number(m[2]), Number(m[3]));
}

/** ISO weekday: Monday = 1 … Sunday = 7. */
export function weekdayOf(day: Day): number {
	// 1970-01-01 was a Thursday (4).
	return ((((day + 3) % 7) + 7) % 7) + 1;
}

export const MONDAY = 1;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
	let f = formatters.get(timeZone);
	if (!f) {
		f = new Intl.DateTimeFormat('en-US', {
			timeZone,
			calendar: 'gregory',
			year: 'numeric',
			month: 'numeric',
			day: 'numeric'
		});
		formatters.set(timeZone, f);
	}
	return f;
}

/** The calendar day an instant falls on for someone living in `timeZone`. */
export function dayOfInstant(epochMs: number, timeZone: string): Day {
	let year = 0;
	let month = 0;
	let day = 0;
	for (const part of formatterFor(timeZone).formatToParts(epochMs)) {
		if (part.type === 'year') year = Number(part.value);
		else if (part.type === 'month') month = Number(part.value);
		else if (part.type === 'day') day = Number(part.value);
	}
	return dayFromYmd(year, month, day);
}

/** The time zone this process runs in. A default for tools, never for a user. */
export function systemTimeZone(): string {
	return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

const clockFormatters = new Map<string, Intl.DateTimeFormat>();

/** What the clock on the wall reads at an instant in `timeZone`, as if it were UTC. */
function wallClockAsUtc(epochMs: number, timeZone: string): number {
	let f = clockFormatters.get(timeZone);
	if (!f) {
		f = new Intl.DateTimeFormat('en-US', {
			timeZone,
			calendar: 'gregory',
			hourCycle: 'h23',
			year: 'numeric',
			month: 'numeric',
			day: 'numeric',
			hour: 'numeric',
			minute: 'numeric',
			second: 'numeric'
		});
		clockFormatters.set(timeZone, f);
	}
	const part: Record<string, number> = {};
	for (const p of f.formatToParts(epochMs)) if (p.type !== 'literal') part[p.type] = Number(p.value);
	return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second);
}

/**
 * The instant at which the clock on the wall in `timeZone` reads the given
 * date and time. A time that never happened (inside a spring-forward gap)
 * lands an hour later; one that happened twice takes the first.
 */
export function instantOfWallTime(
	wall: { year: number; month: number; day: number; hour?: number; minute?: number; second?: number; ms?: number },
	timeZone: string
): number {
	const ms = wall.ms ?? 0;
	const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour ?? 0, wall.minute ?? 0, wall.second ?? 0);
	// The zone's offset at the instant is what we are solving for. Reading it at
	// the wall time taken as UTC, then again at the answer that gives, settles it
	// except around a clock change, where the two readings disagree.
	const first = asUtc - (wallClockAsUtc(asUtc, timeZone) - asUtc);
	const second = asUtc - (wallClockAsUtc(first, timeZone) - first);
	const reads = (at: number) => wallClockAsUtc(at, timeZone) === asUtc;
	let guess: number;
	if (reads(first) && reads(second)) guess = Math.min(first, second);
	else if (reads(first)) guess = first;
	else if (reads(second)) guess = second;
	// No instant reads this time: the clocks skipped it. Take the later answer,
	// which is the same moment read on the clock after the change.
	else guess = Math.max(first, second);
	// A time that happened twice has two answers an hour apart; prefer the earlier.
	if (reads(guess - 3_600_000)) guess -= 3_600_000;
	return guess + ms;
}

/** Whether `iso` is a real calendar date written `YYYY-MM-DD`. */
export function isIsoDay(iso: unknown): iso is string {
	if (typeof iso !== 'string') return false;
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
	if (!m) return false;
	return isoOfDay(dayFromYmd(Number(m[1]), Number(m[2]), Number(m[3]))) === iso;
}

/** Whether `month` is a calendar month written `YYYY-MM`. */
export function isIsoMonth(month: unknown): month is string {
	return typeof month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
}

/** The first and last days of a `YYYY-MM` month, as `YYYY-MM-DD`. */
export function monthBounds(month: string): { first: string; last: string } {
	const [year, m] = month.split('-').map(Number);
	// Day 0 of the next month is the last day of this one.
	return { first: isoOfDay(dayFromYmd(year, m, 1)), last: isoOfDay(dayFromYmd(year, m + 1, 0)) };
}
