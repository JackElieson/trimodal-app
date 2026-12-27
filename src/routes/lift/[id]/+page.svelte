<!--
	One lift: its records, how its estimated one-rep max has moved, and every
	session it was done in. The estimate is Brzycki's, from sets short enough
	for it to mean strength rather than endurance.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { page as route } from '$app/state';
	import { LoadConstants } from '#lib/core/load/constants.ts';
	import { fmtWeight, formatWhen, toDisplay, unitLabel } from '#lib/logger/model.ts';
	import { logger } from '#lib/logger/store.svelte.ts';
	import type { LiftPage } from '#lib/server/trends.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import ServerNotice from '#lib/ui/ServerNotice.svelte';
	import TrendLine from '#lib/ui/TrendLine.svelte';
	import { serverData } from '#lib/ui/server-data.svelte.ts';

	const nowMs = Date.now();
	const units = $derived(logger.context?.units ?? 'metric');
	const source = serverData<LiftPage>(
		() => `/api/training/lift/${encodeURIComponent(route.params.id ?? '')}`,
		(answer) => answer.lift
	);
	const lift = $derived(source.data);

	const number = (kg: number) => fmtWeight(toDisplay(kg, units));
	const weight = (kg: number) => `${number(kg)} ${unitLabel(units)}`;
	/** An estimate, so to the whole unit: a tenth would claim more than Brzycki knows. */
	const estimate = (kg: number) => `${Math.round(toDisplay(kg, units))} ${unitLabel(units)}`;
	const date = (ms: number) =>
		new Date(ms).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
	const TYPE_NOTES: Record<string, string> = { warmup: 'warm-up', drop: 'drop', amrap: 'AMRAP', failure: 'to failure' };

	function setText(set: LiftPage['history'][number]['sets'][number], bodyweight: boolean): string {
		const load = bodyweight
			? set.weightKg > 0
				? `BW + ${number(set.weightKg)}`
				: 'BW'
			: number(set.weightKg);
		const note = TYPE_NOTES[set.type];
		return `${set.reps} × ${load}${note ? ` (${note})` : ''}`;
	}

	const points = $derived(
		(lift?.e1rm ?? []).map((p) => ({
			x: p.dateMs,
			y: toDisplay(p.e1rmKg, units),
			name: `${date(p.dateMs)}: estimated one-rep max ${estimate(p.e1rmKg)}`
		}))
	);
	const ticks = $derived.by(() => {
		const values = points.map((p) => p.y);
		if (values.length === 0) return [];
		// Rules a round step outside the readings, so the line is not drawn edge to edge.
		const step = units === 'metric' ? 5 : 10;
		const lo = Math.floor(Math.min(...values) / step) * step;
		const hi = Math.max(lo + step, Math.ceil(Math.max(...values) / step) * step);
		return [lo, hi].map((value) => ({ value, label: String(value) }));
	});
	let picked = $state<number | null>(null);
	const point = $derived(lift?.e1rm[picked ?? lift.e1rm.length - 1]);

	onMount(() => void source.load());
</script>

<svelte:head><title>{lift?.name ?? 'Lift'} · Trimodal</title></svelte:head>

<main class="page detail">
	<div class="appbar">
		<a class="icon-btn" href="/training/lifting" aria-label="Back"><Icon name="chevron-left" /></a>
		<h1 class="title-large name">{lift?.name ?? 'Lift'}</h1>
	</div>

	<ServerNotice {source} />

	{#if lift}
		<div class="card figures numeric">
			{#if lift.records.bestE1rm}
				<div>
					<span class="title-large">{estimate(lift.records.bestE1rm.valueKg)}</span>
					<span class="label-small muted">best est. 1RM</span>
				</div>
			{/if}
			{#if lift.records.heaviest}
				<div>
					<span class="title-large">{lift.bodyweight ? '+' : ''}{weight(lift.records.heaviest.valueKg)}</span>
					<span class="label-small muted">heaviest{lift.records.heaviest.reps ? `, × ${lift.records.heaviest.reps}` : ''}</span>
				</div>
			{/if}
			<div>
				<span class="title-large">{lift.records.sessions}</span>
				<span class="label-small muted">{lift.records.sessions === 1 ? 'session' : 'sessions'}</span>
			</div>
		</div>

		{#if points.length > 1 && point}
			<section class="card block">
				<header>
					<h2 class="title-medium">Estimated one-rep max</h2>
					<p class="body-small muted">
						Each session's best, in {unitLabel(units)}, from sets of {LoadConstants.e1rmTrustedMaxReps} reps or fewer.
					</p>
				</header>
				<TrendLine {points} {ticks} bind:selected={picked} />
				<p class="body-medium readout" aria-live="polite">
					<strong>{estimate(point.e1rmKg)}</strong> <span class="muted">· {date(point.dateMs)}</span>
				</p>
			</section>
		{/if}

		{#if lift.repMaxes.length > 0}
			<section class="card block">
				<h2 class="title-medium">Best at each rep count</h2>
				<table class="body-medium numeric">
					<tbody>
						{#each lift.repMaxes as best (best.reps)}
							<tr>
								<th scope="row">{best.reps} {best.reps === 1 ? 'rep' : 'reps'}</th>
								<td>{weight(best.weightKg)}</td>
								<td class="muted when">{date(best.dateMs)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</section>
		{/if}

		<h2 class="section-label heading">History</h2>
		<div class="card list">
			{#each lift.history as entry (entry.sessionId)}
				<a class="row-btn item" href="/strength/{entry.sessionId}">
					<span class="grow">
						<span class="title-small">{formatWhen(entry.startMs, nowMs)}</span>
						<span class="body-small muted">{entry.sets.map((s) => setText(s, lift.bodyweight)).join(', ')}{lift.bodyweight ? '' : ` ${unitLabel(units)}`}</span>
					</span>
					<span class="muted"><Icon name="chevron-right" size={20} /></span>
				</a>
			{/each}
		</div>
	{/if}
</main>

<style>
	.detail {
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
		gap: 10px;
		margin-top: 12px;
		padding: 16px;
	}
	.block p,
	.block h2 {
		margin: 0;
	}
	.readout {
		padding-top: 10px;
		border-top: 1px solid var(--outline-variant);
	}
	table {
		width: 100%;
		border-collapse: collapse;
	}
	th {
		text-align: left;
		font-weight: 500;
	}
	th,
	td {
		padding: 6px 0;
		border-bottom: 1px solid var(--outline-variant);
	}
	tr:last-child th,
	tr:last-child td {
		border-bottom: 0;
	}
	.when {
		text-align: right;
	}
	.heading {
		margin: 20px 4px 8px;
	}
	.list {
		overflow: hidden;
	}
	.item {
		min-height: 60px;
		padding-top: 8px;
		padding-bottom: 8px;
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
</style>
