<!-- A food typed in by hand: a name and its totals, logged as they are. -->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { isIsoDay } from '#lib/core/days.ts';
	import { MAX_NAME_LENGTH } from '#lib/core/food/meal.ts';
	import { noNutrients } from '#lib/core/food/nutrients.ts';
	import { send } from '#lib/food/client.ts';
	import FigureFields from '#lib/food/ui/FigureFields.svelte';
	import { newId } from '#lib/logger/store.svelte.ts';
	import Icon from '#lib/ui/Icon.svelte';

	// With no day in the address the server is asked which day today is when the meal is sent.
	const asked = $derived(page.url.searchParams.get('day'));
	const mealId = newId();

	let name = $state('');
	let figures = $state(noNutrients());
	let nameProblem = $state(false);
	let problem = $state<string | null>(null);
	let busy = $state(false);

	async function logIt() {
		const clean = name.trim().replace(/\s+/g, ' ');
		if (clean === '') {
			nameProblem = true;
			return;
		}
		if (busy) return;
		busy = true;
		problem = null;
		let day = asked;
		if (!isIsoDay(day)) {
			try {
				const answer = (await (await fetch('/api/food/day', { signal: AbortSignal.timeout(8000) })).json()) as { today?: string };
				day = answer.today ?? null;
			} catch {
				day = null;
			}
		}
		if (!isIsoDay(day)) {
			busy = false;
			problem = "Can't reach the server, so that was not saved.";
			return;
		}
		const sent = await send('POST', '/api/food/meals', {
			id: mealId,
			day,
			loggedAtMs: Date.now(),
			name: clean,
			...figures,
			ingredients: [],
			imageUrl: null,
			origin: 'typed'
		});
		busy = false;
		if (!sent.ok) {
			problem = sent.message;
			return;
		}
		void goto(asked && isIsoDay(asked) ? `/food?day=${asked}` : '/food');
	}
</script>

<svelte:head><title>Type in a food · Trimodal</title></svelte:head>

<main class="page custom">
	<div class="appbar">
		<button class="icon-btn" type="button" aria-label="Back" onclick={() => history.back()}><Icon name="chevron-left" /></button>
		<h1 class="title-medium">Type in a food</h1>
		<span class="icon-btn"></span>
	</div>

	<form
		class="form"
		onsubmit={(e) => {
			e.preventDefault();
			void logIt();
		}}
	>
		<label class="section-label" for="food-name">Food name</label>
		<!-- svelte-ignore a11y_autofocus -->
		<input
			id="food-name"
			class="field"
			class:bad={nameProblem}
			maxlength={MAX_NAME_LENGTH}
			autocapitalize="sentences"
			autocomplete="off"
			autofocus
			placeholder="e.g. Grandma’s lasagna"
			bind:value={name}
			oninput={() => (nameProblem = false)}
		/>
		{#if nameProblem}<p class="body-small error-text" role="alert">Give this food a name to save it.</p>{/if}

		<h2 class="section-label gap">Nutrition</h2>
		<p class="body-small muted">Enter the totals for this entry. Anything left blank counts as zero.</p>
		<FigureFields bind:figures prefix="custom" />

		{#if problem}<p class="body-small error-text" role="alert">{problem}</p>{/if}
		<div class="buttons">
			<button class="btn outlined" type="button" disabled={busy} onclick={() => history.back()}>Cancel</button>
			<button class="btn filled grow" type="submit" disabled={busy}>Log it</button>
		</div>
	</form>
</main>

<style>
	.custom {
		padding: var(--safe-top) 16px 32px;
	}
	.appbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		height: 56px;
		margin: 0 -8px;
	}
	.form {
		display: grid;
		gap: 8px;
	}
	.gap {
		margin-top: 12px;
	}
	.field.bad {
		border-color: var(--error);
	}
	.buttons {
		display: flex;
		gap: 12px;
		margin-top: 12px;
	}
	.grow {
		flex: 1;
	}
</style>
