// The Home wedge: plain-language, per-region fatigue — "legs cooked, bench
// fresh". Derived from each region's fatigue band, which already folds in
// wellness. Words only, never numeric fatigue percentages, and it carries the
// framing disclaimer verbatim.
//
// The copy states what is in the tissue and what that will feel like. It never
// says what to do instead: the model knows how much work landed and how long
// ago, not the plan or the race.
//
// Ported from the Flutter app's `interference_forecast.dart`; the sentences
// are identical and the golden tests hold them to that.

import type { RegionFatigue } from './load-math.ts';
import { REGIONS, REGION_LABELS, type Region } from './modality-regions.ts';

/** One region's line in a forecast. */
export interface RegionForecast {
	region: Region;
	fatigue: RegionFatigue;
	/** The plain-language sentence for this region and band. */
	guidance: string;
}

/** The synthesised per-region forecast shown as the hero of Home. */
export interface InterferenceForecast {
	/** Whether the athlete has logged any training at all. */
	hasData: boolean;
	/** The most-fatigued region's band; drives the hero's colour. */
	overall: RegionFatigue;
	/** The synthesis sentence. */
	headline: string;
	/** One entry per region, always in `REGIONS` order. */
	regions: RegionForecast[];
	/**
	 * The regions this athlete could ever load: what they said they train
	 * unioned with what they have actually logged. Every region still gets a
	 * band; a surface uses this to stop drawing judgements about muscles that
	 * are not in play.
	 */
	tracked: Set<Region>;
}

/** Framing honesty — must appear on every fatigue surface, verbatim. */
export const FORECAST_DISCLAIMER =
	'Guidance based on your logged load, sleep, and soreness — not a ' +
	'diagnosis or a performance prediction. Only the effort itself reveals ' +
	'what you can do today. Use it to choose intensity, not whether to ' +
	'train.';

/**
 * Builds the forecast from each region's fatigue band. A region missing from
 * `fatigue` is fresh — nothing has loaded it. `hasTraining` gates the surface,
 * not the bands: an empty log would otherwise read as a perfectly fresh body.
 */
export function buildForecast(
	fatigue: Partial<Record<Region, RegionFatigue>>,
	options: { hasTraining?: boolean; tracked?: Iterable<Region> } = {}
): InterferenceForecast {
	const regions: RegionForecast[] = REGIONS.map((region) => {
		const band = fatigue[region] ?? 'fresh';
		return { region, fatigue: band, guidance: guidanceFor(region, band) };
	});
	return {
		hasData: options.hasTraining ?? true,
		overall: regions.map((r) => r.fatigue).reduce(worse),
		headline: headline(regions),
		regions,
		tracked: new Set(options.tracked ?? REGIONS)
	};
}

/** The regions carrying real fatigue (medium or high): the ones worth a row. */
export function flagged(forecast: InterferenceForecast): RegionForecast[] {
	return forecast.regions.filter((r) => r.fatigue === 'high' || r.fatigue === 'medium');
}

/** Everything else, for a one-line all-clear. */
export function quiet(forecast: InterferenceForecast): RegionForecast[] {
	return forecast.regions.filter((r) => r.fatigue === 'fresh' || r.fatigue === 'light');
}

/** Lower rank is more fatigued, so ordering reads like the colour ramp. */
function rank(r: RegionFatigue): number {
	switch (r) {
		case 'high':
			return 0;
		case 'medium':
			return 1;
		case 'light':
			return 2;
		case 'fresh':
			return 3;
	}
}

function worse(a: RegionFatigue, b: RegionFatigue): RegionFatigue {
	return rank(a) <= rank(b) ? a : b;
}

/** "Your quads ARE" versus "Your chest IS". */
function isPlural(region: Region): boolean {
	switch (region) {
		case 'chest':
		case 'lowerBack':
		case 'upperBack':
		case 'core':
		case 'systemic':
			return false;
		default:
			return true;
	}
}

/** Legs carry the cross-modality note. */
function isLeg(region: Region): boolean {
	return region === 'quads' || region === 'hamstrings' || region === 'glutes' || region === 'calves';
}

