<!--
	Food over time: the last seven days against the targets and against the
	athlete's own usual, a calendar of the days, the weight readings, the run of
	days at the protein target, and what gets eaten most.

	Everything here is counted from the log each time the page opens. A line
	states what the log shows; none of them says what to do about it.

	A part-logged day (see `core/food/whole-day.ts`) is drawn, in grey, and is
	left out of every average and count, which the page says where it does it.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { dayFromIso } from '#lib/core/days.ts';
	import {
		WEIGHT_RANGES,
		calorieSide,
		chartPoints,
		weightInRange,
		type CalendarMark,
		type WeightRange
	} from '#lib/core/food/trends.ts';
	import { send } from '#lib/food/client.ts';
	import { fieldNumber, plural, weightFromUnits, weightInUnits, weightText, weightUnit } from '#lib/food/format.ts';
	import {
		PART_RULE,
		againstTarget,
		calorieScaleTop,
		changeText,
		chartPointText,
		findingText,
		fullDate,
		goalText,
		markLegend,
		rangeLabel,
		runLength,
		shortDate,
		stretchText,
		weekdayDate,
		weekNote,
		weekdayLetter,
		weightNoteLines,
		whole
	} from '#lib/food/trends-format.ts';
	import FoodViews from '#lib/food/ui/FoodViews.svelte';
	import MonthCalendar from '#lib/food/ui/MonthCalendar.svelte';
	import type { CalendarMonth, FoodTrends } from '#lib/server/food-trends.ts';
	import { rangeTicks } from '#lib/today/format.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import NumberDialog from '#lib/ui/NumberDialog.svelte';
	import ServerNotice from '#lib/ui/ServerNotice.svelte';
	import TrendLine from '#lib/ui/TrendLine.svelte';
	import WeekBars from '#lib/ui/WeekBars.svelte';
	import { serverData } from '#lib/ui/server-data.svelte.ts';

	const source = serverData<FoodTrends>(
		() => '/api/food/trends',
		(answer) => answer.trends
	);
	const trends = $derived(source.data);
	const units = $derived(trends?.units ?? 'metric');
	const side = $derived(calorieSide(trends?.goals.direction ?? 'maintain'));
	const hasFood = $derived(trends !== null && trends.earliest !== null);
	const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

	// ---- The last seven days -------------------------------------------------------
	const week = $derived(trends?.week ?? null);
	let pickedDay = $state<number | null>(null);
	const day = $derived(week?.days[pickedDay ?? 6] ?? null);
	const scaleTop = $derived(
		week && trends ? calorieScaleTop(Math.max(...week.days.map((d) => d.kcal)), trends.goals.calories) : 500
	);
	const columns = $derived(
		(week?.days ?? []).map((d) => ({
			key: d.day,
			label: weekdayLetter(d.day),
			name: d.logged
				? `${fullDate(d.day)}: ${whole(d.kcal)} kcal, ${d.protein} g protein${d.part ? ', part-logged' : ''}`
				: `${fullDate(d.day)}: nothing logged`,
			// Two series, one of them empty on any day: a whole day's calories, or a part-logged day's.
			parts: d.part ? [0, d.kcal] : [d.kcal, 0]
		}))
	);
	const note = $derived(week ? weekNote(week) : null);

	// ---- The calendar -----------------------------------------------------------------
	// The month asked for is shown at once; its marks arrive when the server answers.
	let wanted = $state<string | null>(null);
	let fetched = $state<CalendarMonth | null>(null);
	let monthLoading = $state(false);
	let monthFailed = $state(false);
	let asking = 0;
	const month = $derived(wanted ?? trends?.month.month ?? '');
	const marks = $derived.by((): Record<string, CalendarMark> => {
		if (trends && month === trends.month.month) return trends.month.marks;
		return fetched?.month === month ? fetched.marks : {};
	});

	async function showMonth(next: string) {
		if (!trends) return;
		const mine = ++asking;
		wanted = next;
		monthFailed = false;
		if (next === trends.month.month) {
			monthLoading = false;
			return;
		}
		monthLoading = true;
		try {
			const response = await fetch(`/api/food/trends/month?month=${next}`, { signal: AbortSignal.timeout(8000) });
			const answer = (await response.json()) as { ok?: boolean; month?: CalendarMonth };
			// Only the month asked for last may show its answer.
			if (mine !== asking) return;
			if (answer.ok === true && answer.month) fetched = answer.month;
			else monthFailed = true;
		} catch {
			if (mine !== asking) return;
			monthFailed = true;
		}
		monthLoading = false;
	}

	// ---- Weight -------------------------------------------------------------------------
	let range = $state<WeightRange>(90);
	let pickedPoint = $state<number | null>(null);
	const latest = $derived(trends?.weights.at(-1) ?? null);
	const chart = $derived(chartPoints(trends ? weightInRange(trends.weights, trends.today, range) : []));
	const points = $derived(
		chart.points.map((p) => ({
			x: (dayFromIso(p.from) + dayFromIso(p.to)) / 2,
			y: weightInUnits(p.kg, units),
			name: chartPointText(p, units)
		}))
	);
	const picked = $derived(pickedPoint === null ? null : (chart.points[pickedPoint] ?? null));
	const change = $derived(trends ? (trends.weightChange.month ?? trends.weightChange.week) : null);
	const goal = $derived(trends && trends.weightGoalKg > 0 ? { value: weightInUnits(trends.weightGoalKg, units), label: 'Goal' } : undefined);
	const noteLines = $derived(weightNoteLines(trends?.weightNote ?? null, units));
	const against = $derived(latest && trends ? goalText(latest.kg, trends.weightGoalKg, units) : null);
	// The scale holds the goal as well as the readings, so its line is always on the chart (as in Vitto).
	const scale = $derived([...points.map((p) => p.y), ...(goal ? [goal.value] : [])]);

	function showRange(next: WeightRange) {
		range = next;
		pickedPoint = null;
	}

	let weightOpen = $state(false);
	let problem = $state<string | null>(null);
	async function logWeight(amount: number) {
		if (!trends) return;
		const sent = await send('PUT', '/api/food/weight', {
			day: trends.today,
			weightKg: weightFromUnits(amount, units),
			measuredAtMs: Date.now()
		});
		if (!sent.ok) {
			problem = sent.message;
			return;
		}
		problem = null;
		pickedPoint = null;
		await source.load();
	}

	// ---- The protein target, day by day -------------------------------------------------
	const run = $derived(trends?.protein ?? null);
	const todayMet = $derived(run?.last7[6]?.met ?? false);
	const todayProtein = $derived(week?.days[6]?.protein ?? 0);

	onMount(() => void source.load());
