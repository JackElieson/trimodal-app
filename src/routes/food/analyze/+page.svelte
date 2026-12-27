<!--
	A meal being read from a photo or a description. The model can take a minute
	on home hardware, so the page says what it is doing as it does it: thinking,
	then writing, then as much of the answer as can be read yet.

	Nothing here is the meal. When the reading ends well the meal opens on the
	review page, where it can be corrected before anything is stored.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import type { PartialFood } from '#lib/core/food/analysis.ts';
	import { pendingAnalysis, readingStatus, runAnalysis, setPendingAnalysis, type Progress } from '#lib/food/analysis.ts';
	import { setPendingMeal, setPendingPhoto } from '#lib/food/client.ts';
	import { newId } from '#lib/logger/store.svelte.ts';
	import Icon from '#lib/ui/Icon.svelte';

	const asked = pendingAnalysis();
	const photo = asked && 'photo' in asked ? asked.photo : null;
	const picture = photo ? URL.createObjectURL(photo) : null;

	let phase = $state<'sending' | 'thinking' | 'writing' | 'failed'>('sending');
	let reasoning = $state(0);
	let draft = $state<PartialFood | null>(null);
	let problem = $state<string | null>(null);
	let seconds = $state(0);
	let stopper: AbortController | null = null;

	function heard(progress: Progress) {
		if (progress.type === 'thinking') {
			phase = 'thinking';
			reasoning = progress.characters;
		} else if (progress.type === 'writing') {
			phase = 'writing';
		} else {
			phase = 'writing';
			draft = progress.food;
		}
	}

	async function read() {
		if (!asked) return;
		stopper?.abort();
		const mine = new AbortController();
		stopper = mine;
		phase = 'sending';
		reasoning = 0;
		draft = null;
		problem = null;
		seconds = 0;
		const result = await runAnalysis('photo' in asked ? { photo: asked.photo } : { description: asked.description }, heard, mine.signal);
		if (mine.signal.aborted) return;
		if (!result.ok) {
			phase = 'failed';
			problem = result.message;
			return;
		}
		// The photo goes on to the review page in memory, to be kept with the meal once it is logged.
		const photoToken = photo ? newId() : null;
		setPendingPhoto(photo && photoToken ? { token: photoToken, photo } : null);
		setPendingMeal({
			day: asked.day,
			draft: {
				name: result.meal.name,
				figures: result.meal.figures,
				ingredients: result.meal.ingredients,
				imageUrl: null,
				origin: photo ? 'photo' : 'described'
			},
			note: result.note,
			photoToken
		});
		setPendingAnalysis(null);
		// The review page takes this one's place: Back from there is the Add food page.
		void goto('/food/review', { replace: true });
	}

	function leave() {
		stopper?.abort();
		history.back();
	}

	const status = $derived(phase === 'failed' ? '' : readingStatus(phase, seconds, photo !== null, reasoning));

	onMount(() => {
		void read();
		const tick = setInterval(() => {
			if (phase !== 'failed') seconds++;
		}, 1000);
		return () => {
			clearInterval(tick);
			stopper?.abort();
			if (picture) URL.revokeObjectURL(picture);
		};
	});
</script>

<svelte:head><title>Reading a meal · Trimodal</title></svelte:head>

<main class="page reading">
	<div class="appbar">
		<button class="icon-btn" type="button" aria-label="Back" onclick={leave}><Icon name="chevron-left" /></button>
		<h1 class="title-medium">{photo ? 'Reading the photo' : 'Reading the description'}</h1>
		<span class="icon-btn"></span>
	</div>

	{#if !asked}
		<p class="body-medium muted">There is no photo or description waiting to be read.</p>
		<a class="btn tonal" href="/food/add">Back to Add food</a>
	{:else}
		{#if picture}
			<img class="picture" src={picture} alt="The meal as photographed" />
		{:else if 'description' in asked}
			<p class="card said body-medium">“{asked.description}”</p>
		{/if}

		{#if phase === 'failed'}
			<p class="card problem body-medium" role="alert">{problem}</p>
			<div class="actions">
				<button class="btn filled" type="button" onclick={() => void read()}>Try again</button>
				<a class="btn outlined" href="/food/custom?day={asked.day}">Type it in instead</a>
			</div>
		{:else}
			<div class="card status" role="status">
				<p class="body-medium">{status}</p>
				<p class="body-small muted numeric">{seconds} s</p>
			</div>
			{#if draft}
				<div class="card draft" aria-label="The answer so far">
					<p class="section-label">The answer so far</p>
					{#if draft.name}<p class="title-medium">{draft.name}</p>{/if}
					{#if draft.kcal !== null}
						<p class="body-medium numeric">
							{draft.kcal} kcal{draft.protein !== null ? ` · ${draft.protein} g protein` : ''}
						</p>
					{/if}
					{#if draft.ingredientNames.length > 0}
						<p class="body-small muted">{draft.ingredientNames.join(' · ')}</p>
					{/if}
					<p class="body-small muted">Still being written; any of it can change.</p>
				</div>
			{/if}
			<button class="btn text stop" type="button" onclick={leave}>Cancel</button>
		{/if}
	{/if}
</main>

<style>
	.reading {
		display: grid;
		align-content: start;
		gap: 12px;
		padding: var(--safe-top) 16px 32px;
	}
	.appbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		height: 56px;
		margin: 0 -8px;
	}
	.picture {
		width: 100%;
		max-height: 42dvh;
		object-fit: cover;
		border-radius: var(--radius);
	}
	.card {
		padding: 14px 16px;
	}
	.card p {
		margin: 0;
	}
	.said {
		margin: 0;
	}
	.status {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
		background: var(--secondary-container);
		color: var(--on-secondary-container);
	}
	.status .muted {
		color: inherit;
		opacity: 0.75;
		flex: none;
	}
	.draft {
		display: grid;
		gap: 4px;
	}
	.problem {
		margin: 0;
		background: var(--error-container);
		color: var(--on-error-container);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
	}
	.stop {
		justify-self: start;
	}
</style>
