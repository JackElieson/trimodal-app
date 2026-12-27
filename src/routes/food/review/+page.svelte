<!--
	A meal about to be logged: one picked from the favourites or the recents, a
	food a search or a barcode found, or what a model made of a photo or a
	description. It can be corrected first; nothing is stored until "Log it".
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import type { Favorite } from '#lib/core/food/meal.ts';
	import type { MealDraft } from '#lib/core/food/meal-edit.ts';
	import { foodNameKey } from '#lib/core/food/names.ts';
	import { base64Of, shrinkForKeeping } from '#lib/food/analysis.ts';
	import { pendingMeal, pendingPhoto, send, setPendingMeal, setPendingPhoto } from '#lib/food/client.ts';
	import MealEditor from '#lib/food/ui/MealEditor.svelte';
	import MealPage from '#lib/food/ui/MealPage.svelte';
	import { newId } from '#lib/logger/store.svelte.ts';
	import type { FoodDay } from '#lib/server/food.ts';
	import Dialog from '#lib/ui/Dialog.svelte';
	import ServerNotice from '#lib/ui/ServerNotice.svelte';
	import { serverData } from '#lib/ui/server-data.svelte.ts';

	const pending = pendingMeal();
	let draft = $state<MealDraft | null>(pending?.draft ?? null);
	const day = pending?.day ?? '';
	// Minted once, so "Log it" pressed twice, or sent twice, is one meal.
	const mealId = newId();
	// The photo this meal was read from, if it was read from one. A reload loses it; the meal can still be logged.
	const photo = pendingPhoto(pending?.photoToken);
	const picture = photo ? URL.createObjectURL(photo) : null;
	let photoProblem = $state<string | null>(null);
	let photoNotKept = $state(false);

	const source = serverData<{ today: string; day: FoodDay; favorites: Favorite[]; lookup: boolean; ai: boolean }>(
		() => `/api/food/day?day=${day}`,
		(answer) => answer
	);
	let favorites = $state<{ id: string; name: string }[] | null>(null);
	$effect(() => {
		if (source.data && favorites === null) favorites = source.data.favorites.map(({ id, name }) => ({ id, name }));
	});
	const starredAs = $derived(
		draft && favorites ? (favorites.find((f) => foodNameKey(f.name) === foodNameKey(draft!.name)) ?? null) : null
	);

	let busy = $state(false);
	let problem = $state<string | null>(null);

	function change(next: MealDraft) {
		draft = next;
		setPendingMeal({ day, draft: next, caption: pending?.caption, note: pending?.note, photoToken: pending?.photoToken });
	}

	const leave = () => void goto(source.data && day !== source.data.today ? `/food?day=${day}` : '/food');

	async function logIt() {
		if (!draft || busy) return;
		busy = true;
		problem = null;
		const sent = await send('POST', '/api/food/meals', {
			id: mealId,
			day,
			loggedAtMs: Date.now(),
			name: draft.name,
			...draft.figures,
			ingredients: draft.ingredients,
			imageUrl: draft.imageUrl,
			origin: draft.origin
		});
		if (!sent.ok) {
			busy = false;
			problem = sent.message;
			return;
		}
		// The meal is in the log from here on, whatever becomes of its photo.
		setPendingMeal(null);
		const kept = photo ? await keepPhoto(photo) : null;
		setPendingPhoto(null);
		busy = false;
		if (kept !== null && !kept.ok) {
			photoProblem = kept.message;
			photoNotKept = true;
			return;
		}
		leave();
	}

	/** A smaller copy of the photo, kept with the meal just logged. */
	async function keepPhoto(taken: Blob) {
		try {
			const small = await shrinkForKeeping(taken);
			return await send('PUT', `/api/food/meals/${mealId}/photo`, { image: await base64Of(small) });
		} catch {
			return { ok: false as const, message: 'The photo could not be made ready to keep.' };
		}
	}

	async function star() {
		if (!draft || !favorites || busy) return;
		busy = true;
		problem = null;
		if (starredAs) {
			const sent = await send('DELETE', `/api/food/favorites/${starredAs.id}`);
			if (sent.ok) favorites = favorites.filter((f) => f.id !== starredAs.id);
			else problem = sent.message;
		} else {
			const sent = await send<{ favorite: { id: string; name: string } }>('POST', '/api/food/favorites', {
				id: newId(),
				name: draft.name,
				...draft.figures,
				ingredients: draft.ingredients,
				imageUrl: draft.imageUrl
			});
			if (sent.ok) favorites = [...favorites, { id: sent.favorite.id, name: sent.favorite.name }];
			else problem = sent.message;
		}
		busy = false;
	}

	onMount(() => {
		if (draft) void source.load();
		return () => {
			if (picture) URL.revokeObjectURL(picture);
		};
	});
</script>

<svelte:head><title>Add food · Trimodal</title></svelte:head>

{#if draft}
	<MealPage
		title="Add food"
		back={() => history.back()}
		starred={favorites ? starredAs !== null : null}
		onstar={() => void star()}
		secondary={{ label: 'Cancel', run: () => history.back() }}
		primary={{ label: 'Log it', run: () => void logIt() }}
		{busy}
		{problem}
	>
		<ServerNotice {source} />
		{#if picture}
			<figure class="photo">
				<img src={picture} alt="The meal as photographed" />
				<figcaption class="body-small muted">A smaller copy of this photo is kept with the meal.</figcaption>
			</figure>
		{/if}
		<MealEditor
			{draft}
			dayProteinBefore={source.data?.day.totals.protein ?? 0}
			proteinTarget={source.data?.day.plan.targets.protein ?? 0}
			lookup={source.data?.lookup ?? false}
			ai={source.data?.ai ?? false}
			caption={pending?.caption ?? null}
			note={pending?.note ?? null}
			onchange={change}
		/>
	</MealPage>

	<!-- However it is closed, the meal is logged and there is nothing left to do here. -->
	<Dialog bind:open={photoNotKept} title="The meal is logged" onclose={leave}>
		<p class="body-medium">Its photo was not kept. {photoProblem}</p>
		{#snippet actions()}
			<button class="btn text" type="button" onclick={() => (photoNotKept = false)}>OK</button>
		{/snippet}
	</Dialog>
{:else}
	<main class="page nothing">
		<p class="body-medium muted">There is no meal waiting to be logged.</p>
		<a class="btn tonal" href="/food">Back to Food</a>
	</main>
{/if}

<style>
	.photo {
		display: grid;
		gap: 6px;
		margin: 0;
	}
	.photo img {
		width: 100%;
		max-height: 34dvh;
		object-fit: cover;
		border-radius: var(--radius);
	}
	.nothing {
		display: grid;
		align-content: start;
		justify-items: start;
		gap: 16px;
		padding: calc(32px + var(--safe-top)) 16px;
	}
</style>
