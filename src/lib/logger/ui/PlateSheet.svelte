<!-- The loaded bar, drawn, and the bar this exercise is loaded on. -->
<script lang="ts">
	import { solvePlates } from '../../core/strength/plate-math.ts';
	import Sheet from '../../ui/Sheet.svelte';
	import Stepper from '../../ui/Stepper.svelte';
	import { fmtPlate, plateSkin } from '../plates.ts';

	let {
		open = $bindable(false),
		exerciseName,
		target,
		bar,
		plates,
		unit,
		metric,
		onbar,
		onclose
	}: {
		open?: boolean;
		exerciseName: string;
		/** The weight in the set, in the display unit. */
		target: number;
		bar: number;
		plates: readonly number[];
		unit: string;
		metric: boolean;
		/** The athlete changed the bar for this exercise (display unit). */
		onbar: (bar: number) => void;
		onclose?: () => void;
	} = $props();

	const solution = $derived(solvePlates({ target, bar, plates }));
	const heaviest = $derived(solution && solution.perSide.length > 0 ? solution.perSide[0] : 1);
	// Typing is held to bars that exist; the steps are free to walk anywhere above zero.
	const typed = $derived(metric ? { min: 1, max: 60, step: 2.5 } : { min: 2.5, max: 130, step: 5 });
</script>

<Sheet bind:open label="On the bar" {onclose}>
	<div class="body">
		<p class="heading">On the bar · {exerciseName}</p>
		{#if solution}
			<p class="big numeric">{fmtPlate(solution.achieved)} <span class="title-medium">{unit}</span></p>
			{#if !solution.exact}
				<p class="body-small error-text">
					Closest your plates get to {fmtPlate(target)}
					{unit} — {fmtPlate(target - solution.achieved)}
					{unit} short.
				</p>
			{/if}
			<div class="drawing" aria-hidden="true">
				<div class="rack">
					<span class="cap"></span><span class="sleeve"></span>
					{#each [...solution.perSide].reverse() as plate, i (i)}
						{@render disc(plate)}
					{/each}
					<span class="shaft"><span class="shaft-label">{fmtPlate(bar)} {unit}</span></span>
					{#each solution.perSide as plate, i (i)}
						{@render disc(plate)}
					{/each}
					<span class="sleeve"></span><span class="cap"></span>
				</div>
			</div>
			{#if solution.perSide.length === 0}
				<p class="body-small muted">Nothing but the bar.</p>
			{/if}
		{:else}
			<p class="big numeric">{fmtPlate(bar)} <span class="title-medium">{unit}</span></p>
			<p class="body-small error-text">
				The bar alone is {fmtPlate(bar)}
				{unit}, more than the {fmtPlate(target)}
				{unit} in this set.
			</p>
		{/if}

		{#if plates.length > 0}
			<p class="body-small muted bar-heading">Bar</p>
			<Stepper
				value={bar}
				label={unit}
				step={typed.step}
				min={typed.min}
				max={typed.max}
				decimal
				editTitle="Bar weight"
				format={fmtPlate}
				onchange={(v) => {
					if (v > 0 && v !== bar) onbar(v);
				}}
			/>
		{/if}
	</div>
</Sheet>

{#snippet disc(plate: number)}
	{@const skin = plateSkin(plate, metric)}
	<span
		class="disc"
		style:height="{104 * (0.34 + 0.66 * (plate / heaviest))}px"
		style:background={skin.fill}
		style:color={skin.text}
	>
		<span>{fmtPlate(plate)}</span>
	</span>
{/snippet}

<style>
	.body {
		padding: 0 20px 32px;
	}
	.heading {
		font-size: 12px;
		line-height: 16px;
		font-weight: 700;
		letter-spacing: 0.4px;
		color: var(--on-surface-variant);
	}
	.big {
		margin-top: 4px;
		font-size: 36px;
		line-height: 44px;
		font-weight: 800;
	}
	.drawing {
		height: 132px;
		margin: 16px 0 8px;
		border-radius: var(--radius);
		background: var(--surface-container-highest);
		overflow-x: auto;
		display: flex;
	}
	.rack {
		display: flex;
		align-items: center;
		margin: auto;
		padding: 0 12px;
	}
	.cap {
		width: 4px;
		height: 28px;
		border-radius: 2px;
		background: var(--outline);
	}
	.sleeve {
		width: 16px;
		height: 20px;
		background: var(--outline-variant);
	}
	.shaft {
		position: relative;
		width: 92px;
		height: 10px;
		border-radius: 3px;
		background: linear-gradient(var(--outline), var(--outline-variant), var(--outline));
	}
	.shaft-label {
		position: absolute;
		left: 50%;
		top: 50%;
		translate: -50% -50%;
		padding: 1px 8px;
		border: 1px solid var(--outline-variant);
		border-radius: 999px;
		background: var(--surface-container-highest);
		font-size: 11px;
		font-weight: 700;
		white-space: nowrap;
	}
	.disc {
		display: grid;
		place-items: center;
		width: 30px;
		margin: 0 2px;
		border: 1px solid rgb(0 0 0 / 0.22);
		border-radius: 4px;
		font-size: 11px;
		font-weight: 800;
	}
	.disc span {
		writing-mode: vertical-rl;
		rotate: 180deg;
	}
	.bar-heading {
		margin: 20px 0 8px;
	}
</style>
