<!-- Bringing a Vitto backup in: choose the file, see what it added. -->
<script lang="ts">
	import { send } from '#lib/food/client.ts';
	import { plural } from '#lib/food/format.ts';
	import type { ImportReport } from '#lib/server/food.ts';
	import Icon from '#lib/ui/Icon.svelte';

	// A few years of meals is a megabyte or two. Past this it is not a backup.
	const MAX_BYTES = 30 * 1024 * 1024;

	let busy = $state(false);
	let problem = $state<string | null>(null);
	let report = $state<ImportReport | null>(null);
	let fileName = $state('');

	async function chosen(input: HTMLInputElement) {
		const file = input.files?.[0];
		input.value = '';
		if (!file || busy) return;
		problem = null;
		report = null;
		fileName = file.name;
		if (file.size > MAX_BYTES) {
			problem = 'That file is too large to be a Vitto backup.';
			return;
		}
		busy = true;
		const sent = await send<{ report: ImportReport }>('POST', '/api/food/import', await file.text());
		busy = false;
		if (sent.ok) report = sent.report;
		else problem = sent.tooLarge ? `${sent.message} Its size limit (BODY_SIZE_LIMIT) is lower than this file.` : sent.message;
	}

	const added = $derived(
		report
			? [
					report.mealsAdded > 0 ? plural(report.mealsAdded, 'meal', 'meals') : null,
					report.favoritesAdded > 0 ? plural(report.favoritesAdded, 'favourite', 'favourites') : null,
					report.weightsAdded > 0 ? plural(report.weightsAdded, 'weigh-in', 'weigh-ins') : null,
					report.drinksAdded > 0 ? plural(report.drinksAdded, 'drink', 'drinks') : null
				].filter((part): part is string => part !== null)
			: []
	);
	const alreadyHere = $derived(
		report ? report.mealsAlreadyHere + report.favoritesAlreadyHere + report.weightsAlreadyHere + report.drinksAlreadyHere : 0
	);
</script>

<svelte:head><title>Bring in from Vitto · Trimodal</title></svelte:head>

<main class="page vitto">
	<div class="appbar">
		<button class="icon-btn" type="button" aria-label="Back" onclick={() => history.back()}><Icon name="chevron-left" /></button>
		<h1 class="title-large name">Bring in from Vitto</h1>
	</div>

	<div class="card block body-medium">
		<p>In Vitto on the phone, open Settings › Backup &amp; Restore and export. Get that file onto this device, then choose it here.</p>
		<p class="muted">
			Importing only adds. Nothing already here is changed or removed, so the same file can be brought in twice, and a newer
			export on top of an older one adds only what is new. Photos are not in a Vitto backup.
		</p>
		<label class="btn filled wide" class:waiting={busy}>
			{busy ? 'Importing…' : 'Choose a backup file'}
			<input class="visually-hidden" type="file" accept=".json,application/json" disabled={busy} onchange={(e) => void chosen(e.currentTarget)} />
		</label>
	</div>

	{#if problem}
		<p class="card block body-medium" role="alert"><span class="error-text">{problem}</span></p>
	{/if}

	{#if report}
		<div class="card block body-medium" role="status">
			<h2 class="title-medium">{fileName}</h2>
			<p>{added.length > 0 ? `Added ${added.join(', ')}.` : 'Nothing new was added.'}</p>
			{#if alreadyHere > 0}<p class="muted">{plural(alreadyHere, 'entry was', 'entries were')} already here and left as they are.</p>{/if}
			<p class="muted">
				{report.planRestored
					? 'The daily targets were taken from the backup.'
					: 'The daily targets were left as they are here.'}
			</p>
			{#if report.unreadable > 0}
				<p class="muted">{plural(report.unreadable, 'entry', 'entries')} could not be read and {report.unreadable === 1 ? 'was' : 'were'} left out.</p>
			{/if}
			<a class="btn tonal" href="/food">Open Food</a>
		</div>
	{/if}
</main>

<style>
	.vitto {
		padding: var(--safe-top) 16px 32px;
	}
	.appbar {
		display: flex;
		align-items: center;
		gap: 4px;
		height: 56px;
		margin: 0 -12px 4px;
	}
	.block {
		display: grid;
		gap: 12px;
		margin-top: 12px;
		padding: 16px;
	}
	.waiting {
		opacity: 0.6;
	}
	.block .btn.tonal {
		justify-self: start;
	}
</style>
