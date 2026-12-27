// The athlete's own photo of a meal: how small it is made before it is kept,
// and the checks both ends apply to one being sent.
//
// A photo is taken to be read by the model. Afterwards a smaller copy is kept
// with the meal, on the server, in a folder beside the database. It is never in
// the database and never in the browser's storage.

import type { Read } from './meal.ts';

/**
 * How small a kept photo is made on the phone: its shorter side in pixels, and
 * the JPEG quality. Enough to recognise the plate on a phone's screen, at a
 * few tens of kilobytes; the copy sent to the model is larger (768 at 0.85)
 * because the model has to read portions from it.
 */
export const KEPT_SHORT_SIDE = 600;
export const KEPT_QUALITY = 0.7;

/**
 * The most a kept photo may weigh. A photo made as above is usually well under
 * it (a detailed landscape came to about 80 KB), but a very busy or very long
 * picture can go over, so the phone presses harder before it gives up.
 */
export const MAX_PHOTO_BYTES = 200_000;
/** The qualities tried in turn until a kept photo fits. */
export const KEPT_QUALITIES = [KEPT_QUALITY, 0.55, 0.4] as const;

/**
 * The first of `make(quality)` that weighs no more than `limit`, trying each
 * quality in turn, or the last one made when none fits (the server then says
 * it is too large to keep).
 */
export async function firstThatFits<T extends { size: number }>(
	make: (quality: number) => Promise<T>,
	limit: number = MAX_PHOTO_BYTES,
	qualities: readonly number[] = KEPT_QUALITIES
): Promise<T> {
	let made = await make(qualities[0]);
	for (const quality of qualities.slice(1)) {
		if (made.size <= limit) break;
		made = await make(quality);
	}
	return made;
}

/** A stored photo's file name: a UUID the server minted, and `.jpg`. Nothing else is ever a photo's name. */
const PHOTO_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$/;
export const isPhotoName = (v: unknown): v is string => typeof v === 'string' && PHOTO_NAME.test(v);

/** Where the phone asks this server for a kept photo. */
export const photoUrl = (name: string): string => `/api/food/photos/${name}`;

const refuse = (message: string): { ok: false; message: string } => ({ ok: false, message });

/** How many bytes a base64 text decodes to. */
export function base64Bytes(base64: string): number {
	const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
	return Math.floor((base64.length * 3) / 4) - padding;
}

/**
 * A photo as sent (`{ image: <base64 JPEG> }`), checked before anything is
 * written: it must be base64, start as a JPEG does, and be no larger than a
 * kept photo may be.
 */
export function readPhotoUpload(raw: unknown): Read<string> {
	const image = typeof raw === 'object' && raw !== null ? (raw as { image?: unknown }).image : undefined;
	if (typeof image !== 'string' || image === '') return refuse('There was no photo in that request.');
	// `/9j/` is how the bytes FF D8 FF, which every JPEG starts with, read in base64.
	if (!image.startsWith('/9j/') || image.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) {
		return refuse('That photo could not be read as a JPEG.');
	}
	if (base64Bytes(image) > MAX_PHOTO_BYTES) return refuse('That photo is too large to keep.');
	return { ok: true, value: image };
}

/** "37 KB", "2.4 MB": a size on disk, for the settings page. */
export function sizeText(bytes: number): string {
	if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
	return `${(bytes / 1_000_000).toFixed(1)} MB`;
}
