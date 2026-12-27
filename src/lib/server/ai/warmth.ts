// When the model is loaded ahead of a scan, and when it is handed back.
//
// A home server lets an idle model go, and reading it back off disk is most of
// what makes the first scan of a sitting feel broken. So when a scan becomes
// likely (the Add food page opens) the load is started in the background, if
// the settings ask for the model to be kept loaded. If they do not, the
// model is handed back soon after each scan instead: the machine running it
// may be wanted for something else.

import { ModelServer } from './provider.ts';
import { readAiSettings, type AiSettings } from './settings.ts';

/** The model is held ten minutes; warming again inside five changes nothing. */
export const MIN_WARM_INTERVAL_MS = 5 * 60_000;

// Kept on globalThis so the dev server's module reloads do not forget it.
const holder = globalThis as typeof globalThis & { __trimodalLastWarm?: number };

type Build = (settings: AiSettings) => Pick<ModelServer, 'warmUp' | 'release'>;
const build: Build = (settings) => new ModelServer(settings);

/** Starts a warm-up if one is due. Returns at once; the request runs on its own and cannot fail loudly. */
export function warmIfDue(nowMs: number, settings: AiSettings | null = readAiSettings(), make: Build = build): boolean {
	if (!settings || !settings.keepLoaded) return false;
	const last = holder.__trimodalLastWarm;
	if (last !== undefined && nowMs - last < MIN_WARM_INTERVAL_MS) return false;
	holder.__trimodalLastWarm = nowMs;
	void make(settings).warmUp();
	return true;
}

/** Hands the model back after a scan, when it is not to be kept loaded. Returns at once. */
export function releaseIfWanted(settings: AiSettings | null = readAiSettings(), make: Build = build): boolean {
	if (!settings || settings.keepLoaded) return false;
	void make(settings).release();
	return true;
}

/** Forgets the last warm-up: a new model or a new server has nothing warm about it. */
export function resetWarmth(): void {
	holder.__trimodalLastWarm = undefined;
}
