<!--
	The daily targets, and the details a suggestion is worked out from.
	"Recalculate" only ever changes the suggestions; a target changes when the
	athlete changes it.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import type { UnitSystem } from '#lib/core/enums.ts';
	import {
		ACTIVITY_LEVELS,
		LB_PER_KG,
		PLAN_SEXES,
		WEIGHT_DIRECTIONS,
		activityLevel,
		ageOn,
		cmOfFeetAndInches,
		feetAndInches,
		suggestedTargets,
		suggestedWaterOz,
		ozToMl,
		type PlanInputs,
		type Targets
	} from '#lib/core/food/plan.ts';
	import { roundWhole } from '#lib/core/food/nutrients.ts';
	import { send } from '#lib/food/client.ts';
	import { fieldNumber, waterFromUnits, waterInUnits, waterUnit, weightFromUnits, weightInUnits, weightUnit } from '#lib/food/format.ts';
	import type { Plan, WeighIn } from '#lib/server/food.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import NumberDialog from '#lib/ui/NumberDialog.svelte';
	import ServerNotice from '#lib/ui/ServerNotice.svelte';
	import { serverData } from '#lib/ui/server-data.svelte.ts';

	const source = serverData<{ today: string; units: UnitSystem; plan: Plan; lastWeight: WeighIn | null }>(
		() => '/api/food/plan',
		(answer) => answer
	);
	const units = $derived(source.data?.units ?? 'metric');
	const imperial = $derived(units === 'imperial');
	const today = $derived(source.data?.today ?? '');

	// ---- The form, as typed -------------------------------------------------------
	let ready = $state(false);
	let dob = $state('');
	let sex = $state<PlanInputs['sex']>('other');
	let activity = $state<PlanInputs['activityLevel']>('sedentary');
	let direction = $state<PlanInputs['direction']>('maintain');
	let heightCm = $state('');
	let heightFt = $state('');
	let heightIn = $state('');
	let weight = $state('');
	let goalWeight = $state('');
	let rate = $state('');
	let weightFromScale = $state(false);
	let targets = $state<Targets>({ calories: 0, protein: 0, fat: 0, carbs: 0, waterMl: 0 });
	let suggested = $state<Omit<Targets, 'waterMl'>>({ calories: 0, protein: 0, fat: 0, carbs: 0 });

	$effect(() => {
		const data = source.data;
		if (!data || ready) return;
		const { inputs } = data.plan;
		dob = inputs.dob ?? '';
		sex = inputs.sex;
		activity = inputs.activityLevel;
		direction = inputs.direction;
		heightCm = fieldNumber(inputs.heightCm);
		if (inputs.heightCm > 0) {
			const split = feetAndInches(inputs.heightCm);
			heightFt = String(split.feet);
			heightIn = String(split.inches);
		}
		// The latest weigh-in is the freshest fact about weight there is.
		const kg = data.lastWeight?.weightKg ?? inputs.weightKg;
		weightFromScale = data.lastWeight !== null;
		weight = fieldNumber(weightInUnits(kg, data.units));
		goalWeight = fieldNumber(weightInUnits(inputs.weightGoalKg, data.units));
		rate = fieldNumber(data.units === 'imperial' ? inputs.changeKgPerWeek * LB_PER_KG : inputs.changeKgPerWeek);
		targets = { ...data.plan.targets };
		suggested = { ...data.plan.suggested };
		ready = true;
	});

	const number = (text: string) => {
		const n = Number(text.trim().replace(',', '.'));
		return text.trim() !== '' && Number.isFinite(n) && n > 0 ? n : 0;
	};

	const inputs = $derived<PlanInputs>({
		dob: dob === '' ? null : dob,
		sex,
		activityLevel: activity,
		heightCm: imperial ? cmOfFeetAndInches(number(heightFt), number(heightIn)) : number(heightCm),
		weightKg: weightFromUnits(number(weight), units),
		weightGoalKg: weightFromUnits(number(goalWeight), units),
		direction,
		changeKgPerWeek: imperial ? number(rate) / LB_PER_KG : number(rate)
	});
	// Water's suggestion is not kept: it follows the weight in the form.
	const suggestedWaterMl = $derived(roundWhole(ozToMl(suggestedWaterOz(inputs.weightKg))));

	// ---- The five targets -----------------------------------------------------------
	type TargetKey = keyof Targets;
	const CARDS: { key: TargetKey; label: string; unit: () => string }[] = [
		{ key: 'calories', label: 'Calories', unit: () => 'kcal' },
		{ key: 'protein', label: 'Protein', unit: () => 'g' },
		{ key: 'carbs', label: 'Carbs', unit: () => 'g' },
		{ key: 'fat', label: 'Fat', unit: () => 'g' },
		{ key: 'waterMl', label: 'Water', unit: () => waterUnit(units) }
	];
	const shown = (key: TargetKey, value: number) => (key === 'waterMl' ? waterInUnits(value, units) : value);
	const stored = (key: TargetKey, value: number) => (key === 'waterMl' ? waterFromUnits(value, units) : value);
	const suggestionFor = (key: TargetKey) => (key === 'waterMl' ? suggestedWaterMl : suggested[key]);

	let editing = $state<TargetKey>('calories');
	let editOpen = $state(false);
	const editingCard = $derived(CARDS.find((c) => c.key === editing)!);

	// ---- Recalculate and save ---------------------------------------------------------
	let status = $state<string | null>(null);
	let problem = $state<string | null>(null);
	let busy = $state(false);

	const listed = (items: string[]) =>
		items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

	function recalculate() {
		problem = null;
		const missing = [
			...(inputs.dob === null ? ['date of birth'] : []),
			...(inputs.heightCm <= 0 ? ['height'] : []),
			...(inputs.weightKg <= 0 ? ['weight'] : [])
		];
		if (missing.length > 0) {
			status = `Add your ${listed(missing)} first: the estimate is built from them.`;
			return;
		}
		const { waterMl: _water, ...next } = suggestedTargets(inputs, today, imperial);
		suggested = next;
		status = 'Suggestions updated. Your targets are unchanged: use a suggestion to take it.';
	}

	async function save() {
		if (busy) return;
		busy = true;
		problem = null;
		status = null;
		const sent = await send('PUT', '/api/food/plan', { inputs, targets, suggested });
		busy = false;
		if (sent.ok) history.back();
		else problem = sent.message;
	}

	onMount(() => void source.load());
