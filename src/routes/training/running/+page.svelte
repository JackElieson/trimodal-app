<!--
	Running, week by week: how much, how hard by the watch's own heart-rate
	zones, and the watch's VO2 max. Everything here is measured or counted;
	nothing is a score of this app's making.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { formatWhen } from '#lib/logger/model.ts';
	import { logger } from '#lib/logger/store.svelte.ts';
	import type { CardioPage } from '#lib/server/trends.ts';
	import {
		distanceText,
		durationText,
		minuteTicks,
		monthAxis,
		paceText,
		rangeTicks,
		shareText,
		shortDayText
	} from '#lib/today/format.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import ServerNotice from '#lib/ui/ServerNotice.svelte';
	import TrendLine from '#lib/ui/TrendLine.svelte';
	import WeekBars from '#lib/ui/WeekBars.svelte';
	import { serverData } from '#lib/ui/server-data.svelte.ts';

	const SPORT = 'run' as const;
	const nowMs = Date.now();
	const units = $derived(logger.context?.units ?? 'metric');
	const source = serverData<CardioPage>(
		() => `/api/training/cardio?sport=${SPORT}`,
		(answer) => answer.page
	);
	const page = $derived(source.data);

	const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
	const distance = (meters: number) => distanceText(meters, units, SPORT);

	// ---- Weeks ----------------------------------------------------------------
	const weeks = $derived(page?.weeks ?? []);
	const anyUnzoned = $derived(weeks.some((w) => w.unzonedMin > 0));
	const parts = [
		{ name: 'Easy', detail: 'zones 1 and 2, and under', color: 'var(--viz-1)' },
		{ name: 'Moderate', detail: 'zone 3', color: 'var(--viz-2)' },
		{ name: 'Hard', detail: 'zones 4 and 5', color: 'var(--viz-3)' },
		{ name: 'No zones recorded', detail: '', color: 'var(--viz-muted)' }
	];
	const legend = $derived(anyUnzoned ? parts : parts.slice(0, 3));
	const axis = $derived(monthAxis(weeks.map((w) => w.from)));
	const weekSentence = (w: CardioPage['weeks'][number]) =>
		w.sessions === 0
			? `Week of ${shortDayText(w.from)}: no runs`
			: `Week of ${shortDayText(w.from)}: ${count(w.sessions, 'run', 'runs')}, ${durationText(w.minutes)}`;
	const columns = $derived(
		weeks.map((w, i) => ({
			key: w.from,
			label: axis[i],
			name: weekSentence(w),
			parts: [w.easyMin, w.moderateMin, w.hardMin, w.unzonedMin]
		}))
	);
	const ticks = $derived(minuteTicks(Math.max(0, ...weeks.map((w) => w.minutes))));
	let pickedWeek = $state<number | null>(null);
	const weekIndex = $derived(pickedWeek ?? weeks.length - 1);
	const week = $derived(weeks[weekIndex]);
	const isThisWeek = $derived(weekIndex === weeks.length - 1);
	const split = $derived(
		week && week.minutes > 0
			? [
					{ name: 'easy', minutes: week.easyMin },
					{ name: 'moderate', minutes: week.moderateMin },
					{ name: 'hard', minutes: week.hardMin },
					{ name: 'no zones recorded', minutes: week.unzonedMin }
				].filter((p) => Math.round(p.minutes) > 0)
			: []
	);

	// ---- VO2 max --------------------------------------------------------------
	const vo2 = $derived(page?.vo2 ?? []);
	const vo2Points = $derived(
		vo2.map((r) => ({
			x: Date.parse(`${r.day}T00:00:00Z`),
			y: r.value,
			name: `${shortDayText(r.day)}: VO2 max ${r.value.toFixed(1)}`
		}))
	);
	let pickedReading = $state<number | null>(null);
	const reading = $derived(vo2[pickedReading ?? vo2.length - 1]);
	const latest = $derived(vo2.at(-1));

	onMount(() => void source.load());
</script>

<svelte:head><title>Running · Trimodal</title></svelte:head>

<ServerNotice {source} />

