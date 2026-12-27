<!-- What goes on one side of the bar, on one line under the weight being typed. -->
<script lang="ts">
	import type { PlateSolution } from '../../core/strength/plate-math.ts';
	import { fmtPlate, plateSentence, plateSkin } from '../plates.ts';

	let {
		solution,
		bar,
		unit,
		metric,
		onopen,
		onhold
	}: {
		solution: PlateSolution;
		bar: number;
		unit: string;
		metric: boolean;
		onopen: () => void;
		/** The strip is being pressed: the row should not hide it as the field loses focus. */
		onhold: () => void;
	} = $props();
</script>

<button
	class="strip"
	type="button"
	aria-label="{plateSentence(solution, bar, unit)} Show the bar."
	onpointerdown={onhold}
	onclick={onopen}
>
	<span class="bar-chip">BAR {fmtPlate(bar)}</span>
	{#if solution.perSide.length === 0}
		<span class="words">just the bar</span>
	{:else}
		<span class="words">+</span>
		{#each solution.perSide as plate, i (i)}
			{@const skin = plateSkin(plate, metric)}
			<span class="pill" style:background={skin.fill} style:color={skin.text}>{fmtPlate(plate)}</span>
		{/each}
		<span class="words">per side</span>
	{/if}
	{#if !solution.exact}
		<span class="short">= {fmtPlate(solution.achieved)} {unit}</span>
	{/if}
</button>

<style>
	.strip {
		display: flex;
		align-items: center;
		gap: 3px;
		width: 100%;
		padding: 4px 2px;
		border-radius: 8px;
		overflow-x: auto;
		white-space: nowrap;
		font-size: 11px;
		line-height: 16px;
		scrollbar-width: none;
	}
	.bar-chip {
		padding: 3px 7px;
		border: 1px solid var(--outline-variant);
		border-radius: 6px;
		background: var(--surface-container-highest);
		font-weight: 700;
		letter-spacing: 0.4px;
	}
	.words {
		margin: 0 5px;
		color: var(--on-surface-variant);
	}
	.pill {
		padding: 3px 6px;
		border: 1px solid rgb(0 0 0 / 0.18);
		border-radius: 5px;
		font-weight: 800;
	}
	.short {
		margin-left: 5px;
		color: var(--error);
		font-weight: 700;
	}
</style>
