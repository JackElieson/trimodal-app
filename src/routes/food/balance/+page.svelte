<!--
	Food beside training: what was eaten against what the watch counted burned,
	day by day for a week; what the watch counted over four weeks, beside the
	calorie target; the same four weeks by the kind of day it was; and what the
	two come to between two weigh-ins, beside what the scale read.

	Three instruments (the log, the watch, the scale) and none is taken for the
	truth over the others: every figure names the days it stands on. A line
	states what they show; none of them says what to do about it.

	Every stretch here ends yesterday. Today's food is unfinished and the watch
	is still counting the day.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { BALANCE_DAYS } from '#lib/core/food/balance.ts';
	import {
		KIND_LABELS,
		balanceScaleTop,
		burnedDetail,
		burnedLines,
		dayReadout,
		differenceParts,
		kindLines,
		liftingProteinLines,
		scaleLines,
		weekNote,
		weekShortfall
	} from '#lib/food/balance-format.ts';
	import { plural } from '#lib/food/format.ts';
	import { PART_RULE, fullDate, shortDate, weekdayDate, weekdayLetter, whole } from '#lib/food/trends-format.ts';
	import FoodViews from '#lib/food/ui/FoodViews.svelte';
	import type { FoodBalance } from '#lib/server/food-balance.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import ServerNotice from '#lib/ui/ServerNotice.svelte';
	import WeekBars from '#lib/ui/WeekBars.svelte';
	import { serverData } from '#lib/ui/server-data.svelte.ts';

	const source = serverData<FoodBalance>(
		() => '/api/food/balance',
		(answer) => answer.balance
	);
	const balance = $derived(source.data);
	const units = $derived(balance?.units ?? 'metric');

	// ---- Seven days ---------------------------------------------------------------
	const week = $derived(balance?.week ?? null);
	let pickedDay = $state<number | null>(null);
	const day = $derived(week ? (week.days[pickedDay ?? week.days.length - 1] ?? null) : null);
	const readout = $derived(day ? dayReadout(day) : null);
	const scaleTop = $derived(week ? balanceScaleTop(week.days) : 500);
	const columns = $derived(
		(week?.days ?? []).map((d) => ({
			key: d.day,
			label: weekdayLetter(d.day),
			name: `${fullDate(d.day)}: ${dayReadout(d).figures}`,
			// Two series, one of them empty on any day: a whole day's calories, or a part-logged day's.
			parts: d.logged === 'part' ? [0, d.kcal] : [d.kcal, 0],
			at: d.burned?.total ?? null
		}))
	);
	const difference = $derived(week && week.difference !== null ? differenceParts(week.difference) : null);
	const note = $derived(week ? weekNote(week) : null);
	const shortfall = $derived(week ? weekShortfall(week) : null);

	// ---- Twenty-eight days -----------------------------------------------------------
	const month = $derived(balance?.month ?? null);
	/** The watch has counted nothing in any of it: there is nothing to set food beside. */
	const noCounts = $derived(month !== null && month.counted === 0);
	const targetLines = $derived(
		balance && month
			? burnedLines({
					span: BALANCE_DAYS,
					counted: month.counted,
					burned: month.burned,
					target: balance.goals.calories,
					plan: balance.plan,
					units
				})
			: []
	);

	onMount(() => void source.load());
</script>

<svelte:head><title>Food balance · Trimodal</title></svelte:head>

