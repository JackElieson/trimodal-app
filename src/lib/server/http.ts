// The small JSON conventions the API routes share. Every answer is an object
// with `ok`; a refusal carries the sentence to show the athlete.

import { WriteRefused } from './strength.ts';

export const ok = (data: Record<string, unknown> = {}, status = 200) =>
	Response.json({ ok: true, ...data }, { status });

export const refuse = (status: number, message: string, data: Record<string, unknown> = {}) =>
	Response.json({ ok: false, message, ...data }, { status });

/** The request body as JSON, or undefined when it is not JSON. */
export async function readJson(request: Request): Promise<unknown> {
	try {
		return await request.json();
	} catch {
		return undefined;
	}
}

/** Runs a write, turning a refusal into its response. */
export function answering(run: () => Response): Response {
	try {
		return run();
	} catch (e) {
		if (e instanceof WriteRefused) return refuse(e.status, e.message);
		throw e;
	}
}
