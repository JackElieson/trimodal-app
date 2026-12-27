<!--
	Food, one day at a time: what was eaten against the targets, water, weight,
	what can be logged again in a tap, and the meals themselves.
-->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { isIsoDay } from '#lib/core/days.ts';
	import type { UnitSystem } from '#lib/core/enums.ts';
	import type { Favorite, Meal } from '#lib/core/food/meal.ts';
	import { draftOf, parseWhole } from '#lib/core/food/meal-edit.ts';
	import { photoUrl } from '#lib/core/food/photo.ts';
	import { shareOfTarget } from '#lib/core/food/plan.ts';
	import type { DayReading, Logged } from '#lib/core/food/whole-day.ts';
	import { MAX_WATER_ML, WATER_TOO_MUCH } from '#lib/core/food/wire.ts';
	import { send, setPendingMeal } from '#lib/food/client.ts';
	import {
		REFERENCE,
		WATER_QUICK,
		calorieStatus,
		clockText,
		dayCell,
		dayHeading,
		dayPhrase,
		fieldNumber,
		loggedLine,
		plural,
		proteinStatus,
		referenceText,
		shiftIsoDay,
		waterFromUnits,
		waterInUnits,
		waterText,
		waterUnit,
		weekHolding,
		weightFromUnits,
		weightInUnits,
		weightText,
		weightUnit
	} from '#lib/food/format.ts';
	import FoodViews from '#lib/food/ui/FoodViews.svelte';
	import Meter from '#lib/food/ui/Meter.svelte';
	import Ring from '#lib/food/ui/Ring.svelte';
	import { newId } from '#lib/logger/store.svelte.ts';
	import type { FoodDay } from '#lib/server/food.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import NumberDialog from '#lib/ui/NumberDialog.svelte';
	import ServerNotice from '#lib/ui/ServerNotice.svelte';
	import Sheet from '#lib/ui/Sheet.svelte';
	import { serverData } from '#lib/ui/server-data.svelte.ts';

	interface Answer {
		today: string;
		units: UnitSystem;
		weekStart: number;
		day: FoodDay;
		/** How the day is read: holding all that was eaten, or part. Null when it has no food. */
		logged: DayReading | null;
		favorites: Favorite[];
		recents: Meal[];
		/** The file names of the photos kept with this day's meals, by meal id. */
		photos: Record<string, string>;
	}

	// The day on screen is in the address, so coming back from a meal lands on it.
	const asked = $derived(page.url.searchParams.get('day'));
	const source = serverData<Answer>(
		() => (isIsoDay(asked) ? `/api/food/day?day=${asked}` : '/api/food/day'),
		(answer) => answer
	);
	const data = $derived(source.data);
	$effect(() => {
		void asked;
		void source.load();
	});

	const units = $derived(data?.units ?? 'metric');
	const day = $derived(data?.day ?? null);
	const today = $derived(data?.today ?? '');
	const isToday = $derived(day !== null && day.day === today);
	const targets = $derived(day?.plan.targets ?? null);
	const week = $derived(day && data ? weekHolding(day.day, data.weekStart) : []);

	function show(next: string) {
		if (!data || next > data.today) return;
		void goto(next === data.today ? '/food' : `/food?day=${next}`, { replace: true, reset: false });
	}

	// ---- Writes -----------------------------------------------------------------
	let problem = $state<string | null>(null);
	let busy = $state(false);

	async function write(run: () => ReturnType<typeof send>): Promise<boolean> {
		if (busy) return false;
		busy = true;
		problem = null;
		const sent = await run();
		busy = false;
		if (!sent.ok) {
			problem = sent.message;
			return false;
		}
		await source.load();
		return true;
	}

	// ---- Whether the day is all there ---------------------------------------------
	const reading = $derived(data?.logged ?? null);
	const readingLine = $derived(reading ? loggedLine(reading) : null);
	const sayLogged = (logged: Logged | null) => write(() => send('PUT', '/api/food/day/logged', { day: day!.day, logged }));

	// ---- Water ------------------------------------------------------------------
	let waterOpen = $state(false);
	let waterAsTotal = $state(false);
	let waterTyped = $state('');
	let waterError = $state<string | null>(null);

	const addWater = (amount: number, total = false) =>
		write(() =>
			send('POST', '/api/food/water', {
				id: newId(),
				day: day!.day,
				loggedAtMs: Date.now(),
				ml: waterFromUnits(amount, units),
				total
			})
		);

	async function submitWater() {
		const amount = parseWhole(waterTyped);
		if (waterTyped.trim() === '' || (amount === 0 && !(waterAsTotal && /^0+$/.test(waterTyped.trim())))) {
			waterError = `Enter an amount in ${waterUnit(units)}.`;
			return;
		}
		if (waterFromUnits(amount, units) > MAX_WATER_ML) {
			waterError = WATER_TOO_MUCH;
			return;
		}
		waterError = null;
		if (await addWater(amount, waterAsTotal)) {
			waterTyped = '';
			waterOpen = false;
		}
	}

	// ---- Weight -----------------------------------------------------------------
	let weightOpen = $state(false);
	const weightStart = $derived(day?.weight ?? day?.lastWeight ?? null);

	const setWeight = (amount: number) =>
		write(() =>
			send('PUT', '/api/food/weight', { day: day!.day, weightKg: weightFromUnits(amount, units), measuredAtMs: Date.now() })
		);

	// ---- Logging again ----------------------------------------------------------
	const RAILS_KEY = 'trimodal.food.rails';
	let railsOpen = $state(typeof localStorage !== 'undefined' && localStorage.getItem(RAILS_KEY) === 'open');
	function toggleRails() {
		railsOpen = !railsOpen;
		try {
			localStorage.setItem(RAILS_KEY, railsOpen ? 'open' : 'closed');
		} catch {
			// Remembering this is a nicety.
		}
	}

	function logAgain(food: Favorite | Meal) {
		if (!day) return;
		setPendingMeal({ day: day.day, draft: draftOf({ ...food, origin: 'relog' }) });
		void goto('/food/review');
	}

	const addHref = $derived(day ? `/food/add?day=${day.day}` : '/food/add');