</script>

<svelte:head><title>Food trends · Trimodal</title></svelte:head>

<main class="page food">
	<div class="top">
		<h1 class="title-large">Food</h1>
		<a class="icon-btn" href="/settings/nutrition" aria-label="Nutrition plan"><Icon name="settings" /></a>
	</div>
	<FoodViews />

	<ServerNotice {source} />

	{#if trends && week}
		{#if !hasFood}
			<section class="card block">
				<h2 class="title-medium">No food logged yet</h2>
				<p class="body-medium muted">
					Once meals are logged, this page shows the last seven days against the targets, a calendar of the days, the
					run of days at the protein target, and what gets eaten most.
				</p>
				<a class="btn filled add" href="/food/add"><Icon name="add" size={20} />Add food</a>
			</section>
		{:else}
			<section class="card block" aria-label="The last 7 days">
				<header>
					<h2 class="title-medium">Last 7 days</h2>
					<p class="body-small muted">{shortDate(week.from)} to {shortDate(week.to)}</p>
				</header>

				{#if week.loggedDays === 0}
					<p class="body-medium muted">Nothing is logged in the last 7 days.</p>
				{:else}
					<dl class="stats">
						{#if week.avgCalories !== null && week.avgProtein !== null}
							<div>
								<dt class="label-small muted">Calories a day</dt>
								<dd class="value numeric">{whole(week.avgCalories)}</dd>
								<dd class="body-small muted">{againstTarget(week.avgCalories, trends.goals.calories) ?? 'no target set'}</dd>
							</div>
							<div>
								<dt class="label-small muted">Protein a day</dt>
								<dd class="value numeric">{week.avgProtein}<span class="unit">&nbsp;g</span></dd>
								<dd class="body-small muted">{againstTarget(week.avgProtein, trends.goals.protein, ' g') ?? 'no target set'}</dd>
							</div>
							<div>
								<dt class="label-small muted">Whole days</dt>
								<dd class="value numeric">{week.wholeDays}</dd>
								<dd class="body-small muted">of 7</dd>
							</div>
						{:else}
							<!-- Too few whole days for an average: the seven days are counted out instead. -->
							<div>
								<dt class="label-small muted">Whole days</dt>
								<dd class="value numeric">{week.wholeDays}</dd>
								<dd class="body-small muted">of 7</dd>
							</div>
							<div>
								<dt class="label-small muted">Part-logged</dt>
								<dd class="value numeric">{week.loggedDays - week.wholeDays}</dd>
							</div>
							<div>
								<dt class="label-small muted">Nothing logged</dt>
								<dd class="value numeric">{7 - week.loggedDays}</dd>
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
						mark={trends.goals.calories > 0 ? { value: trends.goals.calories, label: whole(trends.goals.calories) } : undefined}
						bind:selected={pickedDay}
						height={112}
					/>

					{#if day}
						<div class="readout" aria-live="polite">
							<p class="body-medium grow">
								<strong>{weekdayDate(day.day)}</strong>
								{#if day.logged}
									· {whole(day.kcal)} kcal · {day.protein} g protein · {plural(day.meals, 'meal', 'meals')}{day.part
										? ' · part-logged'
										: ''}
								{:else}
									· nothing logged
								{/if}
							</p>
							<a class="btn text open" href={day.day === trends.today ? '/food' : `/food?day=${day.day}`}>Open</a>
						</div>
					{/if}
					<p class="body-small muted">
						Calories by day{#if trends.goals.calories > 0}; the dashed line is the {whole(trends.goals.calories)} kcal target{/if}.
						{note ?? ''}
					</p>
				{/if}

				{#if trends.findings.length > 0}
					<ul class="findings body-medium">
						{#each trends.findings as finding (finding.kind)}
							<li>{findingText(finding, units)}</li>
						{/each}
					</ul>
				{/if}
			</section>

			<section class="card block" aria-label="Calendar">
				<header>
					<h2 class="title-medium">Calendar</h2>
					<p class="body-small muted">
						{#if trends.goals.calories > 0}
							Each whole day against the calorie target as it is now, {whole(trends.goals.calories)} kcal.
						{:else}
							No calorie target is set, so a day is marked when food was logged on it.
						{/if}
					</p>
				</header>
				<MonthCalendar
					{month}
					{marks}
					today={trends.today}
					weekStart={trends.weekStart}
					earliest={trends.earliest}
					{side}
					loading={monthLoading}
					onmonth={(next) => void showMonth(next)}
				/>
				{#if monthFailed}
					<p class="body-small error-text" role="alert">Can't reach the server, so that month's days could not be loaded.</p>
				{/if}
				<ul class="legend body-small">
					{#each markLegend(side, trends.goals.calories > 0) as entry (entry.mark)}
						<li><span class="mark {entry.mark}"></span>{entry.label}</li>
					{/each}
					<li class="muted">No mark: nothing logged</li>
				</ul>
				<p class="body-small muted">{PART_RULE}</p>
			</section>
		{/if}

		<section class="card block" aria-label="Weight">
			<header class="with-action">
				<div>
					<h2 class="title-medium">Weight</h2>
					<p class="body-small muted">The last reading of each day, typed here or from the scale.</p>
				</div>
				<button class="btn tonal" type="button" onclick={() => (weightOpen = true)}>Log weight</button>
			</header>
			{#if problem}<p class="body-small error-text" role="alert">{problem}</p>{/if}

			{#if latest}
				<p class="stat" aria-live="polite">
					{#if picked}
						<span class="value numeric">{weightInUnits(picked.kg, units).toFixed(1)}</span>
						<span class="body-small muted">
							{weightUnit(units)} ·
							{picked.readings === 1
								? shortDate(picked.from)
								: `mean of ${picked.readings} readings, ${shortDate(picked.from)} to ${shortDate(picked.to)}`}
						</span>
					{:else}
						<span class="value numeric">{weightInUnits(latest.kg, units).toFixed(1)}</span>
						<span class="body-small muted">{weightUnit(units)} · latest, {shortDate(latest.day)}</span>
					{/if}
				</p>
				{#if change || against}
					<div class="lines">
						{#if change}<p class="body-medium">{capital(changeText(change, units))}</p>{/if}
						{#if against}<p class="body-medium">{capital(against)}</p>{/if}
					</div>
				{/if}

				<div class="ranges" role="group" aria-label="How far back">
					{#each WEIGHT_RANGES as option (option)}
						<button
							class="range label-large"
							class:on={range === option}
							type="button"
							aria-pressed={range === option}
							onclick={() => showRange(option)}
						>
							{rangeLabel(option)}
						</button>
					{/each}
				</div>

				{#if points.length > 1}
					<TrendLine {points} ticks={rangeTicks(scale)} mark={goal} bind:selected={pickedPoint} height={120} />
					<p class="body-small muted">
						{plural(chart.points.reduce((n, p) => n + p.readings, 0), 'reading', 'readings')}
						{range === 0 ? 'on record' : `in the last ${range} days`}.
						{stretchText(chart.stretchDays) ?? ''}
					</p>
				{:else if points.length === 1}
					<p class="body-medium muted">
						One reading {range === 0 ? 'on record' : `in the last ${range} days`} ({shortDate(chart.points[0].from)}), so there
						is no line to draw yet.
					</p>
				{:else}
					<p class="body-medium muted">No readings in the last {range} days. The latest is {weightText(latest.kg, units)}, on {shortDate(latest.day)}.</p>
				{/if}

				{#each noteLines as line (line)}
					<p class="body-medium">{line}</p>
				{/each}
			{:else}
				<p class="body-medium muted">No weight is logged yet.</p>
			{/if}
		</section>

		{#if hasFood && run}
			<section class="card block" aria-label="Protein target">
				<header>
					<h2 class="title-medium">Protein target</h2>
					<p class="body-small muted">
						{#if trends.goals.protein > 0}
							Days in a row at or over {trends.goals.protein} g.
						{:else}
							No protein target is set.
						{/if}
					</p>
				</header>
				{#if trends.goals.protein > 0}
					<p class="stat">
						<span class="value numeric">{run.current}</span>
						<span class="body-small muted">{run.current === 1 ? 'day' : 'days'} in a row</span>
					</p>
					{#if !todayMet}
						<p class="body-medium">
							{run.current > 0 ? 'Counted through yesterday. ' : ''}Today is at {todayProtein} g of {trends.goals.protein} g.
						</p>
					{/if}
					<ol class="dots" aria-label="The last 7 days">
						{#each run.last7 as slot (slot.day)}
							<li class:today={slot.day === trends.today}>
								<span class="dot" class:met={slot.met}>{#if slot.met}<Icon name="check" size={14} />{/if}</span>
								<span class="label-small muted" aria-hidden="true">{weekdayLetter(slot.day)}</span>
								<span class="visually-hidden">{fullDate(slot.day)}: {slot.met ? 'met' : 'not met'}</span>
							</li>
						{/each}
					</ol>
					<p class="body-small muted">
						{#if run.longest === 0}
							The target has not been met on any day yet.
						{:else if run.longest === run.current}
							This is the longest run on record.
						{:else}
							The longest run on record is {runLength(run.longest)}.
						{/if}
					</p>
				{:else}
					<a class="btn text plan" href="/settings/nutrition">Nutrition plan</a>
				{/if}
			</section>

			<section class="card block" aria-label="What gets eaten">
				<header>
					<h2 class="title-medium">What gets eaten</h2>
					<p class="body-small muted">The last {trends.patternDays} days.</p>
				</header>
				{#if trends.patterns.meals === 0}
					<p class="body-medium muted">Nothing is logged in the last {trends.patternDays} days.</p>
				{:else}
					<p class="stat">
						<span class="value numeric">{trends.patterns.mealsPerDay.toFixed(1)}</span>
						<span class="body-small muted">
							meals on a day with food logged · {plural(trends.patterns.daysLogged, 'day', 'days')} logged
						</span>
					</p>
					<ol class="foods">
						{#each trends.patterns.top as food (food.name)}
							<li>
								<span class="body-medium clip">{food.name}</span>
								<span class="body-small muted numeric">{plural(food.times, 'time', 'times')}</span>
							</li>
						{/each}
					</ol>
				{/if}
			</section>
		{/if}
	{/if}
</main>

{#if trends}
	<NumberDialog
		bind:open={weightOpen}
		title="Weight today"
		unit={weightUnit(units)}
		value={latest ? Number(fieldNumber(weightInUnits(latest.kg, units))) : 0}
		min={1}
		max={units === 'imperial' ? 1100 : 499}
		decimal
		onset={(amount) => void logWeight(amount)}
	/>
{/if}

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
	.with-action {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
	}
	.add {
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
	.unit {
		font-size: 16px;
		font-weight: 600;
		/* The smaller letter must not make its line taller than the two beside it. */
		line-height: 0;
	}
	.lines {
		display: grid;
		gap: 2px;
	}
	.stat {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: 4px 8px;
	}
	.readout {
		display: flex;
		align-items: center;
		gap: 8px;
		padding-top: 4px;
		border-top: 1px solid var(--outline-variant);
	}
	.grow {
		flex: 1;
		min-width: 0;
	}
	.open {
		flex: none;
	}
	.findings {
		display: grid;
		gap: 8px;
		margin: 0;
		padding: 12px 0 0 18px;
		border-top: 1px solid var(--outline-variant);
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
	.mark {
		box-sizing: border-box;
		width: 9px;
		height: 9px;
		border-radius: 50%;
		border: 2px solid var(--viz-accent);
		flex: none;
	}
	.mark.met,
	.mark.logged {
		background: var(--viz-accent);
	}
	/* A bar, not a circle, and grey: a part-logged day is not on either side of the target. */
	.mark.part {
		height: 3px;
		border: 0;
		border-radius: 2px;
		background: var(--outline);
	}
	.ranges {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		gap: 4px;
		padding: 4px;
		border-radius: 999px;
		background: var(--surface-container);
	}
	.range {
		min-height: 36px;
		border-radius: 999px;
		color: var(--on-surface-variant);
	}
	.range.on {
		background: var(--surface-container-lowest);
		color: var(--on-surface);
		font-weight: 700;
		box-shadow: 0 1px 2px rgb(0 0 0 / 0.12);
	}
	.dots {
		display: grid;
		grid-template-columns: repeat(7, 1fr);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.dots li {
		display: grid;
		justify-items: center;
		gap: 4px;
	}
	.dot {
		box-sizing: border-box;
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border-radius: 50%;
		border: 2px solid var(--outline-variant);
		color: var(--surface-container-lowest);
	}
	.dot.met {
		border-color: var(--viz-accent);
		background: var(--viz-accent);
	}
	.dots .today .dot:not(.met) {
		border-color: var(--outline);
		border-style: dashed;
	}
	.dots .today .label-small {
		color: var(--on-surface);
		font-weight: 700;
	}
	.plan {
		justify-self: start;
	}
	.foods {
		display: grid;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.foods li {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
		padding: 8px 0;
		border-top: 1px solid var(--outline-variant);
	}
	.clip {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
