<!--
	The servings the food database has for one row of a meal: "100 g", "1 cup,
	chopped", "1 oz". Picking one recounts the row in it and keeps the amount, so
	2 cups becomes 2 of whatever was picked.
-->
<script lang="ts">
	import { servingIndexOf, servingWeight, type FoodItem, type FoodServing } from '#lib/core/food/food-item.ts';
	import type { MealIngredient } from '#lib/core/food/ingredient.ts';
	import { foodById } from '#lib/food/lookup.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import Sheet from '#lib/ui/Sheet.svelte';

	let {
		open = $bindable(false),
		row,
		onpick
	}: {
		open?: boolean;
		/** The row whose serving is being changed. */
		row: MealIngredient | null;
		onpick: (serving: FoodServing) => void;
	} = $props();

	let food = $state<FoodItem | null>(null);
	let problem = $state<string | null>(null);

	$effect(() => {
		if (!open || !row) return;
		const id = row.id;
		food = null;
		problem = null;
		void foodById(id).then((asked) => {
			if (!open || row?.id !== id) return;
			if (asked.ok) food = asked.food;
			else problem = asked.message;
		});
	});

	const current = $derived(food && row ? servingIndexOf(food, row) : -1);
</script>

<Sheet bind:open label="Serving">
	<div class="servings">
		<h2 class="title-medium">{food?.name ?? row?.name ?? 'Serving'}</h2>
		{#if problem}
			<p class="body-medium error-text" role="alert">{problem}</p>
		{:else if !food}
			<p class="body-medium muted">Looking up its servings…</p>
		{:else}
			{#if food.servings.length === 1}
				<p class="body-small muted">The food database has one serving for this food.</p>
			{/if}
			<div class="card list" role="radiogroup" aria-label="Serving">
				{#each food.servings as serving, i (i)}
					<button
						class="row-btn item"
						type="button"
						role="radio"
						aria-checked={i === current}
						onclick={() => {
							onpick(serving);
							open = false;
						}}
					>
						<span class="grow">
							<span class="title-small">{serving.description}</span>
							<span class="body-small muted numeric">
								{serving.kcal} kcal · {serving.protein} g protein{servingWeight(serving) ? ` · ${servingWeight(serving)}` : ''}
							</span>
						</span>
						{#if i === current}<span class="on"><Icon name="check" size={20} /></span>{/if}
					</button>
				{/each}
			</div>
		{/if}
		<div class="actions">
			<button class="btn text" type="button" onclick={() => (open = false)}>Cancel</button>
		</div>
	</div>
</Sheet>

<style>
	.servings {
		display: grid;
		gap: 10px;
		padding: 8px 16px calc(12px + var(--safe-bottom));
	}
	.servings p {
		margin: 0;
	}
	.list {
		overflow: hidden;
		background: var(--surface-container);
	}
	.item {
		min-height: 56px;
		border-bottom: 1px solid var(--outline-variant);
	}
	.item:last-child {
		border-bottom: 0;
	}
	.item[aria-checked='true'] {
		background: var(--secondary-container);
		color: var(--on-secondary-container);
	}
	.grow {
		flex: 1;
		min-width: 0;
		display: grid;
	}
	.on {
		color: var(--primary);
	}
	.actions {
		display: flex;
		justify-content: flex-end;
	}
</style>
