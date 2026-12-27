<!--
	Garmin: save the Personal API key, start a sync, and see what the sync kept.
	The key is typed here by the athlete and goes straight to the server; it is
	never shown again and never stored on the phone.
-->
<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { formatWhen } from '#lib/logger/model.ts';
	import { logger } from '#lib/logger/store.svelte.ts';
	import type { GarminStatus } from '#lib/server/garmin/status.ts';
	import Dialog from '#lib/ui/Dialog.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	const KEY_PAGE = 'https://connect.garmin.com/app/settings/personalApiToken';
	const DEPTHS = [
		{ value: '90', label: 'Last 90 days' },
		{ value: '365', label: 'Last year' },
		{ value: 'all', label: 'Everything Garmin has' }
	] as const;

	let status = $state<GarminStatus | null>(null);
	let unreachable = $state(false);
	let key = $state('');
	let depth = $state<(typeof DEPTHS)[number]['value']>('365');
	let busy = $state(false);
	let message = $state<string | null>(null);
	let confirmRemove = $state(false);
	let wasRunning = false;
	let timer: ReturnType<typeof setInterval> | undefined;

	const nowMs = $derived(status ? Date.now() : 0);
	const outcome = $derived(status?.lastOutcome ?? null);
	const firstTime = $derived(status !== null && status.backfillFrom === null);
	const unknown = $derived(Object.entries(status?.counts.unknownTypes ?? {}));
	const kept = $derived(status?.counts.by ?? {});

	async function call(url: string, method = 'GET', body?: unknown): Promise<boolean> {
		try {
			const response = await fetch(url, {
				method,
				headers: body === undefined ? undefined : { 'content-type': 'application/json' },
				body: body === undefined ? undefined : JSON.stringify(body),
				signal: AbortSignal.timeout(40_000)
			});
			const answer = (await response.json()) as {
				ok?: boolean;
				message?: string;
				checked?: boolean;
				garmin?: GarminStatus;
			};
			unreachable = false;
			if (answer.garmin) status = answer.garmin;
			if (!answer.ok) {
				message = answer.message ?? 'The server refused that.';
				return false;
			}
			if (answer.checked === false) {
				message = 'Saved. Garmin could not be reached to check it, so the first sync will be the test.';
			}
			return true;
		} catch {
			unreachable = true;
			return false;
		}
	}

	async function refresh() {
		await call('/api/garmin');
		const running = status?.running ?? false;
		// New sessions change "last time" and the recent list.
		if (wasRunning && !running) void logger.sync();
		wasRunning = running;
	}

	async function saveKey() {
		busy = true;
		message = null;
		if (await call('/api/garmin/key', 'PUT', { key })) key = '';
		busy = false;
	}

	async function removeKey() {
		confirmRemove = false;
		busy = true;
		message = null;
		await call('/api/garmin/key', 'DELETE');
		busy = false;
	}

	async function sync(withDepth: boolean) {
		busy = true;
		message = null;
		if (await call('/api/garmin/sync', 'POST', withDepth ? { depth } : {})) wasRunning = true;
		busy = false;
	}

	const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

	onMount(() => {
		void refresh();
		timer = setInterval(() => {
			if (status?.running) void refresh();
		}, 2000);
	});
	onDestroy(() => clearInterval(timer));
</script>

<svelte:head><title>Garmin · Trimodal</title></svelte:head>

