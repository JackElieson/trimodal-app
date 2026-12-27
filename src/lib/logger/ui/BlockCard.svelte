<!--
	One exercise in the session: its sets as a table (set, previous, weight,
	reps, tick), with volume and estimated 1RM underneath. It shows; every
	change is reported to the logger, which owns the session.
-->
<script lang="ts">
	import type { UnitSystem } from '../../core/enums.ts';
	import { solvePlates } from '../../core/strength/plate-math.ts';
	import { exerciseRegionLabel } from '../../core/strength/exercise-search.ts';
	import Icon from '../../ui/Icon.svelte';
	import {
		agoLabel,
		blockRpe,
		fmtWeight,
		parseReps,
		parseWeight,
		setLabels,
		unitLabel,
		weightText,
		type BlockStat,
		type ExerciseOption,
		type LoggerBlock,
		type LoggerSet
	} from '../model.ts';
	import NumField from './NumField.svelte';
	import PlateStrip from './PlateStrip.svelte';

	let {
		block,
		exercise,
		units,
		nowMs,
		stats,
		kit,
		onset,
		onaddset,
		onmenu,
		oneffort,
		onplates
	}: {
		block: LoggerBlock;
		exercise: ExerciseOption;
		units: UnitSystem;
		nowMs: number;
		stats: BlockStat[];
		/** The bar and plates for this lift, or null when plate math does not apply to it. */
		kit: { bar: number; plates: number[] } | null;
		onset: (setKey: string, patch: Partial<Pick<LoggerSet, 'reps' | 'weight' | 'done'>>) => void;
		onaddset: () => void;
		onmenu: (setKey: string) => void;
		oneffort: () => void;
		onplates: (setKey: string) => void;
	} = $props();

	const unit = $derived(unitLabel(units));
	const labels = $derived(setLabels(block));
	const done = $derived(block.sets.filter((s) => s.done).length);
	const rpe = $derived(blockRpe(block));

	// The row whose weight is being typed shows what goes on the bar. It is
	// tracked here, not read off focus, because tapping the strip takes focus
	// away from the field the strip belongs to.
	let plateRow = $state<string | null>(null);
	let holding = false;

	function previousText(set: LoggerSet): string {
		if (!set.last) return '—';
		if (!exercise.isBodyweight) return `${fmtWeight(set.last.weight)} × ${set.last.reps}`;
		return set.last.weight > 0 ? `+${fmtWeight(set.last.weight)} × ${set.last.reps}` : `${set.last.reps} reps`;
	}
</script>

