<!--
	A meal, open for correcting: its name, what it adds to the day's protein, its
	figures, and the rows they were built from. Used for a meal about to be
	logged and for one already in the log; the page around it decides what
	"done" means.

	It never changes the meal itself: every change goes through `onchange`
	with the meal as it should now be.
-->
<script lang="ts">
	import { isDatabaseId, rowInServing } from '#lib/core/food/food-item.ts';
	import { MAX_NAME_LENGTH, MEAL_FIGURE_MAX } from '#lib/core/food/meal.ts';
	import {
		addIngredients,
		canRemoveIngredient,
		figuresAreHandSet,
		formatAmount,
		parseAmount,
		removeIngredient,
		rename,
		setAmount,
		setFigure,
		setRow,
		type MealDraft
	} from '#lib/core/food/meal-edit.ts';
	import { roundWhole, type NutrientKey } from '#lib/core/food/nutrients.ts';
	import { plural } from '#lib/food/format.ts';
	import Dialog from '#lib/ui/Dialog.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import NumberDialog from '#lib/ui/NumberDialog.svelte';
	import AddIngredientSheet from './AddIngredientSheet.svelte';
	import Meter from './Meter.svelte';
	import ServingSheet from './ServingSheet.svelte';

	let {
		draft,
		dayProteinBefore,
		proteinTarget,
		lookup = false,
		ai = false,
		caption = null,
		note = null,
		onchange
	}: {
		draft: MealDraft;
		/** The day's protein without this meal. */
		dayProteinBefore: number;
		proteinTarget: number;
		/** Whether the food database can be asked: for an ingredient's servings, and for one to add. */
		lookup?: boolean;
		/** Whether a model is set up: an ingredient can then be read from a photo or a description. */
		ai?: boolean;
		/** A line under the name, such as the brand of a food just looked up. */
		caption?: string | null;
		/** Something to know before logging it, such as a portion a model was unsure of. */
		note?: string | null;
		onchange: (next: MealDraft) => void;
	} = $props();

	const FIGURES: Record<NutrientKey, { label: string; unit: string }> = {
		kcal: { label: 'Calories', unit: 'kcal' },
		protein: { label: 'Protein', unit: 'g' },
		carbs: { label: 'Carbs', unit: 'g' },
		fat: { label: 'Fat', unit: 'g' },
		saturatedFat: { label: 'Saturated fat', unit: 'g' },
		sugars: { label: 'Sugars', unit: 'g' },
		fiber: { label: 'Fiber', unit: 'g' },
		sodium: { label: 'Sodium', unit: 'mg' }
	};
	const MAIN: NutrientKey[] = ['kcal', 'carbs', 'fat'];
	const OTHER: NutrientKey[] = ['fiber', 'sugars', 'saturatedFat', 'sodium'];

	// ---- The day's protein with this meal in it ---------------------------------
	const dayProtein = $derived(dayProteinBefore + draft.figures.protein);
	const scale = $derived(proteinTarget > 0 ? proteinTarget : Math.max(1, dayProtein));

	// ---- One figure at a time ----------------------------------------------------
	let editing = $state<NutrientKey>('kcal');
	let figureOpen = $state(false);
	function edit(key: NutrientKey) {
		editing = key;
		figureOpen = true;
	}

	// ---- The name ----------------------------------------------------------------
	let nameOpen = $state(false);
	let nameText = $state('');
	function openName() {
		nameText = draft.name;
		nameOpen = true;
	}

	// ---- Rows --------------------------------------------------------------------
	function amountTyped(index: number, field: HTMLInputElement) {
		const amount = parseAmount(field.value);
		if (amount !== draft.ingredients[index].serving) onchange(setAmount(draft, index, amount));
		field.value = formatAmount(amount);
	}

	let addOpen = $state(false);

	// The row whose serving is being changed, by its place in the list.
	let servingOf = $state<number | null>(null);
	let servingOpen = $state(false);
	function openServing(index: number) {
		servingOf = index;
		servingOpen = true;
	}

	let otherOpen = $state(false);
</script>

