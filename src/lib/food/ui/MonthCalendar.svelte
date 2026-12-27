<!--
	One month of days. A day with food logged carries a mark: filled when it
	was on the side of the calorie target that meets it, a ring when it was on
	the other, a short grey bar when it is part-logged and so on neither. The
	three differ in shape, not only in colour, and every day says which it is to
	a screen reader. Each day is a link to that day.
-->
<script lang="ts">
	import type { CalendarMark, CalorieSide } from '#lib/core/food/trends.ts';
	import { fullDate, markName, monthGrid, monthOf, monthTitle, shiftMonth, weekdayHeads } from '#lib/food/trends-format.ts';
	import Icon from '#lib/ui/Icon.svelte';

	let {
		month,
		marks,
		today,
		weekStart,
		earliest,
		side,
		loading = false,
		onmonth
	}: {
		/** `YYYY-MM`. */
		month: string;
		marks: Record<string, CalendarMark>;
		today: string;
		/** ISO weekday the rows start on, Monday = 1. */
		weekStart: number;
		/** The first day with food logged: there is nothing to page back to before its month. */
		earliest: string | null;
		side: CalorieSide;
		/** The marks shown are the last month's while this one is fetched. */
		loading?: boolean;
		onmonth: (month: string) => void;
	} = $props();

	const cells = $derived(monthGrid(month, weekStart));
	const heads = $derived(weekdayHeads(weekStart));
	const canGoBack = $derived(earliest !== null && month > monthOf(earliest));
	const canGoOn = $derived(month < monthOf(today));
</script>

<div class="calendar">
	<div class="head">
		<button class="icon-btn" type="button" aria-label="Previous month" disabled={!canGoBack} onclick={() => onmonth(shiftMonth(month, -1))}>
			<Icon name="chevron-left" />
		</button>
		<h3 class="title-small" aria-live="polite">{monthTitle(month)}</h3>
		<button class="icon-btn" type="button" aria-label="Next month" disabled={!canGoOn} onclick={() => onmonth(shiftMonth(month, 1))}>
			<Icon name="chevron-right" />
		</button>
	</div>
	<div class="grid" class:loading role="group" aria-label={monthTitle(month)}>
		{#each heads as head (head.name)}
			<span class="label-small muted weekday" aria-hidden="true">{head.letter}</span>
		{/each}
		{#each cells as day, i (day ?? `blank-${i}`)}
			{#if day === null}
				<span></span>
			{:else if day > today}
				<span class="day ahead" aria-hidden="true"><span class="body-medium numeric">{Number(day.slice(8))}</span><span class="mark"></span></span>
			{:else}
				<a
					class="day"
					class:today={day === today}
					href={day === today ? '/food' : `/food?day=${day}`}
					aria-label={`${fullDate(day)}: ${markName(marks[day] ?? null, side)}`}
				>
					<span class="body-medium numeric">{Number(day.slice(8))}</span>
					<span class="mark {marks[day] ?? ''}"></span>
				</a>
			{/if}
		{/each}
	</div>
</div>

<style>
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin: 0 -8px;
	}
	.head h3 {
		margin: 0;
	}
	.icon-btn:disabled {
		opacity: 0.3;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(7, 1fr);
		row-gap: 2px;
		transition: opacity 0.15s;
	}
	.grid.loading {
		opacity: 0.45;
	}
	.weekday {
		text-align: center;
		padding-bottom: 4px;
	}
	.day {
		display: grid;
		justify-items: center;
		align-content: center;
		gap: 3px;
		min-height: var(--touch);
		border-radius: 12px;
		border: 1px solid transparent;
		color: var(--on-surface);
		text-decoration: none;
	}
	.day.today {
		border-color: var(--outline);
		font-weight: 700;
	}
	.day.ahead {
		color: var(--on-surface-variant);
		opacity: 0.4;
	}
	a.day:active {
		background: var(--surface-container-highest);
	}
	.mark {
		box-sizing: border-box;
		width: 9px;
		height: 9px;
		border-radius: 50%;
		border: 2px solid transparent;
	}
	.mark.met,
	.mark.logged {
		background: var(--viz-accent);
		border-color: var(--viz-accent);
	}
	.mark.missed {
		border-color: var(--viz-accent);
	}
	.mark.part {
		height: 3px;
		/* Centred in the space a circle takes, so the row of marks stays level. */
		margin: 3px 0;
		border: 0;
		border-radius: 2px;
		background: var(--outline);
	}
</style>