/** The work a region names, for "expect ___ to feel heavy". */
const WORK: Readonly<Record<Region, string>> = {
	quads: 'squats or a hard run',
	hamstrings: 'hinges or fast running',
	glutes: 'hip work or a hard run',
	calves: 'calf work or a hard run',
	lowerBack: 'deadlifts or heavy rows',
	chest: 'pressing',
	shoulders: 'overhead work',
	lats: 'pulling',
	upperBack: 'rowing',
	biceps: 'curls or heavy pulling',
	triceps: 'pressing',
	forearms: 'heavy pulling or carries',
	core: 'core work',
	systemic: 'a hard interval session'
};

function guidanceFor(region: Region, fatigue: RegionFatigue): string {
	if (region === 'systemic') {
		switch (fatigue) {
			case 'high':
				return (
					'Your aerobic engine is carrying well above its usual. Everything ' +
					'will feel harder than the numbers say.'
				);
			case 'medium':
				return (
					'Your aerobic engine is carrying more than usual. Hard efforts will ' +
					'cost more today.'
				);
			case 'light':
				return 'Your aerobic engine is carrying about its usual.';
			case 'fresh':
				return 'Your aerobic engine is clear.';
		}
	}
	const name = REGION_LABELS[region];
	const be = isPlural(region) ? 'are' : 'is';
	const their = isPlural(region) ? 'their' : 'its';
	switch (fatigue) {
		case 'high':
			return isLeg(region)
				? `${name} ${be} carrying well above ${their} usual. A hard run will ` +
						'feel worse than the pace says.'
				: `${name} ${be} carrying well above ${their} usual. Expect ` +
						`${WORK[region]} to feel heavy.`;
		case 'medium':
			return (
				`${name} ${be} carrying more than usual. Expect ${WORK[region]} to feel ` +
				'heavier than normal.'
			);
		case 'light':
			return `${name} ${be} carrying about ${their} usual.`;
		case 'fresh':
			return `${name} ${be} clear.`;
	}
}

function headline(active: readonly RegionForecast[]): string {
	if (active.length === 0) {
		return 'Log a few sessions and your fatigue by system will appear here.';
	}
	// The first of the most fatigued and the first of the least: both
	// reductions keep the earlier region on a tie, as the original's did.
	const worst = active.reduce((a, b) => (rank(a.fatigue) <= rank(b.fatigue) ? a : b));
	const best = active.reduce((a, b) => (rank(a.fatigue) >= rank(b.fatigue) ? a : b));

	// Nothing carrying real fatigue: an all-clear, naming the clearest region.
	if (rank(worst.fatigue) >= rank('light')) {
		if (best.fatigue === 'fresh') {
			return `${nameOf(best.region)} ${beOf(best.region)} clear. Nothing is carrying much.`;
		}
		return 'Everything is carrying about its usual.';
	}

	// Something is carrying real fatigue: lead with it, then name a clear region
	// when one exists. It stops short of telling them to train it.
	const lead = fatigueClause(worst);
	const offerAlt = best.fatigue === 'fresh' && best.region !== worst.region;
	const alt = offerAlt ? ` ${nameOf(best.region)} ${beOf(best.region)} clear, though.` : '';
	return `${lead}${alt}`;
}

function fatigueClause(f: RegionForecast): string {
	const loaded = f.fatigue === 'high';
	if (f.region === 'systemic') {
		return loaded
			? 'Your aerobic engine is carrying well above its usual. Everything ' +
					'will feel harder than the numbers say.'
			: 'Your aerobic engine is carrying more than usual.';
	}
	const name = REGION_LABELS[f.region].toLowerCase();
	const be = isPlural(f.region) ? 'are' : 'is';
	const their = isPlural(f.region) ? 'their' : 'its';
	const note = isLeg(f.region) ? ' A hard run will feel worse than the pace says.' : '';
	return loaded
		? `Your ${name} ${be} carrying well above ${their} usual.${note}`
		: `Your ${name} ${be} carrying more than usual.${note}`;
}

function nameOf(region: Region): string {
	return region === 'systemic' ? 'Your aerobic engine' : REGION_LABELS[region];
}

function beOf(region: Region): string {
	return region !== 'systemic' && isPlural(region) ? 'are' : 'is';
}
