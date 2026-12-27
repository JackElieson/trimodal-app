// How a plate looks and how a loaded bar is put into words. Pure.
//
// Colours follow the competition convention lifters already read at a glance
// (25 red, 20 blue, 15 yellow, 10 green), with the pound set mapped the same
// way by rank.

import type { PlateSolution } from '../core/strength/plate-math.ts';

const RED = '#d32f2f';
const BLUE = '#1565c0';
const YELLOW = '#f9a825';
const GREEN = '#2e7d32';
const WHITE = '#eceff1';
const CHROME = '#90a4ae';
const INK = '#1a1c1e';

const KG: Record<number, [string, string]> = {
	2500: [RED, '#ffffff'],
	2000: [BLUE, '#ffffff'],
	1500: [YELLOW, INK],
	1000: [GREEN, '#ffffff'],
	500: [WHITE, INK],
	250: [RED, '#ffffff'],
	125: [CHROME, INK]
};
const LB: Record<number, [string, string]> = {
	5500: [RED, '#ffffff'],
	4500: [BLUE, '#ffffff'],
	3500: [YELLOW, INK],
	2500: [GREEN, '#ffffff'],
	1000: [WHITE, INK],
	500: [RED, '#ffffff'],
	250: [CHROME, INK]
};

/** A plate's fill and text colour. Anything unusual is plain steel. */
export function plateSkin(plate: number, metric: boolean): { fill: string; text: string } {
	const [fill, text] = (metric ? KG : LB)[Math.round(plate * 100)] ?? [CHROME, INK];
	return { fill, text };
}

/** A plate or bar weight: up to two decimals, no trailing zeros. */
export function fmtPlate(v: number): string {
	return String(Math.round(v * 100) / 100);
}

/** The loaded bar as a sentence, for a screen reader. */
export function plateSentence(solution: PlateSolution, bar: number, unit: string): string {
	const { perSide, achieved, target, exact } = solution;
	if (perSide.length === 0) {
		return exact
			? `Just the ${fmtPlate(bar)} ${unit} bar.`
			: `Only the ${fmtPlate(bar)} ${unit} bar — no plates will fit under ${fmtPlate(target)} ${unit}.`;
	}
	const plates = perSide.map(fmtPlate).join(', ');
	return exact
		? `${fmtPlate(bar)} ${unit} bar plus ${plates} per side.`
		: `${plates} per side, which makes ${fmtPlate(achieved)} ${unit} — ${fmtPlate(target - achieved)} ${unit} short.`;
}
