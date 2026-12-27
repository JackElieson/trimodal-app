<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { exerciseRegionLabel } from '#lib/core/strength/exercise-search.ts';
	import { formatVolume, totalKgMoved } from '#lib/core/strength/session-volume.ts';
	import {
		RPE_WORDS,
		draftFromSession,
		exerciseOption,
		fmtWeight,
		formatWhen,
		setLabels,
		unitLabel
	} from '#lib/logger/model.ts';
	import { logger } from '#lib/logger/store.svelte.ts';
	import Dialog from '#lib/ui/Dialog.svelte';
	import NumberDialog from '#lib/ui/NumberDialog.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const nowMs = Date.now();
	const session = $derived(data.session);
	const unit = $derived(unitLabel(data.units));
	const options = $derived(new Map(data.exercises.map((e) => [e.id, exerciseOption(e, undefined)])));
	// The same grouping the editor uses: one block per lift, in first-performed order.
	const blocks = $derived(
		draftFromSession({
			session,
			units: data.units,
			nowMs,
			key: (() => {
				let n = 0;
				return () => String(n++);
			})()
		}).blocks
	);
	const volume = $derived(
		totalKgMoved(
			session.sets.map((s) => {
				const e = options.get(s.exerciseId);
				return {
					reps: s.reps,
					weightKg: s.weightKg,
					type: s.type,
					isBodyweight: e?.isBodyweight ?? false,
					bodyweightFraction: e?.bodyweightFraction ?? 1,
					assistedFraction: e?.assistedFraction ?? null
				};
			}),
			data.bodyweightKg
		)
	);

	let deleting = $state(false);
	let naming = $state(false);
	let routineName = $state('');
	let busy = $state(false);
	let typingLength = $state(false);
	let message = $state<string | null>(null);

	/** Sends a change to the server and reads its answer; a sentence when it did not work. */
	async function send(url: string, method: string, body?: unknown): Promise<string | null> {
		try {
			const response = await fetch(url, {
				method,
				headers: { 'content-type': 'application/json' },
				body: body === undefined ? undefined : JSON.stringify(body)
			});
			const answer = (await response.json()) as { ok?: boolean; message?: string };
			return response.ok && answer.ok ? null : (answer.message ?? 'The server refused that.');
		} catch {
			return "Can't reach the server. Nothing was changed.";
		}
	}

	async function remove() {
		busy = true;
		message = await send(`/api/strength-sessions/${session.id}`, 'DELETE');
		// "Last time" in the logger may have been this session.
		if (message === null) await logger.sync();
		busy = false;
		deleting = false;
		if (message === null) await goto('/', { invalidateAll: true });
	}

	/** The athlete's word on the length: `null` keeps what the logger saved. */
	async function setLength(minutes: number | null) {
		busy = true;
		message = await send(`/api/strength-sessions/${session.id}/length`, 'PUT', { minutes });
		if (message === null) {
			await invalidateAll();
			await logger.sync();
		}
		busy = false;
	}

	async function saveRoutine() {
		busy = true;
		const failed = await send('/api/routines', 'POST', { sessionId: session.id, name: routineName });
		// The logger has to know the routine before it can be started.
		if (failed === null) await logger.sync();
		busy = false;
		naming = false;
		message = failed ?? `Saved “${routineName.trim()}”. It is on the home page, ready to start.`;
	}
</script>

<svelte:head><title>{formatWhen(session.startMs, nowMs)} · Trimodal</title></svelte:head>

