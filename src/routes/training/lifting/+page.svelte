<!--
	Lifting: how often, which muscles got the work this week, and every lift
	with where it stands. Sessions known from the watch alone count toward load
	at an estimated effort; they are shown as what they are, apart from the
	ones logged set by set.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { agoLabel, fmtWeight, toDisplay, unitLabel } from '#lib/logger/model.ts';
	import { logger } from '#lib/logger/store.svelte.ts';
	import type { LiftingPage } from '#lib/server/trends.ts';
	import { countTicks, durationText, monthAxis, shortDayText } from '#lib/today/format.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import ServerNotice from '#lib/ui/ServerNotice.svelte';
	import WeekBars from '#lib/ui/WeekBars.svelte';
	import { serverData } from '#lib/ui/server-data.svelte.ts';

	const nowMs = Date.now();
	const units = $derived(logger.context?.units ?? 'metric');
	const source = serverData<LiftingPage>(
		() => '/api/training/lifting',
		(answer) => answer.page
	);
	const page = $derived(source.data);

	const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
	const weight = (kg: number) => `${fmtWeight(toDisplay(kg, units))} ${unitLabel(units)}`;
	/** An estimate, so to the whole unit: a tenth would claim more than Brzycki knows. */
	const estimate = (kg: number) => `${Math.round(toDisplay(kg, units))} ${unitLabel(units)}`;
	const monthYear = (ms: number) =>
		new Date(ms).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
	/** A whole number as it is, a part-set to one decimal. */
	const setsText = (n: number) => (Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1));

	// ---- Weeks ----------------------------------------------------------------
	const weeks = $derived(page?.weeks ?? []);
	const anyWatchOnly = $derived(weeks.some((w) => w.watchOnly > 0));
	const axis = $derived(monthAxis(weeks.map((w) => w.from)));
	const weekSentence = (w: LiftingPage['weeks'][number]) => {
		const said = [
			w.logged > 0 ? `${w.logged} logged` : null,
			w.watchOnly > 0 ? `${w.watchOnly} on the watch only` : null
		].filter(Boolean);
		return `Week of ${shortDayText(w.from)}: ${said.length > 0 ? said.join(', ') : 'no lifting'}`;
	};
	const columns = $derived(
		weeks.map((w, i) => ({ key: w.from, label: axis[i], name: weekSentence(w), parts: [w.logged, w.watchOnly] }))
	);
	const ticks = $derived(countTicks(Math.max(0, ...weeks.map((w) => w.logged + w.watchOnly))));
	let pickedWeek = $state<number | null>(null);
	const weekIndex = $derived(pickedWeek ?? weeks.length - 1);
	const week = $derived(weeks[weekIndex]);
	const isThisWeek = $derived(weekIndex === weeks.length - 1);

	// ---- Muscles --------------------------------------------------------------
	const muscles = $derived(page?.muscles ?? []);
	const mostSets = $derived(Math.max(1, ...muscles.map((m) => m.sets)));

	function liftLine(lift: LiftingPage['lifts'][number]): string {
		const top = lift.lastTop
			? lift.bodyweight
				? lift.lastTop.weightKg > 0
					? `${lift.lastTop.reps} × bodyweight + ${weight(lift.lastTop.weightKg)}`
					: `${lift.lastTop.reps} × bodyweight`
				: `${lift.lastTop.reps} × ${weight(lift.lastTop.weightKg)}`
			: 'Warm-ups only';
		return `${top} · ${agoLabel(lift.lastMs, nowMs)} · ${count(lift.sessions, 'session', 'sessions')}`;
	}

	onMount(() => void source.load());
</script>

<svelte:head><title>Lifting · Trimodal</title></svelte:head>

<ServerNotice {source} />

