// The browser's half of reading a meal from a photo or a description: making
// the photo small enough to send, sending it, and following the model's
// progress as the server relays it.

import type { AnalysisFailure, AnalyzedMeal, PartialFood } from '../core/food/analysis.ts';
import { KEPT_SHORT_SIDE, firstThatFits } from '../core/food/photo.ts';

/** What is waiting to be read, handed from the Add food page to the page that shows the reading. */
export type PendingAnalysis = { day: string; photo: Blob } | { day: string; description: string };

// Held in memory only: a photo is not something to leave in the browser's storage.
// Reloading the page loses it, and the page then says there is nothing to read.
let waiting: PendingAnalysis | null = null;
export const setPendingAnalysis = (pending: PendingAnalysis | null): void => {
	waiting = pending;
};
export const pendingAnalysis = (): PendingAnalysis | null => waiting;

/** The shorter side a photo is shrunk to for the model. Vitto's figure, and what its prompt was measured with. */
const SHORT_SIDE = 768;

/**
 * A picture redrawn as a JPEG with its shorter side no more than `shortSide`
 * pixels. Redrawing also drops everything the camera wrote beside the
 * picture, such as where it was taken. Rejects when the file is not a picture.
 */
async function shrink(file: Blob, shortSide: number, quality: number): Promise<Blob> {
	const url = URL.createObjectURL(file);
	try {
		const image = new Image();
		image.src = url;
		await image.decode();
		const scale = Math.min(1, shortSide / Math.min(image.naturalWidth, image.naturalHeight));
		const canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
		canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
		const context = canvas.getContext('2d');
		if (!context) throw new Error('no canvas');
		context.drawImage(image, 0, 0, canvas.width, canvas.height);
		const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', quality));
		if (!blob) throw new Error('no picture');
		return blob;
	} finally {
		URL.revokeObjectURL(url);
	}
}

/**
 * A photo as the model is sent it: shorter side 768 pixels, quality 85. A
 * phone's 5 MB capture becomes about 100 KB, the biggest single lever on how
 * long a scan takes.
 */
export const shrinkForAnalysis = (file: Blob): Promise<Blob> => shrink(file, SHORT_SIDE, 0.85);

/**
 * A photo as it is kept with a meal: smaller again, since nothing has to read
 * portions from it, and pressed harder if it is still more than is kept.
 */
export const shrinkForKeeping = (file: Blob): Promise<Blob> => firstThatFits((quality) => shrink(file, KEPT_SHORT_SIDE, quality));

/** A file's bytes as base64, the way a photo travels in a JSON request. */
export function base64Of(blob: Blob): Promise<string> {
	return new Promise((done, fail) => {
		const reader = new FileReader();
		reader.onload = () => done(String(reader.result).replace(/^data:[^,]*,/, ''));
		reader.onerror = () => fail(reader.error);
		reader.readAsDataURL(blob);
	});
}

export type Progress =
	| { type: 'thinking'; characters: number }
	| { type: 'writing'; characters: number }
	| { type: 'draft'; food: PartialFood };

/** Where a reading has got to, before it ends. */
export type ReadingPhase = 'sending' | 'thinking' | 'writing';

/** The line that says what the model is doing, wherever a reading is shown. */
export function readingStatus(phase: ReadingPhase, seconds: number, photo: boolean, reasoning: number): string {
	if (phase === 'sending') {
		if (seconds >= 4) return 'Waiting for the model. One that was not loaded takes a while to start.';
		return photo ? 'Sending the photo to the model.' : 'Sending the description to the model.';
	}
	if (phase === 'thinking') return `The model is thinking: ${reasoning.toLocaleString('en-US')} characters of reasoning so far.`;
	return 'The model is writing its answer.';
}

export type Analyzed =
	| { ok: true; meal: AnalyzedMeal; note: string | null }
	| { ok: false; message: string; failure?: AnalysisFailure | 'cancelled' };

const LOST = 'The connection to the server was lost before the model answered.';
const UNREACHABLE = "Can't reach the server, so nothing was read.";

/**
 * Sends the photo or the description and follows the reading to its end.
 * `signal` stops it: the server then stops the model's request too.
 */
export async function runAnalysis(
	input: { photo: Blob } | { description: string },
	onProgress: (progress: Progress) => void,
	signal: AbortSignal
): Promise<Analyzed> {
	try {
		const body = 'photo' in input ? { image: await base64Of(input.photo) } : { description: input.description };
		const response = await fetch('/api/food/analyze', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body),
			signal
		});
		if (response.status === 413) return { ok: false, message: 'The server refused a photo this large.' };
		// A refusal before the model was asked is one JSON answer, not a stream.
		if (!response.ok || !response.body) {
			const answer = (await response.json().catch(() => ({}))) as { message?: unknown; failure?: AnalysisFailure };
			return { ok: false, message: typeof answer.message === 'string' ? answer.message : UNREACHABLE, failure: answer.failure };
		}
		const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
		let pending = '';
		for (;;) {
			const { done, value } = await reader.read();
			pending += done ? '\n' : value;
			const lines = pending.split('\n');
			pending = lines.pop() ?? '';
			for (const line of lines) {
				if (line.trim() === '') continue;
				const event = JSON.parse(line) as
					| Progress
					| { type: 'done'; meal: AnalyzedMeal; note: string | null }
					| { type: 'failed'; failure: AnalysisFailure; message: string };
				if (event.type === 'done') return { ok: true, meal: event.meal, note: event.note };
				if (event.type === 'failed') return { ok: false, message: event.message, failure: event.failure };
				onProgress(event);
			}
			if (done) return { ok: false, message: LOST };
		}
	} catch {
		if (signal.aborted) return { ok: false, message: 'Stopped.', failure: 'cancelled' };
		return { ok: false, message: LOST };
	}
}
