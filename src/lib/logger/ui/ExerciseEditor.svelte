<!--
	Adding a lift the library does not have. The region is the field that
	matters: it routes each set's load to a body part, so it is asked for and
	explained, never guessed.
-->
<script lang="ts">
	import {
		EXERCISE_CATEGORIES,
		LOADING_TYPES,
		type ExerciseCategory,
		type LoadingType
	} from '../../core/enums.ts';
	import { REGIONS, type Region } from '../../core/load/modality-regions.ts';
	import { exerciseRegionLabel } from '../../core/strength/exercise-search.ts';
	import Sheet from '../../ui/Sheet.svelte';
	import { foldExerciseName } from '../wire.ts';

	let {
		open = $bindable(false),
		initialName = '',
		takenNames,
		onadd
	}: {
		open?: boolean;
		/** What was in the search box, as a starting name. */
		initialName?: string;
		/** Folded names of every lift the athlete can already pick. */
		takenNames: ReadonlySet<string>;
		onadd: (exercise: { name: string; region: Region; category: ExerciseCategory; loadingType: LoadingType }) => void;
	} = $props();

	const CATEGORY_LABELS: Record<ExerciseCategory, string> = {
		barbell: 'Barbell',
		dumbbell: 'Dumbbell',
		machine: 'Machine',
		bodyweight: 'Bodyweight',
		cable: 'Cable',
		kettlebell: 'Kettlebell',
		other: 'Other'
	};
	const LOADING_LABELS: Record<LoadingType, string> = { compound: 'Compound', isolation: 'Isolation' };

	let name = $state('');
	let region = $state<Region>('systemic');
	let category = $state<ExerciseCategory>('barbell');
	let loadingType = $state<LoadingType>('compound');

	$effect(() => {
		if (open) {
			name = initialName;
			region = 'systemic';
			category = 'barbell';
			loadingType = 'compound';
		}
	});

	const trimmed = $derived(name.trim().replace(/\s+/g, ' '));
	const taken = $derived(trimmed !== '' && takenNames.has(foldExerciseName(trimmed)));
	const canSave = $derived(trimmed !== '' && !taken);

	function save() {
		if (!canSave) return;
		onadd({ name: trimmed, region, category, loadingType });
		open = false;
	}
</script>

<Sheet bind:open label="New exercise">
	<form
		class="body"
		onsubmit={(e) => {
			e.preventDefault();
			save();
		}}
	>
		<h2 class="title-large">New exercise</h2>

		<label class="name">
			<span class="label-small muted">Name</span>
			<!-- svelte-ignore a11y_autofocus -->
			<input
				class="field"
				class:invalid={taken}
				type="text"
				bind:value={name}
				placeholder="Zercher Squat"
				autocapitalize="words"
				autocomplete="off"
				enterkeyhint="done"
				maxlength="120"
				aria-invalid={taken}
				autofocus
			/>
			{#if taken}<span class="body-small error-text">You already have a lift by that name</span>{/if}
		</label>

		<p class="section-label group">Where the fatigue lands</p>
		<div class="chips" role="radiogroup" aria-label="Where the fatigue lands">
			{#each REGIONS as r (r)}
				<button class="chip" class:selected={region === r} type="button" role="radio" aria-checked={region === r} onclick={() => (region = r)}>
					{exerciseRegionLabel(r)}
				</button>
			{/each}
		</div>
		<p class="body-small muted note">
			This is the one that matters. It routes the load, so it is what lets readiness tell your legs
			from your bench — a lift tagged wrong quietly fatigues the wrong part of you.
		</p>

		<p class="section-label group">Equipment</p>
		<div class="chips" role="radiogroup" aria-label="Equipment">
			{#each EXERCISE_CATEGORIES as c (c)}
				<button class="chip" class:selected={category === c} type="button" role="radio" aria-checked={category === c} onclick={() => (category = c)}>
					{CATEGORY_LABELS[c]}
				</button>
			{/each}
		</div>
		<p class="body-small muted note">
			{#if category === 'bodyweight'}
				Logged as reps, plus any weight you add.
			{:else if category === 'barbell'}
				Gets plate math: what to load for a given weight.
			{:else}
				Logged as weight × reps.
			{/if}
		</p>

		<p class="section-label group">Movement</p>
		<div class="chips two" role="radiogroup" aria-label="Movement">
			{#each LOADING_TYPES as l (l)}
				<button class="chip" class:selected={loadingType === l} type="button" role="radio" aria-checked={loadingType === l} onclick={() => (loadingType = l)}>
					{LOADING_LABELS[l]}
				</button>
			{/each}
		</div>

		<button class="btn filled wide tall submit" type="submit" disabled={!canSave}>Add exercise</button>
	</form>
</Sheet>

<style>
	.body {
		padding: 0 20px 24px;
	}
	.name {
		display: grid;
		gap: 4px;
		margin-top: 16px;
	}
	.field.invalid {
		border-color: var(--error);
	}
	.group {
		margin: 20px 0 8px;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.chips.two .chip {
		flex: 1;
	}
	.chip {
		min-height: var(--touch);
		padding: 8px 12px;
		border: 1px solid var(--outline-variant);
		border-radius: var(--radius);
		background: var(--surface-container-high);
		color: var(--on-surface-variant);
		font-size: 14px;
		font-weight: 600;
	}
	.chip.selected {
		border: 2px solid var(--primary);
		padding: 7px 11px;
		background: var(--secondary-container);
		color: var(--on-secondary-container);
		font-weight: 800;
	}
	.note {
		margin-top: 8px;
		line-height: 1.35;
	}
	.submit {
		margin-top: 24px;
	}
</style>
