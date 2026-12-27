<!-- Settings: for now, the devices the app reads from, and what it owes to others' work. -->
<script lang="ts">
	import { onMount } from 'svelte';
	import { sizeText } from '#lib/core/food/photo.ts';
	import Icon from '#lib/ui/Icon.svelte';

	// How many meal photos the server keeps and what they weigh. Not shown until it is known.
	let photos = $state<{ count: number; bytes: number } | null>(null);
	onMount(async () => {
		try {
			const answer = (await (await fetch('/api/food/photos', { signal: AbortSignal.timeout(8000) })).json()) as {
				ok?: boolean;
				photos?: { count: number; bytes: number };
			};
			if (answer.ok === true && answer.photos) photos = answer.photos;
		} catch {
			// The row is a readout; without the server there is nothing to read out.
		}
	});
</script>

<svelte:head><title>Settings · Trimodal</title></svelte:head>

<main class="page settings">
	<div class="appbar">
		<a class="icon-btn" href="/" aria-label="Back"><Icon name="chevron-left" /></a>
		<h1 class="title-large name">Settings</h1>
	</div>

	<h2 class="section-label heading">Devices</h2>
	<div class="card list">
		<a class="row-btn item" href="/settings/garmin">
			<span class="grow">
				<span class="title-small">Garmin</span>
				<span class="body-small muted">Activities, sleep, HRV, resting heart rate, VO2 max</span>
			</span>
			<span class="muted"><Icon name="chevron-right" size={20} /></span>
		</a>
	</div>

	<h2 class="section-label heading">Food</h2>
	<div class="card list">
		<a class="row-btn item" href="/settings/nutrition">
			<span class="grow">
				<span class="title-small">Nutrition plan</span>
				<span class="body-small muted">Daily targets for calories, protein, carbs, fat and water</span>
			</span>
			<span class="muted"><Icon name="chevron-right" size={20} /></span>
		</a>
		<a class="row-btn item" href="/settings/lookup">
			<span class="grow">
				<span class="title-small">Food lookup</span>
				<span class="body-small muted">The server that food searches and barcodes are asked of</span>
			</span>
			<span class="muted"><Icon name="chevron-right" size={20} /></span>
		</a>
		<a class="row-btn item" href="/settings/ai">
			<span class="grow">
				<span class="title-small">AI model</span>
				<span class="body-small muted">The model that reads a meal from a photo or a description</span>
			</span>
			<span class="muted"><Icon name="chevron-right" size={20} /></span>
		</a>
		<a class="row-btn item" href="/settings/vitto">
			<span class="grow">
				<span class="title-small">Bring in from Vitto</span>
				<span class="body-small muted">Meals, favourites, weights and water from a Vitto backup</span>
			</span>
			<span class="muted"><Icon name="chevron-right" size={20} /></span>
		</a>
		{#if photos}
			<div class="item readout">
				<span class="grow">
					<span class="title-small">Meal photos</span>
					<span class="body-small muted">
						{#if photos.count === 0}
							None kept yet. A photo a meal is read from is kept with it, at a reduced size.
						{:else}
							{photos.count} kept on the server, {sizeText(photos.bytes)} in all. One is removed from its meal's page.
						{/if}
					</span>
				</span>
			</div>
		{/if}
	</div>

	<h2 class="section-label heading">Acknowledgements</h2>
	<div class="card block body-medium">
		<p>
			The body map is drawn from an anatomical muscle atlas by Ryan Graves, used under the
			<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">Creative Commons Attribution 4.0</a>
			licence. The muscles were regrouped and coloured for this app, and the lower back was added.
			<a href="https://www.figma.com/community/file/1320468164820924031" target="_blank" rel="noreferrer">Original artwork</a>.
		</p>
	</div>
</main>

<style>
	.settings {
		padding: var(--safe-top) 16px 32px;
	}
	.appbar {
		display: flex;
		align-items: center;
		gap: 4px;
		height: 56px;
		margin: 0 -12px 4px;
	}
	.name {
		flex: 1;
	}
	.heading {
		margin: 24px 4px 8px;
	}
	.list {
		overflow: hidden;
	}
	.item {
		min-height: 64px;
	}
	.item + .item {
		border-top: 1px solid var(--outline-variant);
	}
	/* A row that only tells: laid out as the links above it, and not something to press. */
	.readout {
		display: flex;
		align-items: center;
		padding: 10px 16px;
	}
	.grow {
		flex: 1;
		min-width: 0;
		display: grid;
	}
	.block {
		padding: 16px;
	}
	.block p {
		margin: 0;
	}
	a {
		color: var(--primary);
	}
	.item {
		color: inherit;
	}
</style>
