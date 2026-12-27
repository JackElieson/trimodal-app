<!--
	One cardio session: what was measured, how hard it is counted as, and what
	that rests on. An imported session's effort is the app's estimate until the
	athlete rates it; one rating makes it theirs for good.
-->
<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { RPE_WORDS, formatWhen } from '#lib/logger/model.ts';
	import { logger } from '#lib/logger/store.svelte.ts';
	import {
		effortSourceText,
		SOURCE_LABELS,
		SPORT_LABELS,
		distanceText,
		durationText,
		paceText
	} from '#lib/today/format.ts';
	import Dialog from '#lib/ui/Dialog.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Sheet from '#lib/ui/Sheet.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const session = $derived(data.session);
	const nowMs = Date.now();

	const pace = $derived(paceText(session.distanceMeters, session.durationMin, data.units, session.sport));
	const watch = $derived(session.watch);
	const watchFacts = $derived(
		watch
			? [
					watch.aerobicEffect !== null ? `aerobic effect ${watch.aerobicEffect.toFixed(1)}` : null,
					watch.anaerobicEffect !== null && watch.anaerobicEffect > 0
						? `anaerobic effect ${watch.anaerobicEffect.toFixed(1)}`
						: null,
					watch.trainingLoad !== null ? `load ${Math.round(watch.trainingLoad)}` : null,
					watch.maxHr !== null ? `max ${watch.maxHr} bpm` : null,
					watch.vo2max !== null ? `VO2 max ${Math.round(watch.vo2max)}` : null
				].filter((f): f is string => f !== null)
			: []
	);

	// A lifting session known from the watch alone: a length and an effort, no sets.
	const watchLift = $derived(session.sport === 'strength' && session.source === 'garmin');
	const watchRan = $derived(watchLift && watch && watch.timerMin !== session.durationMin ? watch.timerMin : null);

	let rating = $state(false);
	let deleting = $state(false);
	let busy = $state(false);
	let message = $state<string | null>(null);

	async function send(method: string, body?: unknown): Promise<string | null> {
		try {
			const response = await fetch(`/api/sessions/${session.id}`, {
				method,
				headers: body === undefined ? undefined : { 'content-type': 'application/json' },
				body: body === undefined ? undefined : JSON.stringify(body)
			});
			const answer = (await response.json()) as { ok?: boolean; message?: string };
			return response.ok && answer.ok ? null : (answer.message ?? 'The server refused that.');
		} catch {
			return "Can't reach the server. Nothing was changed.";
		}
	}

	async function rate(rpe: number) {
		rating = false;
		busy = true;
		message = await send('PUT', { rpe });
		if (message === null) {
			await invalidateAll();
			// Today's bands and week were worked out from the old number.
			void logger.sync();
		}
		busy = false;
	}

	async function setLength(minutes: number) {
		busy = true;
		message = await send('PUT', { durationMin: minutes });
		if (message === null) {
			await invalidateAll();
			void logger.sync();
		}
		busy = false;
	}

	async function remove() {
		busy = true;
		message = await send('DELETE');
		busy = false;
		deleting = false;
		if (message === null) {
			void logger.sync();
			await goto('/training', { invalidateAll: true });
		}
	}
</script>

<svelte:head><title>{SPORT_LABELS[session.sport]} · Trimodal</title></svelte:head>