<button class="name" type="button" onclick={openName}>
	<span class="title-large">{draft.name}</span><span class="muted"><Icon name="edit" size={18} /></span>
	<span class="visually-hidden">Rename</span>
</button>
{#if caption}<p class="body-medium muted caption">{caption}</p>{/if}
{#if note}<p class="body-medium heads-up" role="note"><Icon name="warning" size={20} /><span>{note}</span></p>{/if}

<button class="band card" type="button" onclick={() => edit('protein')}>
	<span class="side">
		<span class="label-small muted">THIS MEAL</span>
		<span class="big numeric">+{draft.figures.protein}<span class="small">{' g protein'}</span></span>
	</span>
	<span class="side end">
		<span class="label-small muted">THE DAY</span>
		<span class="big numeric">{dayProtein}<span class="small">{proteinTarget > 0 ? ` / ${proteinTarget} g` : ' g'}</span></span>
	</span>
	<span class="bar"><Meter from={dayProteinBefore / scale} share={dayProtein / scale} /></span>
</button>

<div class="tiles">
	{#each MAIN as key (key)}
		<button class="tile card" type="button" onclick={() => edit(key)}>
			<span class="title-medium numeric">{draft.figures[key]}{key === 'kcal' ? '' : ' g'}</span>
			<span class="label-small muted">{FIGURES[key].label}</span>
		</button>
	{/each}
</div>

{#if figuresAreHandSet(draft)}
	<p class="body-small muted note">
		These totals were set by hand and differ from what the ingredients add up to. Changing an ingredient recounts them.
	</p>
{/if}

<div class="head">
	<h2 class="section-label">Ingredients</h2>
	{#if draft.ingredients.length > 0}
		<span class="body-small muted">{plural(draft.ingredients.length, 'item', 'items')}</span>
	{/if}
</div>
{#if draft.ingredients.length > 0}
	<div class="card rows">
		{#each draft.ingredients as row, i (i)}
			<div class="row">
				<span class="grow">
					<span class="title-small">{row.name}</span>
					<span class="body-small muted numeric">
						{roundWhole(row.proteins * row.serving)} g protein · {roundWhole(row.kcalPer * row.serving)} kcal
					</span>
				</span>
				<span class="amount">
					<label>
						<span class="visually-hidden">Amount of {row.name}</span>
						<input
							class="num numeric"
							inputmode="decimal"
							autocomplete="off"
							value={formatAmount(row.serving)}
							onfocus={(e) => e.currentTarget.select()}
							onblur={(e) => amountTyped(i, e.currentTarget)}
							onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
						/>
					</label>
					{#if lookup && isDatabaseId(row.id)}
						<button class="unit-btn body-small" type="button" aria-label="Change the serving of {row.name}" onclick={() => openServing(i)}>
							<span class="unit">{row.unit}</span><Icon name="chevron-down" size={16} />
						</button>
					{:else}
						<span class="body-small muted unit">{row.unit}</span>
					{/if}
				</span>
				{#if canRemoveIngredient(draft)}
					<button class="icon-btn" type="button" aria-label="Remove {row.name}" onclick={() => onchange(removeIngredient(draft, i))}>
						<Icon name="close" size={18} />
					</button>
				{/if}
			</div>
		{/each}
	</div>
{:else}
	<p class="body-small muted note">This meal was entered as totals, with no ingredients listed.</p>
{/if}
<button class="btn outlined wide" type="button" onclick={() => (addOpen = true)}><Icon name="add" size={18} />Add ingredient</button>

<button class="other-head" type="button" aria-expanded={otherOpen} onclick={() => (otherOpen = !otherOpen)}>
	<span class="section-label">Other nutrients</span>
	<span class="muted"><Icon name={otherOpen ? 'chevron-up' : 'chevron-down'} size={20} /></span>
</button>
{#if otherOpen}
	<div class="tiles four">
		{#each OTHER as key (key)}
			<button class="tile card" type="button" onclick={() => edit(key)}>
				<span class="title-medium numeric">{draft.figures[key]} {FIGURES[key].unit}</span>
				<span class="label-small muted">{FIGURES[key].label}</span>
			</button>
		{/each}
	</div>
{/if}

<NumberDialog
	bind:open={figureOpen}
	title={FIGURES[editing].label}
	unit={FIGURES[editing].unit}
	value={draft.figures[editing]}
	min={0}
	max={MEAL_FIGURE_MAX[editing]}
	onset={(value) => onchange(setFigure(draft, editing, value))}
/>

<Dialog bind:open={nameOpen} title="Rename meal">
	<form
		id="rename-meal"
		onsubmit={(e) => {
			e.preventDefault();
			onchange(rename(draft, nameText));
			nameOpen = false;
		}}
	>
		<!-- svelte-ignore a11y_autofocus -->
		<input class="field" aria-label="Meal name" maxlength={MAX_NAME_LENGTH} autocapitalize="sentences" autofocus bind:value={nameText} />
	</form>
	{#snippet actions()}
		<button class="btn text" type="button" onclick={() => (nameOpen = false)}>Cancel</button>
		<button class="btn text" type="submit" form="rename-meal">Save</button>
	{/snippet}
</Dialog>

<AddIngredientSheet bind:open={addOpen} {lookup} {ai} onadd={(rows) => onchange(addIngredients(draft, rows))} />

<ServingSheet
	bind:open={servingOpen}
	row={servingOf === null ? null : (draft.ingredients[servingOf] ?? null)}
	onpick={(serving) => {
		const row = servingOf === null ? undefined : draft.ingredients[servingOf];
		if (row && servingOf !== null) onchange(setRow(draft, servingOf, rowInServing(row, serving)));
	}}
/>

<style>
	.name {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: var(--touch);
		text-align: left;
	}
	.caption {
		margin: -10px 0 0;
	}
	.heads-up {
		display: flex;
		gap: 10px;
		margin: 0;
		padding: 12px 14px;
		border-radius: var(--radius);
		background: color-mix(in srgb, var(--band-light) 18%, var(--surface));
	}
	.band {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 10px 12px;
		width: 100%;
		padding: 14px 16px;
		text-align: left;
		background: var(--secondary-container);
		color: var(--on-secondary-container);
	}
	.band .muted {
		color: inherit;
		opacity: 0.75;
	}
	.side {
		display: grid;
	}
	.side.end {
		justify-items: end;
	}
	.big {
		font-size: 24px;
		line-height: 30px;
		font-weight: 700;
	}
	.small {
		font-size: 14px;
		font-weight: 600;
		opacity: 0.8;
	}
	.bar {
		grid-column: 1 / -1;
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 8px;
	}
	.tiles.four {
		grid-template-columns: repeat(2, 1fr);
	}
	.tile {
		display: grid;
		justify-items: center;
		gap: 2px;
		padding: 12px 4px;
	}
	.note {
		padding: 0 4px;
	}
	.head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		margin: 8px 4px 0;
	}
	.rows {
		overflow: hidden;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 60px;
		padding: 8px 8px 8px 16px;
		border-bottom: 1px solid var(--outline-variant);
	}
	.row:last-child {
		border-bottom: 0;
	}
	.grow {
		flex: 1;
		min-width: 0;
		display: grid;
	}
	.amount {
		display: flex;
		align-items: center;
		gap: 6px;
		max-width: 52%;
	}
	.unit-btn {
		display: flex;
		align-items: center;
		gap: 2px;
		min-width: 0;
		min-height: 40px;
		padding: 0 6px 0 10px;
		border-radius: 10px;
		background: var(--surface-container-high);
		color: var(--on-surface);
	}
	.num {
		width: 60px;
		min-height: 40px;
		padding: 0 8px;
		border: 1px solid var(--outline-variant);
		border-radius: 10px;
		background: transparent;
		text-align: right;
		font-size: 16px;
	}
	.num:focus {
		outline: none;
		border-color: var(--primary);
	}
	.unit {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.other-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		width: 100%;
		min-height: var(--touch);
		padding: 0 4px;
	}
</style>
