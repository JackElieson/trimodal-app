<!--
	Adding food to a day: search the food database, scan a barcode, have a model
	read a photo or a description, type it in, or pick something eaten before.
	Whichever it is, the meal goes to the review page; nothing is stored here.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { isIsoDay } from '#lib/core/days.ts';
	import { draftOfFood, type FoodItem } from '#lib/core/food/food-item.ts';
	import type { Favorite, Meal } from '#lib/core/food/meal.ts';
	import { draftOf } from '#lib/core/food/meal-edit.ts';
	import { MAX_DESCRIPTION_LENGTH } from '#lib/core/food/analysis.ts';
	import { setPendingAnalysis, shrinkForAnalysis } from '#lib/food/analysis.ts';
	import { setPendingMeal } from '#lib/food/client.ts';
	import { dayPhrase } from '#lib/food/format.ts';
	import BarcodeScanner from '#lib/food/ui/BarcodeScanner.svelte';
	import FoodSearch from '#lib/food/ui/FoodSearch.svelte';
	import type { FoodDay } from '#lib/server/food.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import ServerNotice from '#lib/ui/ServerNotice.svelte';
	import Sheet from '#lib/ui/Sheet.svelte';
	import { serverData } from '#lib/ui/server-data.svelte.ts';

	const asked = $derived(page.url.searchParams.get('day'));
	const source = serverData<{ today: string; day: FoodDay; favorites: Favorite[]; recents: Meal[]; lookup: boolean; ai: boolean }>(
		() => (isIsoDay(asked) ? `/api/food/day?day=${asked}` : '/api/food/day'),
		(answer) => answer
	);
	const data = $derived(source.data);

	function pick(food: Favorite | Meal) {
		if (!data) return;
		setPendingMeal({ day: data.day.day, draft: draftOf({ ...food, origin: 'relog' }) });
		void goto('/food/review');
	}

	let searching = $state(false);
	let scanning = $state(false);

	/** A food from the database starts as one of its suggested serving; the review page changes that. */
	function found(food: FoodItem, origin: 'search' | 'barcode') {
		if (!data) return;
		setPendingMeal({ day: data.day.day, draft: draftOfFood(food, origin), caption: food.brand });
		void goto('/food/review');
	}

	// ---- A photo or a description, read by a model -------------------------------
	let photoProblem = $state<string | null>(null);
	async function photoChosen(input: HTMLInputElement) {
		const file = input.files?.[0];
		input.value = '';
		if (!file || !data) return;
		photoProblem = null;
		try {
			setPendingAnalysis({ day: data.day.day, photo: await shrinkForAnalysis(file) });
		} catch {
			photoProblem = 'That file could not be read as a picture.';
			return;
		}
		void goto('/food/analyze');
	}

	let describing = $state(false);
	let description = $state('');
	function describe() {
		const said = description.trim();
		if (said === '' || !data) return;
		setPendingAnalysis({ day: data.day.day, description: said });
		describing = false;
		void goto('/food/analyze');
	}

	onMount(async () => {
		await source.load();
		// A scan has become likely: the server loads the model now, if it is to be kept loaded.
		// Sent as JSON, as every write is: a POST with no type is treated as a form, and refused across origins.
		if (source.data?.ai) {
			void fetch('/api/food/ai/warm', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
		}
	});
</script>

<svelte:head><title>Add food · Trimodal</title></svelte:head>

<main class="page add">
	<div class="appbar">
		<button class="icon-btn" type="button" aria-label="Back" onclick={() => history.back()}><Icon name="chevron-left" /></button>
		<h1 class="title-medium">Add food</h1>
		<span class="icon-btn"></span>
	</div>

	<ServerNotice {source} />

	{#if data}
		{#if data.day.day !== data.today}
			<p class="body-medium muted for">For {dayPhrase(data.day.day, data.today)}.</p>
		{/if}

		{#if data.lookup}
			<FoodSearch bind:active={searching} onpick={(food) => found(food, 'search')} onscan={() => (scanning = true)} />
			<BarcodeScanner bind:open={scanning} onfound={(food) => found(food, 'barcode')} />
		{/if}

		<div class="ways" class:spaced={data.lookup}>
			{#if data.ai}
				<label class="btn tonal tall way">
					<Icon name="camera" size={20} />Photo
					<input class="visually-hidden" type="file" accept="image/*" aria-label="A photo of the meal" onchange={(e) => void photoChosen(e.currentTarget)} />
				</label>
				<button class="btn tonal tall way" type="button" onclick={() => (describing = true)}><Icon name="notes" size={20} />Describe</button>
			{/if}
			<a class="btn tall way" class:filled={!data.lookup && !data.ai} class:tonal={data.lookup || data.ai} href="/food/custom?day={data.day.day}">
				<Icon name="edit" size={20} />Type it in
			</a>
		</div>
		{#if photoProblem}<p class="body-medium error-text" role="alert">{photoProblem}</p>{/if}

		{#if !data.lookup || !data.ai}
			<p class="body-small muted setup">
				{#if !data.lookup}
					Searching for a food and scanning a barcode need a lookup server.
					<a href="/settings/lookup">Set up food lookup</a>
				{/if}
				{#if !data.ai}
					Reading a meal from a photo or a description needs an AI model.
					<a href="/settings/ai">Set up an AI model</a>
				{/if}
			</p>
		{/if}

		{#each searching ? [] : [{ title: 'Favourites', foods: data.favorites, none: 'Star a meal and it is kept here.' }, { title: 'Recent', foods: data.recents, none: 'Meals you log show up here to log again.' }] as group (group.title)}
			<h2 class="section-label heading">{group.title}</h2>
			{#if group.foods.length > 0}
				<div class="card list">
					{#each group.foods as food (food.id)}
						<button class="row-btn item" type="button" onclick={() => pick(food)}>
							<span class="grow">
								<span class="title-small clip">{food.name}</span>
								<span class="body-small muted numeric">{food.kcal} kcal · {food.protein} g protein</span>
							</span>
							<span class="muted"><Icon name="chevron-right" size={20} /></span>
						</button>
					{/each}
				</div>
			{:else}
				<p class="body-medium muted none">{group.none}</p>
			{/if}
		{/each}
	{/if}
</main>

<Sheet bind:open={describing} label="Describe a meal">
	<form
		class="describe"
		onsubmit={(e) => {
			e.preventDefault();
			describe();
		}}
	>
		<h2 class="title-medium">Describe the meal</h2>
		<label class="visually-hidden" for="describe-text">What was eaten</label>
		<textarea
			id="describe-text"
			class="field"
			rows="4"
			maxlength={MAX_DESCRIPTION_LENGTH}
			autocapitalize="sentences"
			placeholder="2 eggs and toast with butter"
			bind:value={description}
		></textarea>
		<p class="body-small muted">Amounts and brands make the estimate closer.</p>
		<div class="actions">
			<button class="btn text" type="button" onclick={() => (describing = false)}>Cancel</button>
			<button class="btn filled" type="submit" disabled={description.trim() === ''}>Estimate</button>
		</div>
	</form>
</Sheet>

<style>
	.add {
		padding: var(--safe-top) 16px 32px;
	}
	.appbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		height: 56px;
		margin: 0 -8px 4px;
	}
	.for {
		margin: 0 4px 12px;
	}
	.ways {
		display: flex;
		gap: 8px;
	}
	.ways.spaced {
		margin-top: 12px;
	}
	.way {
		flex: 1;
		min-width: 0;
		gap: 8px;
		padding-inline: 8px;
		cursor: pointer;
	}
	.setup {
		margin: 12px 4px 0;
	}
	.setup a {
		color: var(--primary);
	}
	.describe {
		display: grid;
		gap: 10px;
		padding: 8px 16px calc(16px + var(--safe-bottom));
	}
	.describe p,
	.describe h2 {
		margin: 0;
	}
	.describe textarea {
		resize: none;
		font: inherit;
		font-size: 16px;
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}
	.heading {
		margin: 24px 4px 8px;
	}
	.list {
		overflow: hidden;
	}
	.item {
		min-height: 60px;
		border-bottom: 1px solid var(--outline-variant);
	}
	.item:last-child {
		border-bottom: 0;
	}
	.grow {
		flex: 1;
		min-width: 0;
		display: grid;
	}
	.clip {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.none {
		padding: 0 4px;
	}
</style>