<main class="page detail">
	<div class="appbar">
		<a class="icon-btn" href="/" aria-label="Back"><Icon name="chevron-left" /></a>
		<h1 class="title-large name">{formatWhen(session.startMs, nowMs)}</h1>
		<a class="icon-btn" href="/strength/{session.id}/edit" aria-label="Edit session"><Icon name="edit" size={22} /></a>
	</div>

	<div class="card figures numeric">
		<div><span class="title-large">{session.durationMin}</span><span class="label-small muted">min</span></div>
		<div><span class="title-large">{session.rpe}</span><span class="label-small muted">RPE · {RPE_WORDS[session.rpe] ?? ''}</span></div>
		<div><span class="title-large load">{session.srpe}</span><span class="label-small muted">load</span></div>
		{#if volume > 0}
			<div><span class="title-large">{formatVolume(volume, { metric: data.units === 'metric' }).replace(/ \D+$/, '')}</span><span class="label-small muted">{unit} moved</span></div>
		{/if}
	</div>

	{#if session.durationSource === 'watch' || session.durationSource === 'estimate'}
		{@const logged = session.loggedDurationMin ?? session.durationMin}
		<div class="card length body-medium">
			{#if session.durationSource === 'watch' && session.watch}
				<p>
					Counted as {session.durationMin} min, from the watch's {session.watch.timerMin}-minute Strength
					activity{session.durationMin < session.watch.timerMin ? ', shared with the other sessions logged in that visit' : ''}.
					The logger saved {logged} min.
				</p>
			{:else}
				<p>
					Counted as {session.durationMin} min, an estimate from its {session.sets.length === 1 ? 'one set' : `${session.sets.length} sets`}.
					The logger saved {logged} min, which is longer than its clock would have counted for them.
				</p>
			{/if}
			<div class="length-actions">
				<button class="btn text" type="button" disabled={busy} onclick={() => void setLength(null)}>It was {logged} min</button>
				<button class="btn text" type="button" disabled={busy} onclick={() => (typingLength = true)}>Set length</button>
			</div>
		</div>
	{:else if session.watch}
		<p class="body-small muted watch-line">
			Watch: {session.watch.timerMin} min{session.watch.avgHr !== null ? `, average ${session.watch.avgHr} bpm` : ''}.
		</p>
	{/if}

	{#if message}<p class="body-medium notice" role="status">{message}</p>{/if}

	{#each blocks as block (block.key)}
		{@const exercise = options.get(block.exerciseId)}
		{@const labels = setLabels(block)}
		<section class="card block">
			<h2 class="title-medium">{exercise?.name ?? 'Exercise'}</h2>
			{#if exercise}<p class="body-small muted">{exerciseRegionLabel(exercise.region)}</p>{/if}
			<ul>
				{#each block.sets as set, i (set.key)}
					<li class="numeric">
						<span class="label" class:typed={set.type !== 'working'}>{labels[i]}</span>
						<span class="what">
							{#if exercise?.isBodyweight}
								{set.weight > 0 ? `+${fmtWeight(set.weight)} ${unit} × ${set.reps}` : `${set.reps} reps`}
							{:else}
								{fmtWeight(set.weight)} {unit} × {set.reps}
							{/if}
						</span>
						{#if set.rpe !== null}<span class="body-small muted">RPE {set.rpe}</span>{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/each}

	{#if session.notes}
		<section class="card block">
			<h2 class="section-label">Notes</h2>
			<p class="body-medium notes">{session.notes}</p>
		</section>
	{/if}

	<div class="actions">
		<button
			class="btn tonal wide"
			type="button"
			onclick={() => {
				routineName = '';
				naming = true;
			}}
		>
			Save as routine
		</button>
		<button class="btn text danger wide" type="button" onclick={() => (deleting = true)}>
			<Icon name="delete" size={18} /> Delete session
		</button>
	</div>
</main>

<Dialog bind:open={naming} title="Save as routine">
	<form
		id="routine-name"
		onsubmit={(e) => {
			e.preventDefault();
			if (routineName.trim() !== '') void saveRoutine();
		}}
	>
		<label class="name-field">
			<span class="label-small muted">Routine name</span>
			<!-- svelte-ignore a11y_autofocus -->
			<input class="field" type="text" bind:value={routineName} autocapitalize="words" maxlength="120" autofocus />
		</label>
		<p class="body-small helper">
			Starting it opens the logger with these lifts in it. The weights come from the last time you
			trained each.
		</p>
	</form>
	{#snippet actions()}
		<button class="btn text" type="button" onclick={() => (naming = false)}>Cancel</button>
		<button class="btn filled" type="submit" form="routine-name" disabled={busy || routineName.trim() === ''}>Save</button>
	{/snippet}
</Dialog>

<NumberDialog
	bind:open={typingLength}
	title="How long did this take?"
	unit="min"
	value={session.durationMin}
	min={1}
	max={1440}
	onset={(minutes) => void setLength(minutes)}
/>

<Dialog bind:open={deleting} title="Delete this session?">
	<p>Its {session.sets.length === 1 ? 'set' : `${session.sets.length} sets`} and its load of {session.srpe} come out of your history. This cannot be undone.</p>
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
	.load {
		color: var(--primary);
	}
	.length {
		padding: 16px 16px 8px;
	}
	.length p {
		margin: 0;
	}
	.length-actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
		margin: 4px -8px 0;
	}
	.watch-line {
		margin: 0 4px;
	}
	.block {
		padding: 16px;
	}
	ul {
		margin: 8px 0 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 36px;
	}
	.label {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border-radius: 8px;
		background: var(--surface-container-highest);
		font-size: 13px;
		font-weight: 800;
	}
	.label.typed {
		color: var(--primary);
	}
	.what {
		flex: 1;
	}
	.notes {
		margin-top: 8px;
		white-space: pre-wrap;
	}
	.notice {
		padding: 12px 16px;
		border-radius: var(--radius);
		background: var(--secondary-container);
		color: var(--on-secondary-container);
	}
	.actions {
		display: grid;
		gap: 8px;
		margin-top: 12px;
	}
	.name-field {
		display: grid;
		gap: 4px;
	}
	.helper {
		margin-top: 8px;
	}
</style>