{#if page}
	<section class="card block">
		<header>
			<h2 class="title-medium">Time by week</h2>
			<p class="body-small muted">The last 12 weeks, split by the watch's heart-rate zones.</p>
		</header>

		<WeekBars {columns} colors={parts.map((p) => p.color)} {ticks} bind:selected={pickedWeek} />

		<ul class="legend body-small">
			{#each legend as part (part.name)}
				<li><span class="swatch" style:background={part.color}></span><span>{part.name}{#if part.detail}<span class="muted">: {part.detail}</span>{/if}</span></li>
			{/each}
		</ul>

		{#if week}
			<div class="readout" aria-live="polite">
				<p class="body-medium">
					<strong>{isThisWeek ? 'This week' : `Week of ${shortDayText(week.from)}`}</strong>
					{#if week.sessions === 0}
						· no runs
					{:else}
						· {count(week.sessions, 'run', 'runs')} · {durationText(week.minutes)}{#if week.meters > 0}&nbsp;· {distance(week.meters)}{/if}
					{/if}
				</p>
				{#if split.length > 0}
					<p class="body-small muted">
						{split.map((p) => `${durationText(p.minutes)} ${p.name} (${shareText(p.minutes, week.minutes)})`).join(' · ')}
					</p>
				{/if}
			</div>
		{/if}

		{#if page.usual}
			<p class="body-small muted usual">
				A usual week, from the four before this one: {durationText(page.usual.minutes)}{#if page.usual.meters > 0}, {distance(page.usual.meters)}{/if}.
			</p>
		{/if}
	</section>

	<section class="card block">
		<header>
			<h2 class="title-medium">VO2 max</h2>
			<p class="body-small muted">The watch's estimate, over the last year.</p>
		</header>
		{#if latest && reading}
			<p class="stat">
				<span class="value numeric">{reading.value.toFixed(1)}</span>
				<span class="body-small muted">
					{reading === latest ? 'latest, ' : ''}{shortDayText(reading.day)}
					{reading.day.slice(0, 4)}
				</span>
			</p>
			{#if vo2Points.length > 1}
				<TrendLine points={vo2Points} ticks={rangeTicks(vo2.map((r) => r.value))} bind:selected={pickedReading} />
				<p class="body-small muted">
					{count(vo2.length, 'reading', 'readings')} since {shortDayText(vo2[0].day)}. The watch measures it on some
					runs only, so the gaps are the watch's.
				</p>
			{/if}
		{:else}
			<p class="body-medium muted">The watch has given no VO2 max in the last year.</p>
		{/if}
	</section>

	<h2 class="section-label heading">Latest runs</h2>
	{#if page.recent.length > 0}
		<div class="card list">
			{#each page.recent as run (run.id)}
				<a class="row-btn item" href="/session/{run.id}">
					<span class="grow">
						<span class="title-small">{formatWhen(run.startMs, nowMs)}</span>
						<span class="body-small muted clip">
							{[
								run.distanceMeters ? distance(run.distanceMeters) : null,
								durationText(run.durationMin),
								paceText(run.distanceMeters, run.durationMin, units, SPORT),
								run.avgHeartRate ? `${run.avgHeartRate} bpm` : null
							]
								.filter(Boolean)
								.join(' · ')}
						</span>
					</span>
					<span class="body-small muted numeric">RPE {run.rpe}{run.estimated ? ', est.' : ''}</span>
					<span class="muted"><Icon name="chevron-right" size={20} /></span>
				</a>
			{/each}
		</div>
	{:else}
		<p class="body-medium muted empty">No runs in the last 12 weeks.</p>
	{/if}
{/if}

<style>
	.block {
		display: grid;
		gap: 10px;
		margin-top: 16px;
		padding: 16px;
	}
	.block p,
	.block h2 {
		margin: 0;
	}
	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 14px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.legend li {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.swatch {
		width: 10px;
		height: 10px;
		border-radius: 2px;
		flex: none;
	}
	.readout {
		display: grid;
		gap: 2px;
		padding-top: 10px;
		border-top: 1px solid var(--outline-variant);
	}
	.stat {
		display: flex;
		align-items: baseline;
		gap: 8px;
	}
	.value {
		font-size: 32px;
		line-height: 36px;
		font-weight: 700;
		font-variant-numeric: normal;
	}
	.heading {
		margin: 20px 4px 8px;
	}
	.list {
		overflow: hidden;
	}
	.item {
		min-height: 60px;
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
	.empty {
		padding: 8px 4px;
	}
</style>
