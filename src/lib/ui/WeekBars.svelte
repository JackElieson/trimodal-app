<!--
	Columns, one per period, each stacked from its parts. One baseline, bars no
	wider than 24px, a 2px gap of the surface between parts.

	Every column is a button: tapping, hovering or focusing it selects it, and the
	page prints that column's figures beside the chart. So no value is behind a
	hover, and the colours are never the only way to read a part.

	A column can carry a value of its own to be read against (`at`): a short line
	across it at that height, in the text's ink, with the surface around it so it
	stays apart from the bar it crosses.
-->
<script lang="ts">
	interface Column {
		key: string;
		/** Under the column; empty for the ones left unlabelled. */
		label: string;
		/** What a screen reader hears for this column: the period and its figures. */
		name: string;
		parts: number[];
		/** A value this column is read against, drawn as a line across it. Absent or null draws none. */
		at?: number | null;
	}

	let {
		columns,
		colors,
		ticks,
		mark,
		selected = $bindable(),
		height = 132
	}: {
		columns: Column[];
		/** A CSS colour per part, in stacking order from the baseline up. */
		colors: string[];
		/** Values to rule and label, the last being the top of the scale. */
		ticks: { value: number; label: string }[];
		/** A value the columns are read against (a target), ruled with a dashed line when it is on the scale. */
		mark?: { value: number; label: string };
		selected?: number | null;
		height?: number;
	} = $props();

	const top = $derived(Math.max(1e-9, ...ticks.map((t) => t.value)));
	const totals = $derived(columns.map((c) => c.parts.reduce((a, b) => a + b, 0)));
	/** The index of the uppermost part with any height, whose end is rounded. */
	const cap = (parts: number[]) => parts.findLastIndex((p) => p > 0);
	/** Until one is picked, the latest column is the one the page is describing. */
	const active = $derived(selected ?? columns.length - 1);
</script>

<div class="chart" style:--plot={`${height}px`}>
	<div class="plot">
		{#each ticks as tick (tick.value)}
			<div class="rule" class:base={tick.value === 0} style:bottom={`${(tick.value / top) * 100}%`}>
				<span class="tick label-small numeric">{tick.label}</span>
			</div>
		{/each}
		{#if mark && mark.value > 0 && mark.value <= top}
			<div class="rule mark" style:bottom={`${(mark.value / top) * 100}%`}>
				<span class="tick label-small numeric">{mark.label}</span>
			</div>
		{/if}
		<div class="columns">
			{#each columns as column, i (column.key)}
				<button
					class="slot"
					class:on={active === i}
					type="button"
					aria-label={column.name}
					aria-pressed={active === i}
					onclick={() => (selected = i)}
					onpointerenter={(e) => e.pointerType === 'mouse' && (selected = i)}
					onfocus={() => (selected = i)}
				>
					{#if column.at != null && column.at > 0}
						<span class="at" style:bottom={`${Math.min(100, (column.at / top) * 100)}%`}></span>
					{/if}
					<span class="bar" style:height={`${Math.min(100, (totals[i] / top) * 100)}%`}>
						{#each column.parts as part, p (p)}
							{#if part > 0}
								<span
									class="part"
									class:cap={cap(column.parts) === p}
									style:flex-grow={part}
									style:background={colors[p]}
								></span>
							{/if}
						{/each}
					</span>
				</button>
			{/each}
		</div>
	</div>
	<div class="axis" aria-hidden="true">
		{#each columns as column, i (column.key)}
			<span class="label-small" class:on={active === i}>{column.label}</span>
		{/each}
	</div>
</div>

<style>
	.chart {
		--gutter: 34px;
		display: grid;
		gap: 4px;
	}
	.plot {
		position: relative;
		height: var(--plot);
		/* Room for the top rule's label, which sits above its line. */
		margin-top: 20px;
	}
	.rule {
		position: absolute;
		left: 0;
		right: 0;
		border-top: 1px solid var(--viz-grid);
	}
	.rule.base {
		border-top-color: var(--outline-variant);
	}
	.tick {
		position: absolute;
		left: 0;
		bottom: 2px;
		color: var(--on-surface-variant);
		letter-spacing: 0;
	}
	.rule.base .tick {
		display: none;
	}
	.rule.mark {
		border-top: 1px dashed var(--outline);
	}
	.rule.mark .tick {
		color: var(--on-surface);
	}
	.columns {
		position: absolute;
		inset: 0 0 0 var(--gutter);
		display: flex;
	}
	.slot {
		position: relative;
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: flex-end;
		justify-content: center;
		padding: 0;
		border: 0;
		border-radius: 6px 6px 0 0;
		background: none;
		cursor: pointer;
	}
	.slot.on {
		background: var(--surface-container-highest);
	}
	.bar {
		width: min(24px, 62%);
		display: flex;
		flex-direction: column-reverse;
		gap: 2px;
		min-height: 0;
	}
	.part {
		flex-basis: 0;
		min-height: 2px;
	}
	.part.cap {
		border-radius: 4px 4px 0 0;
	}
	.at {
		position: absolute;
		left: 50%;
		width: min(34px, 88%);
		height: 2px;
		margin-bottom: -1px;
		transform: translateX(-50%);
		border-radius: 1px;
		background: var(--on-surface);
		box-shadow: 0 0 0 1.5px var(--surface-container-low);
		pointer-events: none;
	}
	.slot.on .at {
		box-shadow: 0 0 0 1.5px var(--surface-container-highest);
	}
	.axis {
		display: flex;
		margin-left: var(--gutter);
		color: var(--on-surface-variant);
	}
	.axis span {
		flex: 1;
		min-width: 0;
		text-align: center;
		white-space: nowrap;
		letter-spacing: 0;
		/* A label wider than its slot spills evenly rather than being cut. */
		display: flex;
		justify-content: center;
	}
	.axis .on {
		color: var(--on-surface);
		font-weight: 700;
	}
</style>
