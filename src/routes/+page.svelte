<!--
	Today: what each muscle is carrying, last night's readings, the week so far,
	and a way to start a workout. Everything on it comes from the phone's own
	copy, so it opens at once and with no signal; the server's answer replaces
	the copy when it arrives.
-->
<script lang="ts">
	import { FORECAST_DISCLAIMER } from '#lib/core/load/interference-forecast.ts';
	import { REGION_LABELS, type Region } from '#lib/core/load/modality-regions.ts';
	import { formatWhen } from '#lib/logger/model.ts';
	import { outboxSummary } from '#lib/logger/outbox.ts';
	import { logger } from '#lib/logger/store.svelte.ts';
	import {
		BAND_LABELS,
		dayText,
		loadText,
		durationText,
		recoveryParts,
		weekParts
	} from '#lib/today/format.ts';
	import BodyMap from '#lib/ui/BodyMap.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	const nowMs = Date.now();
	const queue = $derived(outboxSummary(logger.outbox));
	const refused = $derived(logger.outbox.filter((e) => e.error !== null));
	const routines = $derived(logger.context?.routines ?? []);
	const names = $derived(new Map([...logger.options].map(([id, e]) => [id, e.name])));
	// Workouts finished on this phone that the server does not have yet, newest first.
	const waiting = $derived(
		logger.outbox
			.flatMap((e) => (e.op.kind === 'session' ? [{ ...e.op.session, refused: e.error !== null }] : []))
			.reverse()
	);

	const today = $derived(logger.today);
	const units = $derived(logger.context?.units ?? 'metric');
	// Only muscles this athlete could load are coloured; the rest are bare anatomy.
	const bands = $derived(
		Object.fromEntries((today?.regions ?? []).filter((r) => r.tracked).map((r) => [r.region, r.band]))
	);
	const sentences = $derived(
		Object.fromEntries(
			(today?.regions ?? []).map((r) => [r.region, `${REGION_LABELS[r.region]}: ${BAND_LABELS[r.band]}. ${r.sentence}`])
		)
	);
	let picked = $state<Region | null>(null);
	const pickedRegion = $derived(today?.regions.find((r) => r.region === picked) ?? null);
	const recovery = $derived(today?.recovery ? recoveryParts(today.recovery) : []);
	const week = $derived(today ? weekParts(today.week, units) : []);
	const loadLine = $derived(today?.load ? loadText(today.load) : '');
	// When the headline is already the aerobic sentence, the line under the map
	// does not say it a second time.
	const systemicSaid = $derived(today !== null && today.headline.startsWith(today.systemic.sentence));

	/** "Back Squat, Bench Press +2" */
	function liftsLine(lifts: string[]): string {
		if (lifts.length === 0) return 'No sets';
		const shown = lifts.slice(0, 2).join(', ');
		return lifts.length > 2 ? `${shown} +${lifts.length - 2}` : shown;
	}
</script>

