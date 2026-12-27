// A stand-in for Garmin's Personal API, as its published document describes
// it: the token exchange, bearer checks, paging, and the per-call range caps
// (a range over the cap is refused with 400, as Garmin does).

export interface FakeGarminData {
	key: string;
	activities: Array<Record<string, unknown>>;
	types?: Array<{ key: string; parent?: string }>;
	summaries?: Array<Record<string, unknown>>;
	hrv?: Array<Record<string, unknown>>;
	sleep?: Array<Record<string, unknown>>;
	vo2?: Array<Record<string, unknown>>;
	zones?: Array<Record<string, unknown>>;
	weights?: Array<Record<string, unknown>>;
	/** What the athlete rated on the watch, by activity id. Only an activity's own page carries it. */
	ratings?: Record<string, { rpe?: number; feel?: number }>;
}

const DAY_MS = 86_400_000;
const daysBetween = (from: string, to: string) =>
	Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
const within = (day: unknown, from: string, to: string) =>
	typeof day === 'string' && day >= from && day <= to;

const jwt = (expSec: number) =>
	['h', Buffer.from(JSON.stringify({ exp: expSec })).toString('base64url'), 's'].join('.');

export function fakeGarmin(data: FakeGarminData, clock: () => number = Date.now) {
	const calls: string[] = [];
	const tokens = new Set<string>();
	/** Statuses to answer with before behaving, per path prefix: for testing retries. */
	const stumbles: Array<{ prefix: string; status: number }> = [];
	let issued = 0;

	const json = (body: unknown, status = 200) =>
		new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

	const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(String(input));
		const path = url.pathname;
		const auth = new Headers(init?.headers).get('authorization') ?? '';
		calls.push(`${init?.method ?? 'GET'} ${path}${url.search}`);

		const stumble = stumbles.findIndex((s) => path.startsWith(s.prefix));
		if (stumble >= 0) {
			const [{ status }] = stumbles.splice(stumble, 1);
			return new Response('slow down', { status });
		}

		if (path.endsWith('/personal-api-key/token')) {
			if (init?.method !== 'POST' || auth !== `ApiKey ${data.key}`) return new Response('no', { status: 401 });
			const token = jwt(Math.floor(clock() / 1000) + 86_400) + `.${++issued}`;
			tokens.add(token);
			return new Response(token);
		}
		if (!auth.startsWith('Bearer ') || !tokens.has(auth.slice(7))) return new Response('', { status: 401 });

		const q = url.searchParams;
		const tooLong = (from: string, to: string, cap: number) => daysBetween(from, to) > cap;

		if (path === '/activity-service/activity/activityTypes/simple') return json(data.types ?? []);
		if (path === '/biometric-service/heartRateZones/v2') return json(data.zones ?? []);
		const detail = /^\/activity-service\/activity\/(\d+)$/.exec(path);
		if (detail) {
			const activity = data.activities.find((a) => String(a.activityId) === detail[1]);
			if (!activity) return json({ message: 'no such activity' }, 404);
			const rating = data.ratings?.[detail[1]];
			return json({
				activityId: activity.activityId,
				summaryDTO: {
					duration: activity.duration,
					...(rating?.rpe === undefined ? {} : { directWorkoutRpe: rating.rpe }),
					...(rating?.feel === undefined ? {} : { directWorkoutFeel: rating.feel })
				}
			});
		}
		if (path === '/activitylist-service/activities/search/activities') {
			const from = q.get('startDate') ?? '0000-00-00';
			const to = q.get('endDate') ?? '9999-99-99';
			const start = Number(q.get('start') ?? 0);
			const limit = Number(q.get('limit') ?? 99);
			const local = (a: Record<string, unknown>) => String(a.startTimeLocal ?? a.startTimeGMT).slice(0, 10);
			const hits = data.activities
				.filter((a) => within(local(a), from, to))
				.sort((a, b) => String(a.startTimeGMT).localeCompare(String(b.startTimeGMT)));
			if (q.get('sortOrder') !== 'asc') hits.reverse();
			return json(hits.slice(start, start + limit));
		}
		if (path === '/usersummary-service/v2/dailysummaries') {
			const [from, to] = [q.get('startDate')!, q.get('endDate')!];
			if (tooLong(from, to, 366)) return json({ message: 'range' }, 400);
			return json({ data: (data.summaries ?? []).filter((d) => within(d.calendarDate, from, to)) });
		}
		if (path === '/sleep-service/sleep/dailySleepSummariesByDate') {
			const [from, to] = [q.get('startDate')!, q.get('endDate')!];
			if (tooLong(from, to, 31)) return json({ message: 'range' }, 400);
			return json((data.sleep ?? []).filter((d) => within(d.calendarDate, from, to)));
		}
		const ranged = /^\/(hrv-service\/hrv\/daily|metrics-service\/metrics\/maxmet\/daily|weight-service\/weight\/all)\/(\d{4}-\d\d-\d\d)\/(\d{4}-\d\d-\d\d)$/.exec(path);
		if (ranged) {
			const [, family, from, to] = ranged;
			if (family.startsWith('hrv')) {
				if (tooLong(from, to, 31)) return json({ message: 'range' }, 400);
				return json({ hrvSummaries: (data.hrv ?? []).filter((d) => within(d.calendarDate, from, to)) });
			}
			if (family.startsWith('metrics')) {
				if (tooLong(from, to, 31)) return json({ message: 'range' }, 400);
				return json((data.vo2 ?? []).filter((d) => within((d.generic as { calendarDate?: string })?.calendarDate, from, to)));
			}
			if (tooLong(from, to, 364)) return json({ message: 'range' }, 400);
			return json((data.weights ?? []).filter((d) => within(d.calendarDate, from, to)));
		}
		return json({ message: 'no such path' }, 404);
	}) as typeof fetch;

	return {
		fetch: fetchImpl,
		calls,
		/** Makes the next request under `prefix` answer `status` instead. */
		stumble: (prefix: string, status: number) => stumbles.push({ prefix, status }),
		tokensIssued: () => issued,
		revokeTokens: () => tokens.clear()
	};
}

const pad = (n: number) => String(n).padStart(2, '0');
/** `yyyy-MM-dd HH:mm:ss` in GMT, as Garmin writes it. */
export const gmt = (ms: number) => {
	const d = new Date(ms);
	return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
};

let nextId = 9_000_000_000;
/** A watch activity as the search returns it. Local time is taken as GMT-7. */
export function watchActivity(over: {
	startMs: number;
	typeKey?: string;
	minutes?: number;
	[key: string]: unknown;
}): Record<string, unknown> {
	const { startMs, typeKey = 'running', minutes = 30, ...rest } = over;
	return {
		activityId: nextId++,
		activityName: typeKey,
		startTimeGMT: gmt(startMs),
		startTimeLocal: gmt(startMs - 7 * 3_600_000),
		activityType: { typeId: 1, typeKey, parentTypeId: 17 },
		duration: minutes * 60,
		elapsedDuration: minutes * 60 + 45,
		...rest
	};
}