</script>

<svelte:head><title>Food · Trimodal</title></svelte:head>

<main class="page food">
	<div class="top">
		<h1 class="title-large">Food</h1>
		<a class="icon-btn" href="/settings/nutrition" aria-label="Nutrition plan"><Icon name="settings" /></a>
	</div>
	<FoodViews />

	<ServerNotice {source} />

	{#if data && day && targets}
		<div class="dayrow">
			<button class="icon-btn" type="button" aria-label="Previous day" onclick={() => show(shiftIsoDay(day.day, -1))}>
				<Icon name="chevron-left" />
			</button>
			<label class="when">
				<span class="title-medium">{dayHeading(day.day, today)}</span>
				<input
					class="pick"
					type="date"
					aria-label="Go to a day"
					value={day.day}
					max={today}
					onclick={(e) => e.currentTarget.showPicker?.()}
					onchange={(e) => isIsoDay(e.currentTarget.value) && show(e.currentTarget.value)}
				/>
			</label>
			<button class="icon-btn" type="button" aria-label="Next day" disabled={isToday} onclick={() => show(shiftIsoDay(day.day, 1))}>
				<Icon name="chevron-right" />
			</button>
		</div>

		<div class="week" role="group" aria-label="Days of this week">
			{#each week as d (d)}
				{@const cell = dayCell(d)}
				<button
					class="cell"
					class:on={d === day.day}
					class:today={d === today}
					type="button"
					disabled={d > today}
					aria-label={cell.name}
					aria-pressed={d === day.day}
					onclick={() => show(d)}
				>
					<span class="label-small">{cell.letter}</span>
					<span class="title-small numeric">{cell.date}</span>
				</button>
			{/each}
		</div>
		{#if !isToday}
			<button class="btn text back-today" type="button" onclick={() => show(today)}>Back to today</button>
		{/if}

		{#if problem}
			<p class="problem body-medium" role="alert"><Icon name="warning" size={20} /><span>{problem}</span></p>
		{/if}

		<section class="card block" aria-label="Against the targets">
			<div class="rings">
				<Ring label="Calories" value={day.totals.kcal} target={targets.calories} />
				<Ring label="Protein" value={day.totals.protein} target={targets.protein} unit="g" />
				<Ring label="Carbs" value={day.totals.carbs} target={targets.carbs} unit="g" />
				<Ring label="Fat" value={day.totals.fat} target={targets.fat} unit="g" />
			</div>
			<p class="body-medium status">
				<span>{calorieStatus(day.totals.kcal, targets.calories)}</span>
				<span class="muted">Protein: {proteinStatus(day.totals.protein, targets.protein).toLowerCase()}</span>
			</p>
			{#if readingLine}
				<div class="reading" role="group" aria-label="How this day is read">
					<p class="body-small muted">{readingLine.text}</p>
					<button class="btn text" type="button" disabled={busy} onclick={() => void sayLogged(readingLine.says)}>
						{readingLine.action}
					</button>
				</div>
			{/if}
		</section>

		<section class="card block water" aria-label="Water">
			<button class="waterline" type="button" onclick={() => (waterOpen = true)}>
				<span class="title-small">Water</span>
				<span class="body-medium numeric">{waterText(day.totals.waterMl, targets.waterMl, units)}</span>
			</button>
			<div class="quick">
				{#each WATER_QUICK[units].card as amount (amount)}
					<button class="pill label-large" type="button" disabled={busy} onclick={() => void addWater(amount)}>
						+{amount}<span class="visually-hidden"> {waterUnit(units)} of water</span>
					</button>
				{/each}
			</div>
			<div class="wide"><Meter share={shareOfTarget(day.totals.waterMl, targets.waterMl)} /></div>
		</section>

		<section class="card list" aria-label="Weight">
			<button class="row-btn item" type="button" onclick={() => (weightOpen = true)}>
				<span class="grow">
					<span class="title-small">Weight</span>
					<span class="body-small muted">
						{#if day.weight}
							{weightText(day.weight.weightKg, units)}{day.weight.typed ? '' : ', from the scale'}
						{:else if day.lastWeight}
							None for this day. Last: {weightText(day.lastWeight.weightKg, units)}, {dayPhrase(day.lastWeight.day, today)}
						{:else}
							None logged yet
						{/if}
					</span>
				</span>
				<span class="label-large act">{day.weight?.typed ? 'Change' : 'Log'}</span>
			</button>
		</section>

		{#if data.favorites.length > 0 || data.recents.length > 0}
			<section class="again">
				<button class="again-head" type="button" aria-expanded={railsOpen} onclick={toggleRails}>
					<span class="section-label">Log again</span>
					<span class="body-small muted">
						{[
							data.favorites.length > 0 ? plural(data.favorites.length, 'favourite', 'favourites') : null,
							data.recents.length > 0 ? `${data.recents.length} recent` : null
						]
							.filter(Boolean)
							.join(' · ')}
					</span>
					<span class="muted"><Icon name={railsOpen ? 'chevron-up' : 'chevron-down'} size={20} /></span>
				</button>
				{#if railsOpen}
					{#each [{ title: 'Favourites', foods: data.favorites }, { title: 'Recent', foods: data.recents }] as rail (rail.title)}
						{#if rail.foods.length > 0}
							<h3 class="body-small muted rail-title">{rail.title}</h3>
							<div class="rail">
								{#each rail.foods as food (food.id)}
									<button class="chip card" type="button" onclick={() => logAgain(food)}>
										<span class="title-small chip-name">{food.name}</span>
										<span class="body-small muted numeric">{food.kcal} kcal · {food.protein} g protein</span>
									</button>
								{/each}
							</div>
						{/if}
					{/each}
				{/if}
			</section>
		{/if}

		<div class="meals-head">
			<h2 class="section-label">{isToday ? "Today's meals" : 'Meals'}</h2>
			<span class="body-small muted">{day.meals.length} logged</span>
		</div>
		{#if day.meals.length > 0}
			<div class="card list">
				{#each day.meals as meal (meal.id)}
					<a class="row-btn item" href="/food/meal/{meal.id}">
						{#if data.photos[meal.id]}
							<img class="thumb" src={photoUrl(data.photos[meal.id])} alt="" loading="lazy" />
						{/if}
						<span class="grow">
							<span class="title-small clip">{meal.name}</span>
							<span class="body-small muted numeric">{clockText(meal.loggedAtMs)} · {meal.kcal} kcal</span>
						</span>
						<span class="protein">
							<span class="title-small numeric">{meal.protein} g</span>
							<span class="label-small muted">protein</span>
						</span>
						<span class="muted"><Icon name="chevron-right" size={20} /></span>
					</a>
				{/each}
			</div>
		{:else}
			<p class="card empty body-medium muted">Nothing logged for this day.</p>
		{/if}
		<a class="btn filled wide tall add" href={addHref}><Icon name="add" size={20} />Add food</a>

		<h2 class="section-label other-head">Other nutrients</h2>
		<section class="card block" aria-label="Other nutrients">
			{#each REFERENCE as ref (ref.key)}
				{@const value = day.totals[ref.key]}
				<div class="ref">
					<span class="title-small">{ref.label}</span>
					<span class="body-small muted numeric">
						{value} of {ref.amount} {ref.unit} · {referenceText(value, ref.amount, ref.kind)}
					</span>
					<div class="wide"><Meter share={value / ref.amount} /></div>
				</div>
			{/each}
			<p class="body-small muted">
				Everyday reference amounts, the same for everyone: fiber is one to reach, the other three are ones to stay under.
			</p>
		</section>
	{/if}
</main>

{#if day && targets}
	<Sheet bind:open={waterOpen} label="Log water" onclose={() => ((waterError = null), (waterTyped = ''))}>
		<div class="sheet-body">
			<h2 class="title-medium">Water</h2>
			<p class="body-medium muted numeric">{waterText(day.totals.waterMl, targets.waterMl, units)} logged</p>
			<div class="tiles">
				{#each WATER_QUICK[units].sheet as amount (amount)}
					<button class="tile card" type="button" disabled={busy} onclick={() => void addWater(amount)}>
						<span class="title-medium numeric">+{amount}</span><span class="body-small muted">{waterUnit(units)}</span>
					</button>
				{/each}
			</div>
			<form
				class="typed"
				onsubmit={(e) => {
					e.preventDefault();
					void submitWater();
				}}
			>
				<div class="mode">
					<label class="section-label" for="water-amount">{waterAsTotal ? "The day's total" : 'Another amount'}</label>
					<button class="btn text" type="button" onclick={() => ((waterAsTotal = !waterAsTotal), (waterError = null))}>
						{waterAsTotal ? 'Add an amount instead' : 'Set the total instead'}
					</button>
				</div>
				<div class="with-unit">
					<input id="water-amount" class="field numeric" inputmode="numeric" pattern="[0-9]*" placeholder="0" bind:value={waterTyped} />
					<span class="muted">{waterUnit(units)}</span>
				</div>
				{#if waterError}<p class="body-small error-text" role="alert">{waterError}</p>{/if}
				<button class="btn filled wide" type="submit" disabled={busy}>{waterAsTotal ? 'Set total' : 'Add'}</button>
			</form>
			{#if day.drinks.length > 0}
				<h3 class="section-label drinks-head">Logged</h3>
				<ul class="drinks">
					{#each day.drinks as drink (drink.id)}
						<li>
							<span class="body-medium numeric grow">{waterInUnits(drink.ml, units)} {waterUnit(units)} · {clockText(drink.loggedAtMs)}</span>
							<button
								class="btn text danger"
								type="button"
								disabled={busy}
								onclick={() => void write(() => send('DELETE', `/api/food/water/${drink.id}`))}
							>
								Remove
							</button>
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	</Sheet>

	<NumberDialog
		bind:open={weightOpen}
		title={isToday ? 'Weight today' : `Weight, ${dayPhrase(day.day, today)}`}
		unit={weightUnit(units)}
		value={weightStart ? Number(fieldNumber(weightInUnits(weightStart.weightKg, units))) : 0}
		min={1}
		max={units === 'imperial' ? 1100 : 499}
		decimal
		onset={(amount) => void setWeight(amount)}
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
	.dayrow {
		display: flex;
		align-items: center;
		margin: 8px -8px 0;
	}
	.when {
		flex: 1;
		min-width: 0;
		text-align: center;
		cursor: pointer;
		position: relative;
	}
	/* The heading is the control: the date field lies over it, unseen, so a tap opens the calendar. */
	.pick {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		opacity: 0;
		cursor: pointer;
	}
	.week {
		display: grid;
		grid-template-columns: repeat(7, 1fr);
		gap: 4px;
		margin-top: 4px;
	}
	.cell {
		display: grid;
		justify-items: center;
		gap: 2px;
		padding: 6px 0;
		border-radius: 12px;
		color: var(--on-surface-variant);
		border: 1px solid transparent;
	}
	.cell.today {
		border-color: var(--outline-variant);
	}
	.cell.on {
		background: var(--secondary-container);
		color: var(--on-secondary-container);
	}
	.cell:disabled {
		opacity: 0.4;
	}
	.back-today {
		display: flex;
		margin: 4px auto 0;
	}
	.problem {
		display: flex;
		align-items: center;
		gap: 12px;
		margin-top: 12px;
		padding: 12px 16px;
		border-radius: var(--radius);
		background: var(--error-container, var(--secondary-container));
		color: var(--on-error-container, var(--on-secondary-container));
	}
	.block {
		display: grid;
		gap: 12px;
		margin-top: 12px;
		padding: 16px;
	}
	.rings {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		gap: 4px;
	}
	.status {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 4px 12px;
		padding-top: 12px;
		border-top: 1px solid var(--outline-variant);
	}
	.reading {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0 12px;
		/* The button's own height is the row's; its text sits on the card's edge. */
		margin: -8px -12px -12px 0;
	}
	.reading p {
		flex: 1 1 180px;
		margin: 0;
	}
	.water {
		grid-template-columns: 1fr auto;
		align-items: center;
	}
	.waterline {
		display: grid;
		text-align: left;
		min-height: var(--touch);
		align-content: center;
	}
	.quick {
		display: flex;
		gap: 8px;
	}
	.pill {
		min-width: 56px;
		min-height: var(--touch);
		padding: 0 14px;
		border-radius: 22px;
		background: var(--secondary-container);
		color: var(--on-secondary-container);
	}
	.pill:disabled,
	.tile:disabled {
		opacity: 0.5;
	}
	.wide {
		grid-column: 1 / -1;
	}
	.list {
		margin-top: 12px;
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
	.thumb {
		width: 44px;
		height: 44px;
		flex: none;
		object-fit: cover;
		border-radius: 10px;
		background: var(--surface-container-high);
	}
	.act {
		color: var(--primary);
	}
	.protein {
		display: grid;
		justify-items: end;
	}
	.again {
		margin-top: 16px;
	}
	.again-head {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		min-height: var(--touch);
		padding: 0 4px;
		text-align: left;
	}
	.again-head .body-small {
		flex: 1;
	}
	.rail-title {
		margin: 4px 4px 6px;
	}
	.rail {
		display: flex;
		gap: 8px;
		overflow-x: auto;
		padding-bottom: 8px;
		scrollbar-width: none;
	}
	.chip {
		flex: none;
		display: grid;
		align-content: space-between;
		gap: 6px;
		width: 148px;
		min-height: 76px;
		padding: 10px 12px;
		text-align: left;
	}
	.chip-name {
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.meals-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		margin: 20px 4px 0;
	}
	.empty {
		margin-top: 12px;
		padding: 20px 16px;
	}
	.add {
		margin-top: 12px;
	}
	.other-head {
		margin: 24px 4px 0;
	}
	.ref {
		display: grid;
		grid-template-columns: 1fr auto;
		align-items: baseline;
		gap: 6px 12px;
	}
	.sheet-body {
		display: grid;
		gap: 12px;
		padding: 8px 16px calc(16px + var(--safe-bottom));
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 8px;
	}
	.tile {
		display: grid;
		justify-items: center;
		padding: 12px 0;
		background: var(--secondary-container);
		color: var(--on-secondary-container);
	}
	.typed {
		display: grid;
		gap: 8px;
	}
	.mode {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.with-unit {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.drinks-head {
		margin-top: 4px;
	}
	.drinks {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.drinks li {
		display: flex;
		align-items: center;
	}
</style>