<main class="page detail">
	<div class="appbar">
		<a class="icon-btn" href="/training" aria-label="Back"><Icon name="chevron-left" /></a>
		<h1 class="title-large name">{SPORT_LABELS[session.sport]}, {formatWhen(session.startMs, nowMs).replace(/^[TY]/, (c) => c.toLowerCase())}</h1>
	</div>

	<div class="card figures numeric">
		<div><span class="title-large">{durationText(session.durationMin)}</span><span class="label-small muted">time</span></div>
		{#if session.distanceMeters !== null && session.distanceMeters > 0}
			<div><span class="title-large">{distanceText(session.distanceMeters, data.units, session.sport)}</span><span class="label-small muted">distance</span></div>
		{/if}
		{#if pace}
			<div><span class="title-large">{pace}</span><span class="label-small muted">{session.sport === 'bike' ? 'speed' : 'pace'}</span></div>
		{/if}
		{#if session.avgHeartRate !== null}
			<div><span class="title-large">{session.avgHeartRate}</span><span class="label-small muted">avg bpm</span></div>
		{/if}
	</div>

	{#if message}<p class="body-medium notice" role="status">{message}</p>{/if}

	<section class="card block">
		<div class="effort">
			<div class="grow">
				<h2 class="title-medium">RPE {session.rpe} · {RPE_WORDS[session.rpe] ?? ''}</h2>
				<p class="body-small muted">{effortSourceText(session.rpeSource, session.sport)}.</p>
			</div>
			<button class="btn tonal" type="button" disabled={busy} onclick={() => (rating = true)}>
				{session.rpeEstimated ? 'Rate it' : 'Change'}
			</button>
		</div>
		<p class="body-medium">
			Load <strong class="load numeric">{session.srpe}</strong>
			<span class="muted">= {session.durationMin} min × RPE {session.rpe}</span>
		</p>
		{#if session.modality === 'walk' || session.modality === 'runWalk'}
			<p class="body-small muted">
				Charged to the muscles as {session.modality === 'walk' ? 'a walk' : 'run and walk'}, from its
				{session.avgHeartRate !== null ? 'heart rate' : 'pace'}.
			</p>
		{/if}
	</section>

	{#if watchLift}
		<section class="card block">
			<p class="body-medium">
				No sets were logged for this session, so it counts as whole-body lifting: a thin share to every muscle,
				none in particular.
			</p>
			{#if watchRan !== null}
				<p class="body-medium">
					Counted as {session.durationMin} min, your usual visit. The watch ran {watchRan} min; a session that
					long is counted this way unless you say it was real.
				</p>
			{/if}
			<div class="actions">
				<a class="btn tonal" href="/log?start={session.startMs}&minutes={session.durationMin}">
					<Icon name="dumbbell" size={20} /> Log the sets
				</a>
				{#if watchRan !== null}
					<button class="btn text" type="button" disabled={busy} onclick={() => void setLength(watchRan)}>
						It was {watchRan} min
					</button>
				{/if}
			</div>
		</section>
	{/if}

	<section class="card block">
		<p class="body-medium">{SOURCE_LABELS[session.source]}{watch?.name ? `: ${watch.name}` : ''}.</p>
		{#if watchFacts.length > 0}
			<p class="body-small muted">The watch's own figures: {watchFacts.join(', ')}. Shown for comparison; none of them feeds the load.</p>
		{/if}
		{#if session.notes}<p class="body-medium">{session.notes}</p>{/if}
	</section>

	<button class="btn text danger remove" type="button" onclick={() => (deleting = true)}>
		<Icon name="delete" size={20} /> Delete session
	</button>
</main>

<Sheet bind:open={rating} label="How hard was it?">
	<h2 class="title-medium sheet-title">How hard was it?</h2>
	<div class="scale">
		{#each [10, 9, 8, 7, 6, 5, 4, 3, 2, 1] as value (value)}
			<button class="row-btn rate" class:current={value === session.rpe} type="button" onclick={() => void rate(value)}>
				<span class="title-medium numeric value">{value}</span>
				<span class="body-large grow">{RPE_WORDS[value] ?? ''}</span>
				{#if value === session.rpe}<Icon name="check" size={20} />{/if}
			</button>
		{/each}
	</div>
</Sheet>

<Dialog bind:open={deleting} title="Delete this session?">
	<p>
		Its load of {session.srpe} comes out of your history.
		{#if session.source !== 'manual'}It will not come back on the next sync.{/if}
		This cannot be undone.
	</p>
	{#snippet actions()}
		<button class="btn text" type="button" onclick={() => (deleting = false)}>Keep</button>
		<button class="btn text danger" type="button" disabled={busy} onclick={() => void remove()}>Delete</button>
	{/snippet}
</Dialog>

<style>
	.detail {
		display: grid;
		align-content: start;
		gap: 12px;
		padding: var(--safe-top) 16px 32px;
	}
	.appbar {
		display: flex;
		align-items: center;
		gap: 4px;
		height: 56px;
		margin: 0 -12px;
	}
	.name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.figures {
		display: flex;
		justify-content: space-around;
		gap: 8px;
		padding: 16px 8px;
		text-align: center;
	}
	.figures div {
		display: grid;
	}
	.block {
		display: grid;
		gap: 8px;
		padding: 16px;
	}
	.block p,
	.block h2 {
		margin: 0;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.effort {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.grow {
		flex: 1;
		min-width: 0;
	}
	.load {
		color: var(--primary);
	}
	.remove {
		justify-self: start;
		margin-top: 8px;
	}
	.sheet-title {
		margin: 0;
		padding: 4px 16px 8px;
	}
	.scale {
		display: grid;
		padding-bottom: 8px;
	}
	.rate {
		min-height: 48px;
		gap: 16px;
	}
	.rate.current {
		color: var(--primary);
	}
	.value {
		width: 28px;
		text-align: right;
	}
</style>
