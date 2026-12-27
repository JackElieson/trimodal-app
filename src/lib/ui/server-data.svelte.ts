// A page's data, asked of the server when the page opens. History is not kept
// on the phone, so a page that needs it says plainly when the server cannot be
// reached, and offers to try again.

export interface ServerData<T> {
	readonly data: T | null;
	readonly loading: boolean;
	/** Why there is nothing to show, in words; null while there is no failure. */
	readonly failed: string | null;
	load(): Promise<void>;
}

export const UNREACHABLE = "Can't reach the server, so this could not be loaded.";

/** `pick` takes the page's part out of the server's answer. */
export function serverData<T>(url: () => string, pick: (answer: Record<string, unknown>) => unknown): ServerData<T> {
	let data = $state<T | null>(null);
	let loading = $state(true);
	let failed = $state<string | null>(null);

	async function load() {
		loading = true;
		failed = null;
		try {
			const response = await fetch(url(), { signal: AbortSignal.timeout(8000) });
			const answer = (await response.json()) as Record<string, unknown>;
			if (answer.ok !== true) {
				// The server answered, and said no: its sentence is the reason.
				failed = typeof answer.message === 'string' ? answer.message : UNREACHABLE;
			} else {
				data = pick(answer) as T;
			}
		} catch {
			failed = UNREACHABLE;
		}
		loading = false;
	}

	return {
		get data() {
			return data;
		},
		get loading() {
			return loading;
		},
		get failed() {
			return failed;
		},
		load
	};
}