<main class="page home">
	<div class="top">
		<h1 class="title-large">Today</h1>
		{#if today}<span class="body-medium muted date">{dayText(today.day)}</span>{/if}
		<a class="icon-btn gear" href="/settings" aria-label="Settings"><Icon name="settings" /></a>
	</div>

	{#if logger.storageFailed}
		<p class="notice error body-medium" role="alert">
			<Icon name="warning" size={20} />
			<span class="grow">
				This phone would not store the workout in progress. Free some space, and do not close this
				page until the session is saved.
			</span>
		</p>
	{/if}

	{#if queue.waiting > 0}
		<div class="notice body-medium" role="status">
			<Icon name="sync" size={20} />
			<span class="grow">
				{queue.waiting === 1 ? '1 workout is' : `${queue.waiting} workouts are`} saved on this phone
				and not yet on the server.
				{logger.syncing ? 'Sending…' : 'It will be sent when the server can be reached.'}
			</span>
			{#if !logger.syncing}
				<button class="btn text" type="button" onclick={() => void logger.sync()}>Try now</button>
			{/if}
		</div>
	{:else if logger.ready && logger.reachable === false}
		<p class="notice body-medium" role="status">
			<Icon name="warning" size={20} />
			<span class="grow">
				Can't reach the server.
				{#if logger.snapshotAtMs !== null}
					This is what this phone last saw, {formatWhen(logger.snapshotAtMs, nowMs).replace(/^[TY]/, (c) => c.toLowerCase())}.
				{/if}
				You can still log a workout.
			</span>
		</p>
	{/if}

	{#each refused as entry (entry.id)}
		<div class="notice error body-medium" role="alert">
			<Icon name="warning" size={20} />
			<span class="grow">
				The server would not take {entry.op.kind === 'session' ? 'a workout' : 'a change'} from this
				phone: {entry.error} It is still stored here.
			</span>
			<button class="btn text" type="button" onclick={() => void logger.sync()}>Retry</button>
			<button class="btn text" type="button" onclick={() => logger.discard(entry.id)}>Discard</button>
		</div>
	{/each}

	{#if today}
		{#each today.unloggedLifts.slice(0, 1) as lift (lift.id)}
			<div class="notice body-medium" role="status">
				<Icon name="dumbbell" size={20} />
				<span class="grow">
					The watch recorded {lift.minutes} min of lifting {formatWhen(lift.startMs, nowMs).replace(/^[TY]/, (c) => c.toLowerCase())}.
					With no sets logged it counts at RPE {lift.rpe}, an estimate.
				</span>
				<a class="btn text" href="/session/{lift.id}">Open</a>
			</div>
		{/each}

		<section class="card body" aria-label="What each muscle is carrying">
			<p class="title-medium headline">{today.headline}</p>
			{#if today.hasTraining}
				<BodyMap {bands} labels={sentences} selected={picked} onpick={(r) => (picked = picked === r ? null : r)} />
				<ul class="legend label-small muted" aria-hidden="true">
					{#each ['fresh', 'light', 'medium', 'high'] as const as band (band)}
						<li><span class="dot {band}"></span>{BAND_LABELS[band]}</li>
					{/each}
				</ul>
				<p class="body-medium picked-line" aria-live="polite">
					{#if pickedRegion}
						<span class="dot {pickedRegion.band}"></span>
						<span><strong>{REGION_LABELS[pickedRegion.region]}: {BAND_LABELS[pickedRegion.band]}.</strong> {pickedRegion.sentence}</span>
					{:else}
						<span class="dot {today.systemic.band}"></span>
						<span>
							<strong>Aerobic system: {BAND_LABELS[today.systemic.band]}.</strong>
							{systemicSaid ? 'Tap a muscle for its line.' : today.systemic.sentence}
						</span>
					{/if}
				</p>
			{/if}
		</section>

		<dl class="card lines">
			{#if recovery.length > 0}
				<div>
					<dt class="label-small muted">{today.recovery?.stale ? "Recovery, yesterday's readings" : 'Recovery'}</dt>
					<dd class="body-large">{recovery.join(' · ')}</dd>
				</div>
			{/if}
			<div>
				<dt class="label-small muted">This week</dt>
				<dd class="body-large">
					{#if week.length > 0}{week.join(' · ')}{:else}Nothing logged yet{/if}
					{#if today.week.usualMinutes !== null}
						<span class="body-small muted">Usual week {durationText(today.week.usualMinutes)}</span>
					{/if}
				</dd>
			</div>
			{#if today.load}
				<div>
					<dt class="label-small muted">Load</dt>
					<dd class="body-large">
						{loadLine}
					</dd>
				</div>
			{/if}
		</dl>
		{#if today.hasTraining}<p class="body-small muted disclaimer">{FORECAST_DISCLAIMER}</p>{/if}
	{/if}

	<!-- Starting a blank session is the tab bar's plus; a routine starts from here. -->
	{#if !logger.draft}
		{#if routines.length > 0}
			<h2 class="section-label heading">Routines</h2>
			<div class="card list">
				{#each routines as routine (routine.id)}
					<a class="row-btn item" href="/log?routine={routine.id}">
						<span class="grow">
							<span class="title-small">{routine.name}</span>
							<span class="body-small muted">
								{routine.items.length}
								{routine.items.length === 1 ? 'lift' : 'lifts'}
							</span>
						</span>
						<span class="label-large start">Start</span>
					</a>
				{/each}
			</div>
		{/if}
	{/if}

	<h2 class="section-label heading">Recent lifting</h2>
	{#if !logger.ready}
		<p class="body-medium muted empty">Loading…</p>
	{:else if waiting.length === 0 && logger.recent.length === 0}
		<p class="body-medium muted empty">
			{#if logger.snapshotAtMs === null && logger.reachable === false}
				This phone has not heard from the server yet, so there is nothing to show.
			{:else if logger.snapshotAtMs === null}
				Loading…
			{:else}
				Nothing logged yet. Your sessions will be listed here.
			{/if}
		</p>
	{:else}
		<div class="card list">
			{#each waiting as session (session.id)}
				<div class="row-btn item">
					<span class="grow">
						<span class="title-small">{formatWhen(session.startMs, nowMs)}</span>
						<span class="body-small muted clip">
							{liftsLine([...new Set(session.sets.map((s) => names.get(s.exerciseId) ?? 'Exercise'))])}
						</span>
					</span>
					<span class="figures numeric">
						<span class="title-small load"><Icon name="bolt" size={14} />{session.durationMin * session.rpe}</span>
						<span class="body-small muted">{session.refused ? 'Refused by the server' : 'On this phone only'}</span>
					</span>
				</div>
			{/each}
			{#each logger.recent.slice(0, 3) as session (session.id)}
				<a class="row-btn item" href="/strength/{session.id}">
					<span class="grow">
						<span class="title-small">{formatWhen(session.startMs, nowMs)}</span>
						<span class="body-small muted clip">{liftsLine(session.lifts)}</span>
					</span>
					<span class="figures numeric">
						<span class="title-small load"><Icon name="bolt" size={14} />{session.srpe}</span>
						<span class="body-small muted">{session.durationMin} min · RPE {session.rpe}</span>
					</span>
					<span class="muted"><Icon name="chevron-right" size={20} /></span>
				</a>
			{/each}
		</div>
	{/if}

</main>

<style>
	.home {
		padding: calc(16px + var(--safe-top)) 16px 24px;
	}
	.top {
		display: flex;
		align-items: baseline;
		gap: 12px;
		margin-bottom: 12px;
	}
	.date {
		flex: 1;
	}
	.gear {
		align-self: center;
		margin-right: -12px;
		color: var(--on-surface-variant);
	}
	.body {
		display: grid;
		gap: 12px;
		padding: 16px;
		margin-bottom: 12px;
	}
	.headline,
	.picked-line,
	.lines dd {
		margin: 0;
	}
	.legend {
		display: flex;
		justify-content: center;
		gap: 16px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.legend li {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.dot {
		flex: none;
		width: 10px;
		height: 10px;
		border-radius: 50%;
	}
	.dot.fresh {
		background: var(--band-fresh);
	}
	.dot.light {
		background: var(--band-light);
	}
	.dot.medium {
		background: var(--band-medium);
	}
	.dot.high {
		background: var(--band-high);
	}
	.picked-line {
		display: flex;
		align-items: baseline;
		gap: 10px;
		min-height: 44px;
	}
	.lines {
		display: grid;
		gap: 12px;
		margin: 0 0 12px;
		padding: 16px;
	}
	.lines div {
		display: grid;
		gap: 2px;
	}
	.lines dd span {
		display: block;
	}
	.disclaimer {
		margin: 0 4px 16px;
	}
	.heading {
		margin: 24px 4px 8px;
	}
	.list {
		overflow: hidden;
	}
	.item {
		min-height: 64px;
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
	.figures {
		display: grid;
		justify-items: end;
	}
	.load {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		color: var(--primary);
	}
	.start {
		color: var(--primary);
		font-weight: 700;
	}
	.notice {
		display: flex;
		align-items: center;
		gap: 12px;
		margin-bottom: 12px;
		padding: 12px 8px 12px 16px;
		border-radius: var(--radius);
		background: var(--secondary-container);
		color: var(--on-secondary-container);
	}
	.notice.error {
		background: var(--error-container);
		color: var(--on-error-container);
		flex-wrap: wrap;
	}
	.notice .btn {
		color: inherit;
		text-decoration: underline;
	}
	.empty {
		padding: 8px 4px;
	}
</style>
