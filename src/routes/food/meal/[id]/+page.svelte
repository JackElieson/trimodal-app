<!-- A meal in the log: what it was, open for correcting, or for deleting. -->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import type { Meal } from '#lib/core/food/meal.ts';
	import { draftOf, type MealDraft } from '#lib/core/food/meal-edit.ts';
	import { photoUrl } from '#lib/core/food/photo.ts';
	import { foodNameKey } from '#lib/core/food/names.ts';
	import { send } from '#lib/food/client.ts';
	import { clockText, dayHeading, dayPhrase } from '#lib/food/format.ts';
	import MealEditor from '#lib/food/ui/MealEditor.svelte';
	import MealPage from '#lib/food/ui/MealPage.svelte';
	import { newId } from '#lib/logger/store.svelte.ts';
	import Dialog from '#lib/ui/Dialog.svelte';
	import ServerNotice from '#lib/ui/ServerNotice.svelte';
	import { serverData } from '#lib/ui/server-data.svelte.ts';

	interface Answer {
		meal: Meal;
		/** The file name of the athlete's photo of it, when one is kept. */
		photo: string | null;
		today: string;
		dayProtein: number;
		proteinTarget: number;
		favorites: { id: string; name: string }[];
		lookup: boolean;
		ai: boolean;
	}

	const id = $derived(page.params.id);
	const source = serverData<Answer>(
		() => `/api/food/meals/${id}`,
		(answer) => answer
	);
	const meal = $derived(source.data?.meal ?? null);

	let draft = $state<MealDraft | null>(null);
	let favorites = $state<{ id: string; name: string }[]>([]);
	$effect(() => {
		void id;
		draft = null;
		void source.load();
	});
	$effect(() => {
		// The server's meal is the starting point, once; after that the page owns the edit.
		if (source.data && source.data.meal.id === id && draft === null) {
			draft = draftOf(source.data.meal);
			favorites = source.data.favorites;
		}
	});
	const starredAs = $derived(draft ? (favorites.find((f) => foodNameKey(f.name) === foodNameKey(draft!.name)) ?? null) : null);

	let busy = $state(false);
	let problem = $state<string | null>(null);
	let confirming = $state(false);
	let confirmingPhoto = $state(false);

	const leave = () => {
		const data = source.data;
		void goto(data && data.meal.day !== data.today ? `/food?day=${data.meal.day}` : '/food');
	};

	async function save() {
		if (!draft || !meal || busy) return;
		busy = true;
		problem = null;
		const sent = await send('PUT', `/api/food/meals/${meal.id}`, {
			day: meal.day,
			loggedAtMs: meal.loggedAtMs,
			name: draft.name,
			...draft.figures,
			ingredients: draft.ingredients,
			imageUrl: draft.imageUrl,
			origin: meal.origin
		});
		busy = false;
		if (sent.ok) leave();
		else problem = sent.message;
	}

	async function remove() {
		if (!meal || busy) return;
		confirming = false;
		busy = true;
		problem = null;
		const sent = await send('DELETE', `/api/food/meals/${meal.id}`);
		busy = false;
		if (sent.ok) leave();
		else problem = sent.message;
	}

	/** Takes the photo away and keeps the meal, with whatever is being corrected on it left as it is. */
	async function removePhoto() {
		if (!meal || busy) return;
		confirmingPhoto = false;
		busy = true;
		problem = null;
		const sent = await send('DELETE', `/api/food/meals/${meal.id}/photo`);
		busy = false;
		if (sent.ok) await source.load();
		else problem = sent.message;
	}

	async function star() {
		if (!draft || busy) return;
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
</script>

<svelte:head><title>Meal · Trimodal</title></svelte:head>

{#if draft && meal && source.data}
	<MealPage
		title="Meal"
		back={() => history.back()}
		starred={starredAs !== null}
		onstar={() => void star()}
		secondary={{ label: 'Delete', danger: true, run: () => (confirming = true) }}
		primary={{ label: 'Save', run: () => void save() }}
		{busy}
		{problem}
	>
		<p class="body-small muted when">{dayHeading(meal.day, source.data.today)} · {clockText(meal.loggedAtMs)}</p>
		{#if source.data.photo}
			<figure class="photo">
				<img src={photoUrl(source.data.photo)} alt="The meal as photographed" />
				<button class="btn text remove-photo" type="button" disabled={busy} onclick={() => (confirmingPhoto = true)}>Remove photo</button>
			</figure>
		{/if}
		<MealEditor
			{draft}
			dayProteinBefore={Math.max(0, source.data.dayProtein - meal.protein)}
			proteinTarget={source.data.proteinTarget}
			lookup={source.data.lookup}
			ai={source.data.ai}
			onchange={(next) => (draft = next)}
		/>
	</MealPage>

	<Dialog bind:open={confirmingPhoto} title="Remove this photo?">
		<p class="body-medium">The photo is deleted from the server. The meal and its figures stay.</p>
		{#snippet actions()}
			<button class="btn text" type="button" onclick={() => (confirmingPhoto = false)}>Cancel</button>
			<button class="btn text danger" type="button" onclick={() => void removePhoto()}>Remove</button>
		{/snippet}
	</Dialog>

	<Dialog bind:open={confirming} title="Delete this meal?">
		<p class="body-medium">It comes off the totals for {dayPhrase(meal.day, source.data.today)}.</p>
		{#snippet actions()}
			<button class="btn text" type="button" onclick={() => (confirming = false)}>Cancel</button>
			<button class="btn text danger" type="button" onclick={() => void remove()}>Delete</button>
		{/snippet}
	</Dialog>
{:else}
	<main class="page waiting">
		<ServerNotice {source} />
		<a class="btn tonal" href="/food">Back to Food</a>
	</main>
{/if}

<style>
	.when {
		margin-bottom: -8px;
	}
	.photo {
		display: grid;
		justify-items: end;
		margin: 0;
	}
	.photo img {
		width: 100%;
		max-height: 38dvh;
		object-fit: cover;
		border-radius: var(--radius);
	}
	.waiting {
		display: grid;
		align-content: start;
		justify-items: start;
		gap: 16px;
		padding: calc(32px + var(--safe-top)) 16px;
	}
</style>
