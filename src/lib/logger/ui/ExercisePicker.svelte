<!--
	Choosing a lift. With nothing typed the list is what the athlete trains,
	most recent first; with a query it is ranked by how well each name matches.
-->
<script lang="ts">
	import { EXERCISE_CATEGORIES, type ExerciseCategory } from '../../core/enums.ts';
	import { REGIONS, type Region } from '../../core/load/modality-regions.ts';
	import { exerciseRegionLabel, rankExercises } from '../../core/strength/exercise-search.ts';
	import Icon from '../../ui/Icon.svelte';
	import Sheet from '../../ui/Sheet.svelte';
	import type { ExerciseOption } from '../model.ts';

	let {
		open = $bindable(false),
		exercises,
		onpick,
		oncreate
	}: {
		open?: boolean;
		exercises: readonly ExerciseOption[];
		onpick: (exercise: ExerciseOption) => void;
		/** Asked to add a lift the library does not have; the text is what was searched for. */
		oncreate: (seedName: string) => void;
	} = $props();

	const MAX_RECENT = 5;
	const EQUIPMENT_LABELS: Record<ExerciseCategory, string> = {
		barbell: 'Barbell',
		dumbbell: 'Dumbbell',
		machine: 'Machine',
		bodyweight: 'Bodyweight',
		cable: 'Cable',
		kettlebell: 'Kettlebell',
		other: 'Other'
	};

	let query = $state('');
	let region = $state<Region | null>(null);
	let equipment = $state<ExerciseCategory | null>(null);
	let choosing = $state<'muscle' | 'equipment' | null>(null);

	$effect(() => {
		if (open) {
			query = '';
			region = null;
			equipment = null;
			choosing = null;
		}
	});

	const filtered = $derived(
		rankExercises(
			exercises.filter(
				(e) => (region === null || e.region === region) && (equipment === null || e.category === equipment)
			),
			query,
			{
				nameOf: (e) => e.name,
				lastUsedOf: (e) => e.lastUsedMs,
				aliasesOf: (e) => e.aliases,
				groupOf: (e) => exerciseRegionLabel(e.region)
			}
		)
	);
	// With nothing typed, the first few results are the lifts used most recently.
	const recentCount = $derived.by(() => {
		if (query.trim() !== '') return 0;
		let n = 0;
		while (n < filtered.length && n < MAX_RECENT && filtered[n].lastUsedMs !== null) n++;
		return n;
	});
	// Only values the library actually holds, in their usual order.
	const regionsPresent = $derived(REGIONS.filter((r) => exercises.some((e) => e.region === r)));
	const equipmentPresent = $derived(EXERCISE_CATEGORIES.filter((c) => exercises.some((e) => e.category === c)));

	function pick(exercise: ExerciseOption) {
		onpick(exercise);
		open = false;
	}
</script>