</script>

<svelte:head><title>Nutrition plan · Trimodal</title></svelte:head>

<main class="page plan">
	<div class="appbar">
		<button class="icon-btn" type="button" aria-label="Back" onclick={() => history.back()}><Icon name="chevron-left" /></button>
		<h1 class="title-large name">Nutrition plan</h1>
	</div>

	<ServerNotice {source} />

	{#if ready}
		<p class="body-medium muted intro">
			These are the daily targets the Food page is drawn against. Recalculate works out suggestions from your details; a
			target only changes when you change it.
		</p>

		<h2 class="section-label heading">Daily targets</h2>
		<div class="card list">
			{#each CARDS as card (card.key)}
				{@const suggestion = suggestionFor(card.key)}
				<div class="target">
					<button
						class="row-btn"
						type="button"
						onclick={() => {
							editing = card.key;
							editOpen = true;
						}}
					>
						<span class="grow">
							<span class="title-small">{card.label}</span>
							<span class="body-small muted">
								{suggestion > 0 ? `Suggested ${shown(card.key, suggestion)} ${card.unit()}` : 'No suggestion yet'}
							</span>
						</span>
						<span class="title-medium numeric">{shown(card.key, targets[card.key])} {card.unit()}</span>
						<span class="muted"><Icon name="edit" size={18} /></span>
					</button>
					{#if suggestion > 0 && shown(card.key, suggestion) !== shown(card.key, targets[card.key])}
						<button
							class="btn text use"
							type="button"
							aria-label="Use suggested {card.label.toLowerCase()}"
							onclick={() => (targets = { ...targets, [card.key]: suggestion })}
						>
							Use suggested
						</button>
					{/if}
				</div>
			{/each}
		</div>

		<h2 class="section-label heading">Your details</h2>
		<div class="card details">
			<label class="line" for="plan-dob">
				<span class="title-small grow">Date of birth</span>
				{#if dob !== '' && today !== ''}<span class="body-small muted">{ageOn(dob, today)} yrs</span>{/if}
				<input id="plan-dob" class="field narrow" type="date" min="1900-01-01" max={today} bind:value={dob} />
			</label>
			<label class="line" for="plan-sex">
				<span class="title-small grow">Biological sex</span>
				<select id="plan-sex" class="field narrow" bind:value={sex}>
					{#each PLAN_SEXES as option (option)}<option value={option}>{option[0].toUpperCase() + option.slice(1)}</option>{/each}
				</select>
			</label>
			<div class="line">
				<span class="title-small grow" id="plan-height">Height</span>
				{#if imperial}
					<span class="pair">
						<input class="field tiny numeric" inputmode="numeric" aria-label="Height, feet" placeholder="5" bind:value={heightFt} /><span class="muted">ft</span>
						<input class="field tiny numeric" inputmode="numeric" aria-label="Height, inches" placeholder="10" bind:value={heightIn} /><span class="muted">in</span>
					</span>
				{:else}
					<span class="pair">
						<input class="field small numeric" inputmode="decimal" aria-labelledby="plan-height" placeholder="175" bind:value={heightCm} /><span class="muted">cm</span>
					</span>
				{/if}
			</div>
			<div class="line">
				<span class="grow">
					<span class="title-small" id="plan-weight">Weight</span>
					{#if weightFromScale}<span class="body-small muted block">Starts on your latest weigh-in</span>{/if}
				</span>
				<span class="pair">
					<input class="field small numeric" inputmode="decimal" aria-labelledby="plan-weight" placeholder={imperial ? '180' : '82'} bind:value={weight} />
					<span class="muted">{weightUnit(units)}</span>
				</span>
			</div>
			<label class="stack" for="plan-activity">
				<span class="title-small">Activity level</span>
				<select id="plan-activity" class="field" bind:value={activity}>
					{#each ACTIVITY_LEVELS as level (level.key)}<option value={level.key}>{level.label}</option>{/each}
				</select>
				<span class="body-small muted">{activityLevel(activity).description}</span>
			</label>
			<label class="stack" for="plan-direction">
				<span class="title-small">Weight goal</span>
				<select id="plan-direction" class="field" bind:value={direction}>
					{#each WEIGHT_DIRECTIONS as option (option)}<option value={option}>{option[0].toUpperCase() + option.slice(1)} weight</option>{/each}
				</select>
			</label>
			{#if direction !== 'maintain'}
				<div class="line">
					<span class="title-small grow" id="plan-goal">Goal weight</span>
					<span class="pair">
						<input class="field small numeric" inputmode="decimal" aria-labelledby="plan-goal" placeholder={imperial ? '165' : '75'} bind:value={goalWeight} />
						<span class="muted">{weightUnit(units)}</span>
					</span>
				</div>
				<div class="line">
					<span class="grow">
						<span class="title-small" id="plan-rate">{direction === 'lose' ? 'Loss' : 'Gain'} per week</span>
						<span class="body-small muted block">
							{imperial
								? 'A pound a week is about 500 kcal a day. Faster than two is hard to hold onto.'
								: 'Half a kilogram a week is about 550 kcal a day. Faster than one is hard to hold onto.'}
						</span>
					</span>
					<span class="pair">
						<input class="field small numeric" inputmode="decimal" aria-labelledby="plan-rate" placeholder={imperial ? '1' : '0.5'} bind:value={rate} />
						<span class="muted">{weightUnit(units)}</span>
					</span>
				</div>
			{/if}
		</div>

		<button class="btn outlined wide recalc" type="button" onclick={recalculate}>Recalculate</button>
		{#if status}<p class="body-medium status" role="status">{status}</p>{/if}
		{#if problem}<p class="body-medium error-text" role="alert">{problem}</p>{/if}
		<button class="btn filled wide tall" type="button" disabled={busy} onclick={() => void save()}>Save plan</button>
	{/if}
</main>

<NumberDialog
	bind:open={editOpen}
	title={editingCard.label}
	unit={editingCard.unit()}
	value={shown(editing, targets[editing])}
	min={0}
	max={editing === 'calories' ? 20000 : editing === 'waterMl' ? (imperial ? 1000 : 29574) : 2000}
	onset={(value) => (targets = { ...targets, [editing]: stored(editing, value) })}
/>

<style>
	.plan {
		display: grid;
		gap: 0;
		padding: var(--safe-top) 16px 32px;
	}
	.appbar {
		display: flex;
		align-items: center;
		gap: 4px;
		height: 56px;
		margin: 0 -12px 4px;
	}
	.intro {
		padding: 0 4px;
	}
	.heading {
		margin: 20px 4px 8px;
	}
	.list,
	.details {
		overflow: hidden;
	}
	.target {
		border-bottom: 1px solid var(--outline-variant);
	}
	.target:last-child {
		border-bottom: 0;
	}
	.target .row-btn {
		min-height: 60px;
	}
	.use {
		margin: -8px 4px 4px;
	}
	.grow {
		flex: 1;
		min-width: 0;
		display: grid;
	}
	.block {
		display: block;
	}
	.line,
	.stack {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 10px 16px;
		border-bottom: 1px solid var(--outline-variant);
	}
	.stack {
		display: grid;
		gap: 6px;
	}
	.details > :last-child {
		border-bottom: 0;
	}
	.pair {
		display: flex;
		align-items: center;
		gap: 6px;
		flex: none;
	}
	.field.narrow {
		width: 160px;
		min-height: 44px;
		padding: 8px 12px;
	}
	.field.small {
		width: 84px;
		min-height: 44px;
		padding: 8px 10px;
		text-align: right;
	}
	.field.tiny {
		width: 54px;
		min-height: 44px;
		padding: 8px 10px;
		text-align: right;
	}
	select.field {
		appearance: auto;
		min-height: 44px;
		padding: 8px 12px;
	}
	.recalc {
		margin: 16px 0 12px;
	}
	.status {
		margin-bottom: 12px;
		padding: 12px 16px;
		border-radius: var(--radius);
		background: var(--secondary-container);
		color: var(--on-secondary-container);
	}
	.error-text {
		margin-bottom: 12px;
	}
</style>
