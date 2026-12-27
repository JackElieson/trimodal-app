<!-- The handful of icons the app uses, as inline SVG so nothing is fetched. -->
<script lang="ts" module>
	const PATHS = {
		add: 'M12 5v14M5 12h14',
		close: 'M6 6l12 12M18 6L6 18',
		check: 'M5 12.5l4.5 4.5L19 7.5',
		'chevron-down': 'M6 9l6 6 6-6',
		'chevron-up': 'M6 15l6-6 6 6',
		'chevron-right': 'M9 6l6 6-6 6',
		'chevron-left': 'M15 6l-6 6 6 6',
		search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
		clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
		bolt: 'M13 3L5 14h6l-1 7 8-11h-6l1-7z',
		insights: 'M4 19V11M10 19V5M16 19v-6M21 19H3',
		today: 'M5 6h14v14H5zM5 10h14M9 4v4M15 4v4M9.5 15l2 2 3.5-4',
		delete: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
		dumbbell: 'M3 9v6M6 6v12M18 6v12M21 9v6M6 12h12',
		warning: 'M12 4l9 16H3l9-16zM12 10v4M12 17v.5',
		edit: 'M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4',
		sync: 'M4 12a8 8 0 0 1 14-5l2 2M20 5v4h-4M20 12a8 8 0 0 1-14 5l-2-2M4 19v-4h4',
		settings: 'M4 6h9M17 6h3M15 4v4M4 12h3M11 12h9M9 10v4M4 18h11M19 18h1M17 16v4',
		food: 'M6 3v7a2 2 0 0 0 4 0V3M8 3v18M17 21V3c-2 1-3.5 3.5-3.5 7 0 2 1.2 3 3.5 3',
		barcode: 'M4 6v12M7.5 6v12M11 6v12M13.5 6v12M17 6v12M20 6v12',
		camera: 'M4 8h3.5L9 6h6l1.5 2H20v11H4zM12 10.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
		notes: 'M5 6h14M5 11h14M5 16h9'
	} as const;
	export type IconName = keyof typeof PATHS;
</script>

<script lang="ts">
	let { name, size = 24 }: { name: IconName; size?: number } = $props();
</script>

<svg
	width={size}
	height={size}
	viewBox="0 0 24 24"
	fill="none"
	stroke="currentColor"
	stroke-width="2"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
>
	<path d={PATHS[name]} />
</svg>

<style>
	svg {
		display: block;
		flex: none;
	}
</style>
