<!--
	Searching the food database: a field, and under it what was found. Picking a
	row fetches the food with all its servings and hands it to the page.

	A search goes out a moment after the typing stops, so a word typed at speed
	is one request and not six.
-->
<script lang="ts">
	import { resultSubtitle, type FoodItem, type FoodSearchResult } from '#lib/core/food/food-item.ts';
	import { foodById, searchFoods } from '#lib/food/lookup.ts';
	import Icon from '#lib/ui/Icon.svelte';

	let {
		onpick,
		onscan,
		active = $bindable(false)
	}: {
		onpick: (food: FoodItem) => void;
		/** Given when a barcode can be scanned from here. */
		onscan?: () => void;
		/** Whether something has been typed: the page hides what the results replace. */
		active?: boolean;
	} = $props();

	const PAUSE_MS = 300;
	const SHORTEST = 2;

	let query = $state('');
	let results = $state<FoodSearchResult[] | null>(null);
	/** What `results` answers. */
	let answered = $state('');
	let searching = $state(false);
	let problem = $state<string | null>(null);
	let opening = $state<string | null>(null);

	let timer: ReturnType<typeof setTimeout> | undefined;
	// Only the newest search may show its answer.
	let round = 0;

	const wanted = $derived(query.trim().replace(/\s+/g, ' '));
	$effect(() => {
		active = wanted !== '';
	});

	function typed() {
		clearTimeout(timer);
		round++;
		problem = null;
		if (wanted.length < SHORTEST) {
			results = null;
			searching = false;
			return;
		}
		searching = true;
		const mine = round;
		const term = wanted;
		timer = setTimeout(async () => {
			const asked = await searchFoods(term);
			if (mine !== round) return;
			searching = false;
			if (asked.ok) {
				results = asked.results;
				answered = term;
			} else {
				results = null;
				problem = asked.message;
			}
		}, PAUSE_MS);
	}

	function clear() {
		query = '';
		typed();
	}

	async function pick(row: FoodSearchResult) {
		if (opening) return;
		opening = row.foodId;
		problem = null;
		const asked = await foodById(row.foodId);
		opening = null;
		if (asked.ok) onpick(asked.food);
		else problem = asked.message;
	}

	$effect(() => () => clearTimeout(timer));
</script>

<div class="bar">
	<label class="box">
		<span class="muted"><Icon name="search" size={20} /></span>
		<span class="visually-hidden">Search for a food</span>
		<input
			id="food-search"
			class="input"
			type="text"
			inputmode="search"
			enterkeyhint="search"
			autocomplete="off"
			autocorrect="off"
			spellcheck="false"
			maxlength="100"
			placeholder="Search for a food"
			bind:value={query}
			oninput={typed}
			onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
		/>
		{#if query !== ''}
			<button class="icon-btn" type="button" aria-label="Clear the search" onclick={clear}><Icon name="close" size={18} /></button>
		{/if}
	</label>
	{#if onscan}
		<button class="icon-btn scan" type="button" aria-label="Scan a barcode" onclick={onscan}><Icon name="barcode" /></button>
	{/if}
</div>

{#if active}
	<div class="found" aria-live="polite">
		{#if problem}
			<p class="body-medium error-text" role="alert">{problem}</p>
		{/if}
		{#if wanted.length < SHORTEST}
			<p class="body-medium muted">Type at least two letters.</p>
		{:else if results === null}
			{#if searching}<p class="body-medium muted">Searching…</p>{/if}
		{:else if results.length === 0}
			<p class="body-medium muted">Nothing in the food database matches “{answered}”.</p>
		{:else}
			<div class="card list" class:stale={searching}>
				{#each results as row (row.foodId)}
					<button class="row-btn item" type="button" disabled={opening !== null} onclick={() => void pick(row)}>
						<span class="grow">
							<span class="title-small clip">{row.name}</span>
							{#if resultSubtitle(row) !== ''}
								<span class="body-small muted clip numeric">{resultSubtitle(row)}</span>
							{/if}
						</span>
						<span class="muted body-small">
							{#if opening === row.foodId}Opening…{:else}<Icon name="chevron-right" size={20} />{/if}
						</span>
					</button>
				{/each}
			</div>
			<p class="body-small muted powered">Powered by FatSecret</p>
		{/if}
	</div>
{/if}

<style>
	.bar {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.box {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 52px;
		padding: 0 4px 0 14px;
		border: 1px solid var(--outline);
		border-radius: var(--radius);
	}
	.box:focus-within {
		border-color: var(--primary);
		box-shadow: inset 0 0 0 1px var(--primary);
	}
	.input {
		flex: 1;
		min-width: 0;
		min-height: 50px;
		border: 0;
		background: transparent;
		/* 16px or iOS zooms the page when the field takes focus. */
		font-size: 16px;
	}
	.input:focus {
		outline: none;
	}
	.input::placeholder {
		color: var(--on-surface-variant);
		opacity: 0.7;
	}
	.scan {
		width: 52px;
		height: 52px;
		border-radius: var(--radius);
		background: var(--secondary-container);
		color: var(--on-secondary-container);
	}
	.found {
		display: grid;
		gap: 8px;
		margin-top: 12px;
	}
	.found p {
		margin: 0;
		padding: 0 4px;
	}
	.list {
		overflow: hidden;
	}
	.list.stale {
		opacity: 0.6;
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
	.powered {
		text-align: center;
	}
</style>