{#if page}
	<section class="card block">
		<header>
			<h2 class="title-medium">Sessions by week</h2>
			<p class="body-small muted">The last 12 weeks.</p>
		</header>

		<WeekBars {columns} colors={['var(--viz-accent)', 'var(--viz-muted)']} {ticks} bind:selected={pickedWeek} height={108} />

		{#if anyWatchOnly}
			<ul class="legend body-small">
				<li><span class="swatch" style:background="var(--viz-accent)"></span>Logged set by set</li>
				<li><span class="swatch" style:background="var(--viz-muted)"></span>On the watch only</li>
			</ul>
		{/if}

		{#if week}
			<div class="readout" aria-live="polite">
				<p class="body-medium">
					<strong>{isThisWeek ? 'This week' : `Week of ${shortDayText(week.from)}`}</strong>
					{#if week.logged + week.watchOnly === 0}
						· no lifting
					{:else}
						{#if week.logged > 0}· {count(week.logged, 'session', 'sessions')} logged, {count(week.sets, 'set', 'sets')}{/if}
						{#if week.watchOnly > 0}· {week.watchOnly} on the watch only{/if}
						· {durationText(week.minutes)}
					{/if}
				</p>
			</div>
		{/if}

		{#if page.usual && page.usual.sessions > 0}
			<p class="body-small muted">
				A usual week, from the four before this one: {setsText(page.usual.sessions)}
				{page.usual.sessions === 1 ? 'session' : 'sessions'}{#if page.usual.sets > 0}, {setsText(page.usual.sets)} sets{/if}.
			</p>
		{/if}
	</section>

	<section class="card block">
		<header>
			<h2 class="title-medium">Hard sets by muscle</h2>
			<p class="body-small muted">The last 7 days. A lift counts in full for its main muscle and in part for the ones that help.</p>
		</header>
		{#if muscles.length > 0}
			<ul class="meters">
				{#each muscles as muscle (muscle.region)}
					<li>
						<span class="body-medium">{muscle.label}</span>
						<span class="track"><span class="fill" style:width={`${(muscle.sets / mostSets) * 100}%`}></span></span>
						<span class="body-medium numeric figure">{setsText(muscle.sets)}</span>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="body-medium muted">No sets logged in the last 7 days.</p>
		{/if}
	</section>

	<h2 class="section-label heading">Lifts</h2>
	{#if page.lifts.length > 0}
		<div class="card list">
			{#each page.lifts as lift (lift.exerciseId)}
				<a class="row-btn item" href="/lift/{lift.exerciseId}">
					<span class="grow">
						<span class="title-small clip">{lift.name}</span>
						<span class="body-small muted clip">{liftLine(lift)}</span>
					</span>
					{#if lift.bestE1rmKg !== null}
						<span class="best numeric">
							<span class="title-small">{estimate(lift.bestE1rmKg)}</span>
							<span class="label-small muted">best est. 1RM</span>
						</span>
					{/if}
					<span class="muted"><Icon name="chevron-right" size={20} /></span>
				</a>
			{/each}
		</div>
	{:else}
		<p class="body-medium muted empty">No lifts logged yet. Each one you log gets its own history here.</p>
	{/if}

	{#if page.watchOnly}
		<p class="body-small muted note">
			{count(page.watchOnly.count, 'lifting session is', 'lifting sessions are')} known from the watch alone
			({monthYear(page.watchOnly.firstMs)}{monthYear(page.watchOnly.firstMs) === monthYear(page.watchOnly.lastMs) ? '' : ` to ${monthYear(page.watchOnly.lastMs)}`}),
			with no sets. Each counts at its length and your usual lifting rating until you rate it or log its sets{#if page.watchOnly.estimated < page.watchOnly.count}; {page.watchOnly.estimated} still rest on that estimate{/if}.
			They are in <a href="/training">Sessions</a>.
		</p>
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
		padding-top: 10px;
		border-top: 1px solid var(--outline-variant);
	}
	.meters {
		display: grid;
		gap: 8px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.meters li {
		display: grid;
		grid-template-columns: 96px 1fr 36px;
		align-items: center;
		gap: 10px;
	}
	.track {
		height: 8px;
	}
	.fill {
		display: block;
		height: 100%;
		min-width: 2px;
		border-radius: 0 4px 4px 0;
		background: var(--viz-accent);
	}
	.figure {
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
	.best {
		display: grid;
		justify-items: end;
		flex: none;
	}
	.empty {
		padding: 8px 4px;
	}
	.note {
		margin: 16px 4px 0;
	}
</style>