<main class="page food">
	<div class="top">
		<h1 class="title-large">Food</h1>
		<a class="icon-btn" href="/settings/nutrition" aria-label="Nutrition plan"><Icon name="settings" /></a>
	</div>
	<FoodViews />

	<ServerNotice {source} />

	{#if balance && week && month}
		{#if noCounts}
			<section class="card block">
				<h2 class="title-medium">No count from the watch</h2>
				<p class="body-medium muted">
					This view sets what was eaten beside what the watch counted burned, and the watch has no count for any of the
					{BALANCE_DAYS} days before today. Counts arrive with the Garmin sync.
				</p>
				<a class="btn text link" href="/settings/garmin">Garmin</a>
			</section>
		{:else}
			<section class="card block" aria-label="Eaten against burned">
				<header>
					<h2 class="title-medium">Eaten against burned</h2>
					<p class="body-small muted">{shortDate(week.from)} to {shortDate(week.to)}, the {week.days.length} days before today.</p>
				</header>

				<dl class="stats">
					{#if week.eaten !== null && week.burned !== null && difference}
						<div>
							<dt class="label-small muted">Eaten a day</dt>
							<dd class="value numeric">{whole(week.eaten)}</dd>
						</div>
						<div>
							<dt class="label-small muted">Burned a day</dt>
							<dd class="value numeric">{whole(week.burned)}</dd>
						</div>
						<div>
							<dt class="label-small muted">Difference</dt>
							<dd class="value numeric">{difference.value}</dd>
							<dd class="body-small muted">{difference.side}</dd>
						</div>
					{:else}
						<!-- Too few days with both for a mean: the days are counted out instead. -->
						<div>
							<dt class="label-small muted">Whole days</dt>
							<dd class="value numeric">{week.whole}</dd>
							<dd class="body-small muted">of {week.days.length}</dd>
						</div>
						<div>
							<dt class="label-small muted">Part-logged</dt>
							<dd class="value numeric">{week.part}</dd>
						</div>
						<div>
							<dt class="label-small muted">Nothing logged</dt>
							<dd class="value numeric">{week.days.length - week.whole - week.part}</dd>
						</div>
					{/if}
				</dl>

				<WeekBars
					{columns}
					colors={['var(--viz-accent)', 'var(--viz-muted)']}
					ticks={[
						{ value: 0, label: '' },
						{ value: scaleTop, label: whole(scaleTop) }
					]}
					bind:selected={pickedDay}
					height={128}
				/>
				<ul class="legend body-small">
					<li><span class="swatch"></span>Eaten</li>
					{#if week.part > 0}<li><span class="swatch part"></span>Eaten, part-logged</li>{/if}
					<li><span class="swatch line"></span>Burned, by the watch</li>
				</ul>

				{#if day && readout}
					<div class="readout" aria-live="polite">
						<div class="grow">
							<p class="body-medium"><strong>{weekdayDate(day.day)}</strong> · {readout.figures}</p>
							<p class="body-small muted">{readout.detail}</p>
						</div>
						<a class="btn text open" href={`/food?day=${day.day}`}>Open</a>
					</div>
				{/if}

				{#if shortfall}<p class="body-medium">{shortfall}</p>{/if}
				<p class="body-small muted">
					{note ?? ''} Today is left out: its food is unfinished and the watch is still counting it.
				</p>
			</section>

			<section class="card block" aria-label="Burned over {BALANCE_DAYS} days">
				<header>
					<h2 class="title-medium">Burned over {BALANCE_DAYS} days</h2>
					<p class="body-small muted">What the watch counted, {shortDate(month.from)} to {shortDate(month.to)}.</p>
				</header>
				{#if month.burned}
					<p class="stat">
						<span class="value numeric">{whole(month.burned.total)}</span>
						<span class="body-small muted">kcal a day · {burnedDetail(month.burned)}</span>
					</p>
				{/if}
				{#if targetLines.length > 0}
					<div class="lines">
						{#each targetLines as line (line)}
							<p class="body-medium">{line}</p>
						{/each}
					</div>
				{/if}
			</section>

			<section class="card block" aria-label="By kind of day">
				<header>
					<h2 class="title-medium">By kind of day</h2>
					<p class="body-small muted">
						The same {BALANCE_DAYS} days, by what was trained on each. What was eaten is over whole days only.
					</p>
				</header>
				<ul class="kinds">
					{#each month.kinds as row (row.kind)}
						<li>
							<p class="kind">
								<span class="title-small">{KIND_LABELS[row.kind]}</span>
								<span class="body-small muted numeric">{plural(row.days, 'day', 'days')}</span>
							</p>
							{#each kindLines(row) as line (line)}
								<p class="body-medium">{line}</p>
							{/each}
							{#if row.kind === 'lifting'}
								{#each liftingProteinLines(row, balance.goals.protein, balance.weight, units) as line (line)}
									<p class="body-medium">{line}</p>
								{/each}
							{/if}
						</li>
					{/each}
				</ul>
			</section>

			<section class="card block" aria-label="Against the scale">
				<header>
					<h2 class="title-medium">Against the scale</h2>
					<p class="body-small muted">
						What eaten less burned comes to between two weigh-ins, beside what the scale read.
					</p>
				</header>
				<div class="lines">
					{#each scaleLines(balance.scale, units, balance.today) as line (line)}
						<p class="body-medium">{line}</p>
					{/each}
				</div>
			</section>

			<p class="body-small muted rule">{PART_RULE}</p>
		{/if}
	{/if}
</main>

<style>
	.food {
		padding: calc(16px + var(--safe-top)) 16px 24px;
	}
	.top {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.block {
		display: grid;
		gap: 12px;
		margin-top: 16px;
		padding: 16px;
	}
	.block p,
	.block h2 {
		margin: 0;
	}
	.link {
		justify-self: start;
	}
	.stats {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 8px;
		margin: 0;
	}
	.stats div {
		display: grid;
		align-content: start;
		gap: 2px;
		min-width: 0;
	}
	.stats dd {
		margin: 0;
	}
	.value {
		font-size: 28px;
		line-height: 32px;
		font-weight: 700;
		font-variant-numeric: normal;
	}
	.stat {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 4px 8px;
	}
	.lines {
		display: grid;
		gap: 8px;
	}
	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 16px;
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
		background: var(--viz-accent);
		flex: none;
	}
	.swatch.part {
		background: var(--viz-muted);
	}
	/* The line the watch's count is drawn as, not a block: the legend shows the mark itself. */
	.swatch.line {
		width: 14px;
		height: 2px;
		border-radius: 1px;
		background: var(--on-surface);
	}
	.readout {
		display: flex;
		align-items: center;
		gap: 8px;
		padding-top: 8px;
		border-top: 1px solid var(--outline-variant);
	}
	.grow {
		display: grid;
		gap: 2px;
		flex: 1;
		min-width: 0;
	}
	.open {
		flex: none;
	}
	.kinds {
		display: grid;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.kinds li {
		display: grid;
		gap: 4px;
		padding: 12px 0;
		border-top: 1px solid var(--outline-variant);
	}
	.kinds li:last-child {
		padding-bottom: 0;
	}
	.kind {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
	}
	.rule {
		margin: 16px 4px 0;
	}
</style>