<section class="card block" aria-label={exercise.name}>
	<div class="head">
		<div class="names">
			<h3 class="title-medium">{exercise.name}</h3>
			<p class="body-small muted">
				{exerciseRegionLabel(exercise.region)}{#if block.prefilledFromMs !== null}&nbsp; · &nbsp;<span class="from">from {agoLabel(block.prefilledFromMs, nowMs)}</span>{/if}
			</p>
		</div>
		{#if done > 0}<span class="label-large muted numeric">{done}/{block.sets.length}</span>{/if}
		<button
			class="effort"
			class:rated={rpe !== null}
			type="button"
			aria-label={rpe === null ? 'Rate how hard this lift was' : `Effort, RPE ${rpe}`}
			onclick={oneffort}
		>
			{rpe === null ? 'RPE' : `RPE ${rpe}`}
		</button>
	</div>

	<div class="grid heads section-label" aria-hidden="true">
		<span>Set</span>
		<span>Previous</span>
		<span>{exercise.isBodyweight ? '+' : ''}{unit}</span>
		<span>Reps</span>
		<span></span>
	</div>

	{#each block.sets as set, i (set.key)}
		{@const solution =
			kit && plateRow === set.key ? solvePlates({ target: set.weight, bar: kit.bar, plates: kit.plates }) : null}
		<div class="grid row">
			<button
				class="number numeric"
				class:warmup={set.type === 'warmup'}
				class:drop={set.type === 'drop'}
				class:failure={set.type === 'failure'}
				class:amrap={set.type === 'amrap'}
				type="button"
				aria-label="Set {i + 1} options"
				onclick={() => onmenu(set.key)}
			>
				{labels[i]}
			</button>
			<button
				class="previous numeric"
				type="button"
				disabled={!set.last}
				aria-label={set.last ? `Previous, ${previousText(set)}. Tap to use it.` : `Set ${i + 1}, no previous`}
				onclick={() => set.last && onset(set.key, { reps: set.last.reps, weight: set.last.weight })}
			>
				{previousText(set)}
			</button>
			<NumField
				value={set.weight}
				format={(w) => weightText(w, exercise.isBodyweight)}
				parse={(t) => parseWeight(t, exercise.isBodyweight)}
				onvalue={(weight) => onset(set.key, { weight })}
				label="Set {i + 1} weight, {unit}"
				placeholder={exercise.isBodyweight ? 'BW' : ''}
				decimal
				dim={set.done}
				onfocuschange={(focused) => {
					if (focused) {
						plateRow = set.key;
					} else {
						// Leave time for a tap on the strip to land before it is taken away.
						setTimeout(() => {
							if (plateRow === set.key && !holding) plateRow = null;
						}, 250);
					}
				}}
			/>
			<NumField
				value={set.reps}
				format={String}
				parse={parseReps}
				onvalue={(reps) => onset(set.key, { reps })}
				label="Set {i + 1} reps"
				dim={set.done}
			/>
			<label class="tick">
				<input type="checkbox" checked={set.done} aria-label="Set {i + 1} done" onchange={(e) => onset(set.key, { done: e.currentTarget.checked })} />
				<span class="box"><Icon name="check" size={18} /></span>
			</label>
		</div>
		{#if kit && solution}
			<div class="strip">
				<PlateStrip
					{solution}
					bar={kit.bar}
					{unit}
					metric={units === 'metric'}
					onhold={() => (holding = true)}
					onopen={() => {
						holding = false;
						plateRow = null;
						onplates(set.key);
					}}
				/>
			</div>
		{/if}
	{/each}

	<div class="foot">
		<button class="btn text" type="button" onclick={onaddset}><Icon name="add" size={18} /> Add set</button>
		<div class="stats">
			{#each stats as stat (stat.label)}
				<span class="body-small muted numeric">
					{stat.label} <strong>{stat.value}</strong>{#if stat.delta}<span class:up={stat.up}>&nbsp; {stat.up ? '▲' : '▼'}{stat.delta}</span>{/if}
				</span>
			{/each}
		</div>
	</div>
</section>

<style>
	.block {
		padding: 12px 12px 4px;
	}
	.head {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 0 4px 8px;
	}
	.names {
		flex: 1;
		min-width: 0;
	}
	.from {
		color: var(--primary);
		font-weight: 700;
	}
	.effort {
		min-height: 32px;
		padding: 0 12px;
		border: 1px solid var(--outline);
		border-radius: 8px;
		color: var(--on-surface-variant);
		font-size: 12px;
		font-weight: 700;
		white-space: nowrap;
	}
	.effort.rated {
		border-color: transparent;
		background: var(--secondary-container);
		color: var(--on-secondary-container);
	}
	.grid {
		display: grid;
		grid-template-columns: 30px 5fr 4fr 3fr 40px;
		gap: 6px;
		align-items: center;
	}
	.heads {
		padding: 0 0 4px;
		text-align: center;
		letter-spacing: 0.6px;
		font-size: 10px;
	}
	.row {
		padding: 3px 0;
	}
	.number {
		height: var(--touch);
		border-radius: 8px;
		background: var(--surface-container-highest);
		font-size: 14px;
		font-weight: 800;
	}
	.number.warmup {
		color: #cc8a1f;
		background: rgb(204 138 31 / 0.18);
	}
	.number.drop {
		color: #3d7fc4;
		background: rgb(61 127 196 / 0.18);
	}
	.number.failure {
		color: #c94f45;
		background: rgb(201 79 69 / 0.18);
	}
	.number.amrap {
		color: #6e4fc9;
		background: rgb(110 79 201 / 0.18);
	}
	.previous {
		height: var(--touch);
		padding: 0 2px;
		color: var(--on-surface-variant);
		font-size: 14px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.tick {
		display: grid;
		place-items: center;
		height: var(--touch);
		cursor: pointer;
	}
	.tick input {
		position: absolute;
		opacity: 0;
		width: 40px;
		height: var(--touch);
		margin: 0;
		cursor: pointer;
	}
	.box {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border: 2px solid var(--outline);
		border-radius: 8px;
		color: transparent;
	}
	.tick input:checked + .box {
		border-color: var(--primary);
		background: var(--primary);
		color: var(--on-primary);
	}
	.tick input:focus-visible + .box {
		outline: 2px solid var(--primary);
		outline-offset: 2px;
	}
	.strip {
		padding: 0 0 4px 36px;
	}
	.foot {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-top: 2px;
	}
	.foot .btn {
		padding: 0 8px;
	}
	.stats {
		flex: 1;
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 2px 14px;
		padding-right: 4px;
	}
	.stats strong {
		color: var(--on-surface);
		font-weight: 700;
	}
	.up {
		color: var(--positive);
	}
</style>