<Sheet bind:open label="Choose an exercise" tall>
	<div class="search">
		<span class="search-icon"><Icon name="search" size={20} /></span>
		<!-- svelte-ignore a11y_autofocus -->
		<input
			class="field"
			type="search"
			bind:value={query}
			placeholder="Search exercises"
			aria-label="Search exercises"
			autocomplete="off"
			autocorrect="off"
			enterkeyhint="search"
			autofocus
		/>
	</div>

	<div class="filters">
		<button class="filter" class:active={region !== null} type="button" onclick={() => (region !== null ? (region = null) : (choosing = 'muscle'))}>
			{region === null ? 'Muscle' : exerciseRegionLabel(region)}
			<Icon name={region === null ? 'chevron-down' : 'close'} size={16} />
		</button>
		<button class="filter" class:active={equipment !== null} type="button" onclick={() => (equipment !== null ? (equipment = null) : (choosing = 'equipment'))}>
			{equipment === null ? 'Equipment' : EQUIPMENT_LABELS[equipment]}
			<Icon name={equipment === null ? 'chevron-down' : 'close'} size={16} />
		</button>
		{#if region !== null || equipment !== null}
			<button class="filter" type="button" onclick={() => ((region = null), (equipment = null))}>Clear</button>
		{/if}
	</div>

	<div class="list">
		{#if exercises.length === 0}
			<p class="empty body-medium muted">Loading exercises…</p>
		{:else if filtered.length === 0}
			<div class="empty">
				<p class="body-medium muted">
					{#if query.trim() === ''}
						No exercises match those filters.
					{:else}
						No exercises match “{query.trim()}”.
					{/if}
				</p>
				<button class="btn tonal" type="button" onclick={() => oncreate(query.trim())}>
					<Icon name="add" size={18} />
					<span class="ellipsis">{query.trim() === '' ? 'New exercise' : `Add “${query.trim()}”`}</span>
				</button>
			</div>
		{:else}
			{#each filtered as exercise, i (exercise.id)}
				{#if recentCount > 0 && i === 0}<p class="section-label header">Recent</p>{/if}
				{#if recentCount > 0 && i === recentCount}<p class="section-label header">All exercises</p>{/if}
				<button class="row-btn" type="button" onclick={() => pick(exercise)}>
					<span class="names">
						<span class="body-large">{exercise.name}</span>
						<span class="body-medium muted">{exerciseRegionLabel(exercise.region)}</span>
					</span>
					{#if exercise.isBodyweight}<span class="label-large muted">BW</span>{/if}
					<span class="muted"><Icon name="chevron-right" size={20} /></span>
				</button>
			{/each}
			<button class="row-btn" type="button" onclick={() => oncreate(query.trim())}>
				<span class="muted"><Icon name="add" /></span>
				<span class="names">
					<span class="body-large">New exercise</span>
					<span class="body-medium muted">Add a lift the library doesn't have</span>
				</span>
			</button>
		{/if}
	</div>
</Sheet>

<Sheet open={choosing !== null} label={choosing === 'muscle' ? 'Muscle' : 'Equipment'} onclose={() => (choosing = null)}>
	<h2 class="chooser-title">{choosing === 'muscle' ? 'Muscle' : 'Equipment'}</h2>
	{#if choosing === 'muscle'}
		{#each regionsPresent as r (r)}
			<button class="row-btn chooser-row" type="button" onclick={() => ((region = r), (choosing = null))}>{exerciseRegionLabel(r)}</button>
		{/each}
	{:else if choosing === 'equipment'}
		{#each equipmentPresent as c (c)}
			<button class="row-btn chooser-row" type="button" onclick={() => ((equipment = c), (choosing = null))}>{EQUIPMENT_LABELS[c]}</button>
		{/each}
	{/if}
</Sheet>

<style>
	.search {
		position: relative;
		flex: none;
		padding: 0 16px 8px;
	}
	.search .field {
		padding-left: 44px;
		appearance: none;
	}
	.search-icon {
		position: absolute;
		left: 30px;
		top: 16px;
		color: var(--on-surface-variant);
		pointer-events: none;
	}
	.filters {
		flex: none;
		display: flex;
		gap: 8px;
		height: 40px;
		padding: 0 16px;
		overflow-x: auto;
		scrollbar-width: none;
	}
	.filter {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		padding: 0 14px;
		border-radius: var(--radius);
		background: var(--surface-container-highest);
		color: var(--on-surface-variant);
		font-size: 13.5px;
		font-weight: 700;
		white-space: nowrap;
	}
	.filter.active {
		background: color-mix(in srgb, var(--primary) 14%, transparent);
		color: var(--primary);
	}
	.list {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding-bottom: 8px;
	}
	.header {
		padding: 12px 16px 2px;
	}
	.row-btn {
		min-height: 56px;
	}
	.names {
		flex: 1;
		min-width: 0;
		display: grid;
	}
	.body-large {
		font-size: 16px;
		line-height: 24px;
	}
	.empty {
		display: grid;
		justify-items: center;
		gap: 16px;
		padding: 48px 24px;
		text-align: center;
	}
	.ellipsis {
		overflow: hidden;
		text-overflow: ellipsis;
		max-width: 60vw;
	}
	.chooser-title {
		padding: 4px 20px 8px;
		font-size: 16px;
		font-weight: 800;
	}
	.chooser-row {
		padding: 8px 20px;
		min-height: 52px;
	}
</style>
