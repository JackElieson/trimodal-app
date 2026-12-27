// Ported from the Flutter app's `test/core/load/interference_forecast_test.dart`.

import { describe, expect, it } from 'vitest';
import {
	FORECAST_DISCLAIMER,
	buildForecast,
	type InterferenceForecast
} from './interference-forecast.ts';
import { REGION_FATIGUES, type RegionFatigue } from './load-math.ts';
import { REGIONS, type Region } from './modality-regions.ts';

/**
 * `base` sets every region, then the named ones override it.
 *
 * The base matters: with no "unknown" rung, an unspecified region is *fresh*,
 * so a test about "there is no fresh region to suggest instead" has to say so
 * for all fourteen rather than the three it cares about.
 */
function forecast(
	args: {
		base?: RegionFatigue;
		lower?: RegionFatigue;
		upper?: RegionFatigue;
		systemic?: RegionFatigue;
		hasTraining?: boolean;
	} = {}
): InterferenceForecast {
	const base = args.base ?? 'fresh';
	const map: Partial<Record<Region, RegionFatigue>> = {};
	for (const r of REGIONS) map[r] = base;
	if (args.lower != null) map.quads = args.lower;
	if (args.upper != null) map.chest = args.upper;
	if (args.systemic != null) map.systemic = args.systemic;
	return buildForecast(map, { hasTraining: args.hasTraining ?? true });
}

describe('InterferenceForecast', () => {
	it('an empty log is gated by hasData, not by an unknown band', () => {
		// There is no "unknown" rung any more: a muscle nothing has loaded is
		// fresh, which is true. So the empty-log case cannot be detected from
		// the bands, and the surface gate is passed in instead.
		const f = forecast({ hasTraining: false });
		expect(f.hasData).toBe(false);
		expect(f.overall).toBe('fresh');
		expect(f.regions).toHaveLength(REGIONS.length);
		for (const r of f.regions) {
			expect(r.fatigue).toBe('fresh');
		}
	});

	it('every region always has a band — nothing is ever unknown', () => {
		const f = buildForecast({});
		expect(f.regions).toHaveLength(REGIONS.length);
		for (const r of f.regions) {
			expect(r.fatigue).toBe('fresh');
			expect(r.guidance).not.toHaveLength(0);
			expect(r.guidance).not.toContain('keep logging');
		}
	});

	it('regions are always in Region.values order', () => {
		const f = buildForecast({
			systemic: 'light',
			quads: 'fresh',
			chest: 'medium'
		});
		expect(f.regions.map((r) => r.region)).toEqual([...REGIONS]);
	});

	it('missing regions default to fresh, and data is still present', () => {
		const f = buildForecast({ quads: 'light' });
		expect(f.hasData).toBe(true);
		expect(f.regions[1].fatigue).toBe('fresh'); // upper
		expect(f.regions[2].fatigue).toBe('fresh'); // systemic
	});

	it('overall is the most-fatigued active region', () => {
		const f = forecast({
			lower: 'fresh',
			upper: 'high',
			systemic: 'light'
		});
		expect(f.overall).toBe('high');
		expect(f.headline).toContain('chest is carrying well above its usual');
	});

	it('fresh never counts as the worst region', () => {
		const f = forecast({ lower: 'light' }); // others noData
		expect(f.overall).toBe('light');
		expect(f.hasData).toBe(true);
	});

	it('loaded legs headline carries the run interference note', () => {
		const f = forecast({ lower: 'high' });
		expect(f.overall).toBe('high');
		expect(f.headline.toLowerCase()).toContain('quads are carrying well above their usual');
		expect(f.headline).toContain('worse than the pace');
	});

	it('the headline states what is there, never what to do about it', () => {
		// A high band is as often a session that went exactly to plan as it is
		// a hole being dug, and the model cannot tell the two apart — so it
		// describes the tissue and leaves the decision alone.
		for (const band of REGION_FATIGUES) {
			const f = forecast({ base: 'light', lower: band });
			for (const text of [f.headline, ...f.regions.map((r) => r.guidance)]) {
				for (const verdict of [
					'recovery only',
					'needs a day',
					'leave',
					'as planned',
					'keep it light',
					'instead'
				]) {
					expect(text.toLowerCase(), `${verdict} is an instruction, in: ${text}`).not.toContain(
						verdict
					);
				}
			}
		}
	});

	it('a fatigued worst region offers the freshest as an alternative', () => {
		// Everything else fatigued, so chest is the only fresh region going.
		const f = forecast({
			base: 'medium',
			lower: 'high',
			upper: 'fresh'
		});
		expect(f.headline).toContain('Chest is clear, though');
		// The lead clause must NOT also hardcode a train-upper directive — that
		// would double up with (or contradict) the offerAlt clause.
		expect(f.headline).not.toContain('train chest');
		expect([...f.headline.matchAll(/Chest/g)]).toHaveLength(1);
	});

	it('never suggests training a region that is itself fatigued', () => {
		// Legs cooked + upper cautioned (not fresh): the headline must not tell
		// the athlete to train upper body — the upper row says keep it light.
		const f = forecast({
			base: 'medium',
			lower: 'high',
			upper: 'medium',
			systemic: 'light'
		});
		expect(f.overall).toBe('high');
		expect(f.headline).toContain('quads are carrying well above their usual');
		expect(f.headline).not.toContain('train upper body');
		expect(f.headline).not.toContain('clear, though');
	});

	it('two regions tied for worst still lead cleanly with no false alt', () => {
		const f = forecast({
			base: 'light',
			lower: 'high',
			upper: 'light',
			systemic: 'high'
		});
		expect(f.overall).toBe('high');
		expect(f.headline).toContain('quads are carrying well above their usual');
		// No clear region -> nothing offered as the alternative.
		expect(f.headline).not.toContain('clear, though');
	});

	it('medium (not high) reads as more than usual, not well above', () => {
		const f = forecast({
			base: 'light',
			lower: 'medium',
			upper: 'light',
			systemic: 'light'
		});
		expect(f.overall).toBe('medium');
		expect(f.headline).toContain('quads are carrying more than usual');
		expect(f.headline).not.toContain('well above');
	});

	it('all light: an ordinary day says so', () => {
		const f = forecast({ base: 'light' });
		expect(f.overall).toBe('light');
		expect(f.headline).toContain('carrying about its usual');
	});

	it('all fresh: all-clear headline flags nothing fatigued', () => {
		const f = forecast({
			lower: 'fresh',
			upper: 'fresh',
			systemic: 'fresh'
		});
		expect(f.overall).toBe('fresh');
		expect(f.headline).toContain('Nothing is carrying much');
	});

	it('per-region guidance is region- and band-specific', () => {
		const f = forecast({
			lower: 'medium',
			upper: 'high',
			systemic: 'high'
		});
		const guidanceFor = (r: Region): string => f.regions.find((x) => x.region === r)!.guidance;
		// Templated, but still region-specific: quads name leg work, chest names
		// pressing, and systemic reads nothing like a muscle.
		expect(guidanceFor('quads')).toContain('squats');
		expect(guidanceFor('chest')).toContain('pressing');
		expect(guidanceFor('systemic')).toContain('aerobic engine');
	});

	it('disclaimer is the verbatim framing-honesty text (§6)', () => {
		expect(FORECAST_DISCLAIMER).toBe(
			'Guidance based on your logged load, sleep, and soreness — not a ' +
				'diagnosis or a performance prediction. Only the effort itself reveals ' +
				'what you can do today. Use it to choose intensity, not whether to ' +
				'train.'
		);
	});
});
