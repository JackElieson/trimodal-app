import { describe, expect, it } from 'vitest';
import { KEPT_QUALITY, MAX_PHOTO_BYTES, base64Bytes, firstThatFits, isPhotoName, photoUrl, readPhotoUpload, sizeText } from './photo.ts';

/** Base64 of `bytes` bytes that start as a JPEG does. */
const jpeg = (bytes: number) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(Math.max(0, bytes - 4), 7)]).toString('base64');

describe('a photo as sent', () => {
	it('is taken when it is a JPEG in base64 and small enough', () => {
		const image = jpeg(40_000);
		expect(readPhotoUpload({ image })).toEqual({ ok: true, value: image });
		expect(readPhotoUpload({ image: jpeg(MAX_PHOTO_BYTES) }).ok).toBe(true);
	});

	it('is refused when it is larger than a kept photo may be', () => {
		expect(readPhotoUpload({ image: jpeg(MAX_PHOTO_BYTES + 1) })).toEqual({ ok: false, message: 'That photo is too large to keep.' });
	});

	it('is refused when it is not a JPEG, or not base64', () => {
		const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(100)]).toString('base64');
		for (const image of [png, `${jpeg(100)}<script>`, '/9j/ not base64 at all', `data:image/jpeg;base64,${jpeg(100)}`, jpeg(100).slice(0, -1)]) {
			expect(readPhotoUpload({ image })).toEqual({ ok: false, message: 'That photo could not be read as a JPEG.' });
		}
	});

	it('is refused when there is none', () => {
		for (const raw of [undefined, null, {}, { image: '' }, { image: 42 }, 'photo', []]) {
			expect(readPhotoUpload(raw)).toEqual({ ok: false, message: 'There was no photo in that request.' });
		}
	});

	it('counts the bytes base64 stands for', () => {
		for (const n of [1, 2, 3, 4, 100, 101, 102]) expect(base64Bytes(Buffer.alloc(n).toString('base64'))).toBe(n);
	});
});

describe('a kept photo\'s name', () => {
	it('is a UUID and .jpg, and nothing else', () => {
		expect(isPhotoName('0b6de03e-1c2d-4e5f-8a9b-0123456789ab.jpg')).toBe(true);
		for (const bad of [
			'../0b6de03e-1c2d-4e5f-8a9b-0123456789ab.jpg',
			'0b6de03e-1c2d-4e5f-8a9b-0123456789ab.jpg/..',
			'0B6DE03E-1C2D-4E5F-8A9B-0123456789AB.jpg',
			'0b6de03e-1c2d-4e5f-8a9b-0123456789ab.png',
			'0b6de03e-1c2d-4e5f-8a9b-0123456789ab',
			'lookup.json',
			'',
			null,
			7
		]) {
			expect(isPhotoName(bad)).toBe(false);
		}
	});

	it('is asked for under the food API', () => {
		expect(photoUrl('0b6de03e-1c2d-4e5f-8a9b-0123456789ab.jpg')).toBe('/api/food/photos/0b6de03e-1c2d-4e5f-8a9b-0123456789ab.jpg');
	});
});

describe('a size on disk', () => {
	it('reads in kilobytes, then megabytes', () => {
		expect(sizeText(0)).toBe('0 KB');
		expect(sizeText(37_400)).toBe('37 KB');
		expect(sizeText(999_499)).toBe('999 KB');
		expect(sizeText(2_440_000)).toBe('2.4 MB');
	});
});

describe('making a photo small enough to keep', () => {
	/** An encoder whose output weighs `at[quality]` bytes, and which remembers what it was asked. */
	const encoder = (at: Record<number, number>) => {
		const asked: number[] = [];
		const make = async (quality: number) => {
			asked.push(quality);
			return { size: at[quality], quality };
		};
		return { asked, make };
	};

	it('keeps the first try when it fits, and tries nothing else', async () => {
		const { asked, make } = encoder({ 0.7: 60_000, 0.55: 40_000, 0.4: 25_000 });
		expect(await firstThatFits(make)).toEqual({ size: 60_000, quality: KEPT_QUALITY });
		expect(asked).toEqual([0.7]);
		// Exactly at the limit fits.
		expect((await firstThatFits(encoder({ 0.7: MAX_PHOTO_BYTES }).make)).quality).toBe(0.7);
	});

	it('presses harder until it fits', async () => {
		const { asked, make } = encoder({ 0.7: 310_000, 0.55: 220_000, 0.4: 150_000 });
		expect(await firstThatFits(make)).toEqual({ size: 150_000, quality: 0.4 });
		expect(asked).toEqual([0.7, 0.55, 0.4]);
		expect((await firstThatFits(encoder({ 0.7: 310_000, 0.55: 190_000, 0.4: 150_000 }).make)).quality).toBe(0.55);
	});

	it('gives the smallest it made when nothing fits', async () => {
		expect(await firstThatFits(encoder({ 0.7: 900_000, 0.55: 700_000, 0.4: 500_000 }).make)).toEqual({ size: 500_000, quality: 0.4 });
	});
});