<main class="page garmin">
	<div class="appbar">
		<a class="icon-btn" href="/" aria-label="Back"><Icon name="chevron-left" /></a>
		<h1 class="title-large name">Garmin</h1>
	</div>

	{#if unreachable}
		<p class="notice body-medium" role="status">
			<Icon name="warning" size={20} /><span class="grow">Can't reach the server.</span>
			<button class="btn text" type="button" onclick={() => void refresh()}>Retry</button>
		</p>
	{/if}
	{#if message}<p class="notice body-medium" role="status"><span class="grow">{message}</span></p>{/if}

	{#if status === null}
		{#if !unreachable}<p class="body-medium muted">Loading…</p>{/if}
	{:else if !status.connected}
		<section class="card block">
			<h2 class="title-medium">Connect your Garmin account</h2>
			<p class="body-medium muted">
				Trimodal reads your own Garmin data with a Personal API key: activities, sleep, HRV, resting
				heart rate and VO2 max. It can only read. The key stays on your server.
			</p>
			<ol class="body-medium steps">
				<li>
					Open <a href={KEY_PAGE} target="_blank" rel="noreferrer">Garmin Connect, Personal API key</a> and
					create a key. Garmin shows it once.
				</li>
				<li>Paste it here.</li>
			</ol>
			<label class="label-large" for="garmin-key">Personal API key</label>
			<input
				id="garmin-key"
				class="field"
				type="password"
				autocomplete="off"
				autocapitalize="off"
				spellcheck="false"
				bind:value={key}
			/>
			<button class="btn filled wide" type="button" disabled={busy || key.trim() === ''} onclick={saveKey}>
				{busy ? 'Checking with Garmin…' : 'Save key'}
			</button>
		</section>
	{:else}
		<section class="card block">
			<h2 class="title-medium">
				{#if status.running}Syncing…{:else if status.lastSuccessMs !== null}Synced {formatWhen(status.lastSuccessMs, nowMs).replace(/^[TY]/, (c) => c.toLowerCase())}{:else}Connected, not synced yet{/if}
			</h2>
			{#if status.lastError && !status.running}
				<p class="notice error body-medium" role="alert">
					<Icon name="warning" size={20} />
					<span class="grow">The last sync did not finish. {status.lastError}</span>
				</p>
			{/if}

			{#if firstTime}
				<p class="body-medium muted">How far back should the first sync go?</p>
				<div class="choices" role="radiogroup" aria-label="History to sync">
					{#each DEPTHS as option (option.value)}
						<label class="choice body-large">
							<input type="radio" name="depth" value={option.value} bind:group={depth} />
							{option.label}
						</label>
					{/each}
				</div>
				<p class="body-small muted">
					Sleep, HRV and resting heart rate go back one year at most. Activities you already have
					from Apple Health are matched by time, not added again.
				</p>
				<button class="btn filled wide" type="button" disabled={busy || status.running} onclick={() => sync(true)}>
					Start first sync
				</button>
			{:else}
				<button class="btn filled wide" type="button" disabled={busy || status.running} onclick={() => sync(false)}>
					<Icon name="sync" size={20} /> Sync now
				</button>
				<p class="body-small muted">
					The server also syncs every hour and when you open the app. Syncing from {status.backfillFrom}.
				</p>
			{/if}
		</section>

		{#if outcome && !status.running}
			<h2 class="section-label heading">Last sync</h2>
			<section class="card block">
				<ul class="facts body-medium">
					<li>{count(outcome.activitiesSeen, 'activity', 'activities')} read from {outcome.fromDay}</li>
					<li>{count(outcome.imported, 'session', 'sessions')} added</li>
					{#if outcome.linked > 0}<li>{outcome.linked} already in your log, not added again</li>{/if}
					{#if outcome.reestimated > 0}<li>{count(outcome.reestimated, 'effort', 'efforts')} re-estimated from the watch's heart rate</li>{/if}
					{#if (outcome.ratedOnWatch ?? 0) > 0}<li>{count(outcome.ratedOnWatch, 'effort', 'efforts')} taken from your rating on the watch</li>{/if}
					{#if outcome.lengthsChanged > 0}<li>{count(outcome.lengthsChanged, 'lifting session', 'lifting sessions')} changed length</li>{/if}
					<li>{count(outcome.daysRead, 'day', 'days')} of readings, {count(outcome.weighIns, 'new weigh-in', 'new weigh-ins')}</li>
					<li class="muted">{count(outcome.requests, 'request', 'requests')} to Garmin</li>
				</ul>
				{#each outcome.warnings as warning (warning)}
					<p class="body-small muted">Not read: {warning}</p>
				{/each}
			</section>
		{/if}

		<h2 class="section-label heading">Kept so far</h2>
		<section class="card block">
			<ul class="facts body-medium">
				<li>{count(status.counts.activities, 'watch activity', 'watch activities')}</li>
				<li>{kept.imported ?? 0} became sessions, {kept.linked ?? 0} matched sessions already logged</li>
				<li>{count(kept.paired ?? 0, 'lifting visit', 'lifting visits')} paired with logged sets, {kept.unpaired ?? 0} with no sets logged (each counted as a session of its own)</li>
				<li>
					{(kept.notTraining ?? 0) + (kept.tooShort ?? 0) + (kept.duplicate ?? 0)} left out: not training,
					under five minutes, or recorded twice
				</li>
				<li>{count(status.counts.days, 'day', 'days')} of readings</li>
			</ul>
			{#if unknown.length > 0}
				<p class="body-small muted">
					Left out because this app does not know the activity type:
					{unknown.map(([type, n]) => `${type} (${n})`).join(', ')}.
				</p>
			{/if}
		</section>

		{#if !firstTime}
			<h2 class="section-label heading">Reach further back</h2>
			<section class="card block">
				<div class="choices" role="radiogroup" aria-label="History to sync">
					{#each DEPTHS as option (option.value)}
						<label class="choice body-large">
							<input type="radio" name="more" value={option.value} bind:group={depth} />
							{option.label}
						</label>
					{/each}
				</div>
				<button class="btn tonal wide" type="button" disabled={busy || status.running} onclick={() => sync(true)}>
					Sync that range
				</button>
			</section>
		{/if}

		{#if status.keyFrom === 'file'}
			<button class="btn text remove" type="button" disabled={busy} onclick={() => (confirmRemove = true)}>
				Remove key
			</button>
		{:else}
			<p class="body-small muted remove">The key is set in the server's environment.</p>
		{/if}
	{/if}
</main>

<Dialog open={confirmRemove} title="Remove the Garmin key?" onclose={() => (confirmRemove = false)}>
	<p class="body-medium">
		Syncing stops. Everything already synced stays. To connect again you will need a key from Garmin.
	</p>
	{#snippet actions()}
		<button class="btn text" type="button" onclick={() => (confirmRemove = false)}>Cancel</button>
		<button class="btn text" type="button" onclick={removeKey}>Remove</button>
	{/snippet}
</Dialog>

<style>
	.garmin {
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
	.block {
		display: grid;
		gap: 12px;
		padding: 16px;
	}
	.heading {
		margin: 24px 4px 8px;
	}
	.steps {
		margin: 0;
		padding-left: 20px;
		display: grid;
		gap: 4px;
	}
	.field {
		width: 100%;
		min-height: 48px;
		padding: 0 12px;
		border: 1px solid var(--outline);
		border-radius: 12px;
		background: var(--surface);
		color: var(--on-surface);
		font: inherit;
	}
	.choices {
		display: grid;
	}
	.choice {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 44px;
	}
	.choice input {
		width: 20px;
		height: 20px;
		accent-color: var(--primary);
	}
	.facts {
		margin: 0;
		padding: 0;
		list-style: none;
		display: grid;
		gap: 6px;
	}
	.notice {
		display: flex;
		align-items: center;
		gap: 12px;
		margin: 0 0 12px;
		padding: 12px 16px;
		border-radius: 16px;
		background: var(--surface-container-high);
	}
	.notice.error {
		background: var(--error-container);
		color: var(--on-error-container);
	}
	.grow {
		flex: 1;
		min-width: 0;
	}
	.remove {
		margin-top: 24px;
	}
	a {
		color: var(--primary);
	}
</style>
