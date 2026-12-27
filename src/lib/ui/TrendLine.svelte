<!--
	One series over time: a 2px line, a dot per reading, the latest one ringed.
	Readings are few and uneven (a watch does not measure every day), so the
	x-axis is time, not position in the list.

	Every reading is a button. Selecting one moves the hairline to it, and the
	page prints its date and value.
-->
<script lang="ts">
	interface Point {
		/** Position in time; any unit, as long as all points share it. */
		x: number;
		y: number;
		/** What a screen reader hears: the date and the value. */
		name: string;
	}

	let {
		points,
		ticks,
		mark,
		selected = $bindable(),
		height = 96
	}: {
		points: Point[];
		/** Two or three values to rule and label; the scale runs from the first to the last. */
		ticks: { value: number; label: string }[];
		/** A value the readings are read against (a goal), ruled with a dashed line when it is on the scale. */
		mark?: { value: number; label: string };
		selected?: number | null;
		height?: number;
	} = $props();

	const lo = $derived(ticks[0]?.value ?? 0);
	const hi = $derived(Math.max(lo + 1e-9, ticks.at(-1)?.value ?? 1));
	const x0 = $derived(points[0]?.x ?? 0);
	const span = $derived(Math.max(1e-9, (points.at(-1)?.x ?? 1) - x0));
	const px = (p: Point) => (points.length === 1 ? 100 : ((p.x - x0) / span) * 100);
	const py = (p: Point) => 100 - ((p.y - lo) / (hi - lo)) * 100;
	/** Until one is picked, the latest reading is the one the page is describing. */
	const active = $derived(selected ?? points.length - 1);
	const path = $derived(points.map((p, i) => `${i === 0 ? 'M' : 'L'}${px(p).toFixed(2)} ${py(p).toFixed(2)}`).join(' '));
</script>

<div class="chart" style:--plot={`${height}px`}>
	<div class="plot">
		{#each ticks as tick (tick.value)}
			<div class="rule" style:bottom={`${((tick.value - lo) / (hi - lo)) * 100}%`}>
				<span class="tick label-small numeric">{tick.label}</span>
			</div>
		{/each}
		{#if mark && mark.value >= lo && mark.value <= hi}
			<div class="rule mark" style:bottom={`${((mark.value - lo) / (hi - lo)) * 100}%`}>
				<span class="tick end label-small">{mark.label}</span>
			</div>
		{/if}
		<div class="area">
			{#if points[active]}
				<div class="cross" style:left={`${px(points[active])}%`}></div>
			{/if}
			{#if points.length > 1}
				<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
					<path d={path} />
				</svg>
			{/if}
			{#each points as point, i (point.x)}
				<button
					class="hit"
					class:on={active === i}
					class:last={i === points.length - 1}
					type="button"
					aria-label={point.name}
					aria-pressed={active === i}
					style:left={`${px(point)}%`}
					style:top={`${py(point)}%`}
					onclick={() => (selected = i)}
					onpointerenter={(e) => e.pointerType === 'mouse' && (selected = i)}
					onfocus={() => (selected = i)}
				>
					<span class="dot"></span>
				</button>
			{/each}
		</div>
	</div>
</div>

<style>
	.chart {
		--gutter: 34px;
	}
	.plot {
		position: relative;
		height: var(--plot);
		margin: 20px 8px 8px 0;
	}
	.rule {
		position: absolute;
		left: 0;
		right: -8px;
		border-top: 1px solid var(--viz-grid);
	}
	.tick {
		position: absolute;
		left: 0;
		bottom: 2px;
		color: var(--on-surface-variant);
		letter-spacing: 0;
	}
	.rule.mark {
		border-top: 1px dashed var(--outline);
	}
	/* The goal's label sits towards the far end: clear of the scale's own numbers, and of the latest reading's hairline. */
	.tick.end {
		left: auto;
		right: 24px;
		color: var(--on-surface);
	}
	.area {
		position: absolute;
		inset: 0 0 0 var(--gutter);
	}
	svg {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		overflow: visible;
	}
	path {
		fill: none;
		stroke: var(--viz-accent);
		stroke-width: 2;
		stroke-linejoin: round;
		stroke-linecap: round;
		vector-effect: non-scaling-stroke;
	}
	.cross {
		position: absolute;
		top: -6px;
		bottom: 0;
		width: 1px;
		background: var(--outline);
	}
	.hit {
		position: absolute;
		width: 28px;
		height: 28px;
		margin: -14px 0 0 -14px;
		display: grid;
		place-items: center;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: none;
		cursor: pointer;
	}
	.dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--viz-accent);
		box-shadow: 0 0 0 2px var(--surface-container-low);
	}
	.hit.last .dot,
	.hit.on .dot {
		width: 11px;
		height: 11px;
	}
</style>
