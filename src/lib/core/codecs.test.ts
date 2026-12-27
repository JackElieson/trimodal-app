// Trained modalities: the comma-separated Sport names on the profile row.
//
// Ported from the Flutter app's test/core/models/trained_modalities_test.dart.

import { describe, expect, it } from 'vitest';
import {
	OFFERED_SPORTS,
	decodeTrainedSports,
	decodeTrainedSportsOrAll,
	encodeTrainedSports
} from './codecs.ts';
import type { Sport } from './enums.ts';

const sports = (...names: Sport[]) => new Set<Sport>(names);

describe('encode', () => {
	it('writes names in Sport.values order, so a set encodes stably', () => {
		const a = encodeTrainedSports(sports('run', 'bike', 'strength'));
		const b = encodeTrainedSports(sports('strength', 'bike', 'run'));
		expect(a).toBe(b);
		expect(a).toBe('bike,run,strength');
	});

	it('strength is an ordinary member, not forced in', () => {
		expect(encodeTrainedSports(sports('run'))).toBe('run');
		expect(encodeTrainedSports(sports('strength'))).toBe('strength');
	});

	it('an empty set encodes to nothing, which reads back as unanswered', () => {
		// Why the picker refuses to submit an empty selection — see
		// ModalitySelectView._canSubmit in the Flutter app.
		expect(encodeTrainedSports(sports())).toBe('');
		expect(decodeTrainedSports('')).toBeNull();
	});
});

describe('decode', () => {
	it('round-trips a set', () => {
		const picked = sports('run', 'strength', 'ruck');
		expect(decodeTrainedSports(encodeTrainedSports(picked))).toEqual(picked);
	});

	it('a runner who does not lift stays a runner', () => {
		expect(decodeTrainedSports('run')).toEqual(sports('run'));
	});

	it('null and blank read as unanswered', () => {
		expect(decodeTrainedSports(null)).toBeNull();
		expect(decodeTrainedSports('')).toBeNull();
		expect(decodeTrainedSports('   ')).toBeNull();
	});

	it('skips names a newer build wrote, rather than throwing', () => {
		// Forward-compat: an older build must not brick the profile stream (and
		// every screen under it) because it met a Sport it doesn't know.
		expect(decodeTrainedSports('run,packraft,ruck')).toEqual(sports('run', 'ruck'));
	});

	it('a value with nothing usable in it reads as unanswered', () => {
		expect(decodeTrainedSports('packraft,,')).toBeNull();
	});

	it('tolerates whitespace around names', () => {
		expect(decodeTrainedSports(' run , bike ')).toEqual(sports('run', 'bike'));
	});
});

describe('decodeOrAll', () => {
	it('an unanswered athlete sees everything on offer', () => {
		expect(decodeTrainedSportsOrAll(null)).toEqual(OFFERED_SPORTS);
		expect(decodeTrainedSportsOrAll('')).toEqual(OFFERED_SPORTS);
	});

	it('a withdrawn sport still decodes, so its history survives', () => {
		// Cycling is not offered any more. It is still a Sport, and an athlete
		// who picked it before keeps it — which is the only thing keeping their
		// rides in the Activities filter. Narrowing what we offer must not
		// rewrite what they already told us.
		expect(OFFERED_SPORTS.has('bike')).toBe(false);
		expect(decodeTrainedSportsOrAll('run,bike')).toEqual(sports('run', 'bike'));
	});

	it('an answered athlete sees exactly what they picked', () => {
		expect(decodeTrainedSportsOrAll('run')).toEqual(sports('run'));
		expect(decodeTrainedSportsOrAll('run,strength')).toEqual(sports('run', 'strength'));
	});
});
