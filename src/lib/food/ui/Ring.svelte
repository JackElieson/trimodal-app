<!--
	A target as a ring: how much of it is filled, the amount in the middle, and
	the target underneath. The ring is never the only way to read it.
-->
<script lang="ts">
	let {
		label,
		value,
		target,
		unit = ''
	}: {
		label: string;
		value: number;
		target: number;
		/** Printed after the target: "g", or nothing for calories. */
		unit?: string;
	} = $props();

	const R = 30;
	const AROUND = 2 * Math.PI * R;
	const share = $derived(target > 0 ? Math.min(1, Math.max(0, value / target)) : 0);
</script>

<div class="ring">
	<svg viewBox="0 0 72 72" width="72" height="72" aria-hidden="true">
		<circle class="track" cx="36" cy="36" r={R} />
		{#if share > 0}
			<circle
				class="fill"
				cx="36"
				cy="36"
				r={R}
				stroke-dasharray="{share * AROUND} {AROUND}"
				transform="rotate(-90 36 36)"
			/>
		{/if}
		<text class="value" x="36" y="41" text-anchor="middle">{value}</text>
	</svg>
	<span class="body-small muted numeric">{target > 0 ? `/ ${target}${unit}` : 'no target'}</span>
	<span class="label-small name">{label}</span>
	<span class="visually-hidden">{label}: {value}{unit}{target > 0 ? ` of ${target}${unit}` : ''}</span>
</div>

<style>
	.ring {
		display: grid;
		justify-items: center;
		gap: 1px;
		min-width: 0;
	}
	.track,
	.fill {
		fill: none;
		stroke-width: 7;
	}
	.track {
		stroke: var(--viz-grid);
	}
	.fill {
		stroke: var(--viz-accent);
		stroke-linecap: round;
	}
	.value {
		fill: var(--on-surface);
		font-size: 17px;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}
	.name {
		text-transform: uppercase;
		letter-spacing: 1px;
		font-weight: 700;
	}
</style>
