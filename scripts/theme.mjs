// Prints the colour tokens in src/app.css: the Material 3 tonal-spot scheme for
// the brand seed, light and dark. This is what the Flutter app's
// `ColorScheme.fromSeed(seedColor: #2647FF)` produces, so the two apps match.
//
//   npx tsx scripts/theme.mjs   (plain node cannot resolve the library's imports)
import { Hct, SchemeTonalSpot, argbFromHex, hexFromArgb } from '@material/material-color-utilities';

const SEED = '#2647FF';
const ROLES = [
	'primary', 'onPrimary', 'primaryContainer', 'onPrimaryContainer',
	'secondary', 'onSecondary', 'secondaryContainer', 'onSecondaryContainer',
	'tertiary', 'onTertiary', 'tertiaryContainer', 'onTertiaryContainer',
	'error', 'onError', 'errorContainer', 'onErrorContainer',
	'surface', 'onSurface', 'onSurfaceVariant',
	'surfaceContainerLowest', 'surfaceContainerLow', 'surfaceContainer',
	'surfaceContainerHigh', 'surfaceContainerHighest',
	'outline', 'outlineVariant', 'inverseSurface', 'inverseOnSurface', 'scrim'
];
const kebab = (s) => s.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());

for (const dark of [false, true]) {
	const scheme = new SchemeTonalSpot(Hct.fromInt(argbFromHex(SEED)), dark, 0);
	console.log(dark ? '/* dark */' : '/* light */');
	for (const role of ROLES) console.log(`\t--${kebab(role)}: ${hexFromArgb(scheme[role]).toLowerCase()};`);
}
