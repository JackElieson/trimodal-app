<!--
	Adding to a meal: one ingredient found in the food database (by search or
	barcode) and then measured, or typed in with its figures, or as many as a
	model reads from a photo or a description. Nothing is stored here; the rows
	go back to the meal that asked.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { MAX_DESCRIPTION_LENGTH, type PartialFood } from '#lib/core/food/analysis.ts';
	import { ingredientOfFood, servingAt, servingWeight, type FoodItem } from '#lib/core/food/food-item.ts';
	import { ingredientOfTotals, totalsOfIngredients, type MealIngredient } from '#lib/core/food/ingredient.ts';
	import { MAX_NAME_LENGTH } from '#lib/core/food/meal.ts';
	import { formatAmount, parseAmount } from '#lib/core/food/meal-edit.ts';
	import { noNutrients } from '#lib/core/food/nutrients.ts';
	import {
		readingStatus,
		runAnalysis,
		shrinkForAnalysis,
		type Analyzed,
		type Progress,
		type ReadingPhase
	} from '#lib/food/analysis.ts';
	import Icon from '#lib/ui/Icon.svelte';
	import Sheet from '#lib/ui/Sheet.svelte';
	import BarcodeScanner from './BarcodeScanner.svelte';
	import FigureFields from './FigureFields.svelte';
	import FoodSearch from './FoodSearch.svelte';

	let {
		open = $bindable(false),
		lookup,
		ai = false,
		onadd
	}: {
		open?: boolean;
		/** Whether the food database can be asked. Without it, an ingredient is typed in. */
		lookup: boolean;
		/** Whether a model is set up, to read ingredients from a photo or a description. */
		ai?: boolean;
		/** One row, or every row a model read, in order. */
		onadd: (rows: MealIngredient[]) => void;
	} = $props();

	let step = $state<'search' | 'measure' | 'typed' | 'describe' | 'reading' | 'read'>('typed');
	/** Where the sheet starts, and where Back returns to: searching when there is a database, else typing. */
	const home = $derived(lookup ? 'search' : 'typed');
	let scanning = $state(false);

	// ---- Found in the database, then measured -----------------------------------
	let food = $state<FoodItem | null>(null);
	let servingIndex = $state(0);
	let amountText = $state('1');
	const amount = $derived(parseAmount(amountText));
	const measured = $derived(food ? ingredientOfFood(food, servingIndex, amount) : null);
	const adds = $derived(measured ? totalsOfIngredients([measured]) : noNutrients());

	function found(item: FoodItem) {
		food = item;
		servingIndex = item.preferred;
		amountText = '1';
		step = 'measure';
	}

	// ---- Typed in -----------------------------------------------------------------
	let name = $state('');
	let figures = $state(noNutrients());
	let problem = $state<string | null>(null);

	// ---- Read by the model from a photo or a description --------------------------
	// The same reading the Add food page starts, shown here so the meal being
	// corrected stays open behind it. A photo is held in memory and never kept.
	let said = $state('');
	let photoProblem = $state<string | null>(null);
	let asked: { photo: Blob } | { description: string } | null = null;
	let ofPhoto = $state(false);
	let phase = $state<ReadingPhase | 'failed'>('sending');
	let reasoning = $state(0);
	let partial = $state<PartialFood | null>(null);
	let failure = $state<string | null>(null);
	let seconds = $state(0);
	let result = $state<Extract<Analyzed, { ok: true }> | null>(null);
	let stopper: AbortController | null = null;

	function heard(progress: Progress) {
		if (progress.type === 'thinking') {
			phase = 'thinking';
			reasoning = progress.characters;
		} else {
			phase = 'writing';
			if (progress.type === 'draft') partial = progress.food;
		}
	}

	async function read() {
		if (!asked) return;
		stopper?.abort();
		const mine = new AbortController();
		stopper = mine;
		step = 'reading';
		phase = 'sending';
		reasoning = 0;
		partial = null;
		failure = null;
		seconds = 0;
		result = null;
		const answer = await runAnalysis(asked, heard, mine.signal);
		// Stopped, or the sheet was closed: whatever came back is not wanted.
		if (mine.signal.aborted) return;
		if (!answer.ok) {
			phase = 'failed';
			failure = answer.message;
			return;
		}
		result = answer;
		step = 'read';
	}

	async function photoChosen(input: HTMLInputElement) {
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		photoProblem = null;
		try {
			asked = { photo: await shrinkForAnalysis(file) };
		} catch {
			photoProblem = 'That file could not be read as a picture.';
			return;
		}
		ofPhoto = true;
		void read();
	}

	function describe() {
		const description = said.trim();
		if (description === '') return;
		asked = { description };
		ofPhoto = false;
		void read();
	}

	function stopReading() {
		stopper?.abort();
		step = ofPhoto ? home : 'describe';
	}

	const reads = $derived(result?.meal.ingredients ?? []);
	const rowFigures = (row: MealIngredient) => totalsOfIngredients([row]);

	$effect(() => {
		if (step !== 'reading' || phase === 'failed') return;
		const tick = setInterval(() => seconds++, 1000);
		return () => clearInterval(tick);
	});

	// Each opening starts from nothing. Only opening does: the page learning
	// whether there is a lookup server must not empty a sheet already in use.
	$effect(() => {
		if (!open) {
			// Closing stops a reading: the server then stops asking the model.
			stopper?.abort();
			asked = null;
			return;
		}
		step = untrack(() => home);
		food = null;
		name = '';
		figures = noNutrients();
		problem = null;
		said = '';
		photoProblem = null;
		result = null;
		// The model is asked to load ahead only if the settings say to keep it loaded; the server decides.
		if (untrack(() => ai)) {
			void fetch('/api/food/ai/warm', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
		}
	});

	function addMeasured() {
		if (!measured || amount <= 0) return;
		onadd([measured]);
		open = false;
	}

	function addTyped() {
		const cleaned = name.trim().replace(/\s+/g, ' ');
		if (cleaned === '') {
			problem = 'Give the ingredient a name.';
			return;
		}
		onadd([ingredientOfTotals({ name: cleaned, totals: figures })]);
		open = false;
	}

	function addRead() {
		if (reads.length === 0) return;
		onadd(reads);
		open = false;
	}
</script>

{#snippet fromModel()}
	<div class="model">
		<label class="btn tonal pick">
			<Icon name="camera" size={18} />From a photo
			<input
				class="visually-hidden"
				type="file"
				accept="image/*"
				aria-label="A photo of what to add"
				onchange={(e) => void photoChosen(e.currentTarget)}
			/>
		</label>
		<button class="btn tonal" type="button" onclick={() => (step = 'describe')}><Icon name="notes" size={18} />Describe it</button>
	</div>
	{#if photoProblem}<p class="body-small error-text" role="alert">{photoProblem}</p>{/if}
{/snippet}

<Sheet bind:open label="Add an ingredient" tall={step === 'search'}>
	{#if step === 'search'}
		<div class="add scroll">
			<h2 class="title-medium">Add an ingredient</h2>
			<FoodSearch onpick={found} onscan={() => (scanning = true)} />
			{#if ai}{@render fromModel()}{/if}
			<div class="actions spread">
				<button class="btn text" type="button" onclick={() => (step = 'typed')}>Type it in instead</button>
				<button class="btn text" type="button" onclick={() => (open = false)}>Cancel</button>
			</div>
		</div>
	{:else if step === 'measure' && food}
		<form
			class="add"
			onsubmit={(e) => {
				e.preventDefault();
				addMeasured();
			}}
		>
			<div>
				<h2 class="title-medium">{food.name}</h2>
				{#if food.brand}<p class="body-small muted">{food.brand}</p>{/if}
			</div>
			{#if food.servings.length > 1}
				<div class="card list" role="radiogroup" aria-label="Serving">
					{#each food.servings as serving, i (i)}
						<label class="row-btn item">
							<input type="radio" name="serving" value={i} bind:group={servingIndex} />
							<span class="grow">
								<span class="title-small">{serving.description}</span>
								<span class="body-small muted numeric">
									{serving.kcal} kcal · {serving.protein} g protein{servingWeight(serving) ? ` · ${servingWeight(serving)}` : ''}
								</span>
							</span>
						</label>
					{/each}
				</div>
			{/if}
			<label class="how-much">
				<span class="section-label">How many</span>
				<span class="amount">
					<input
						id="serving-amount"
						class="field numeric"
						inputmode="decimal"
						autocomplete="off"
						bind:value={amountText}
						onfocus={(e) => e.currentTarget.select()}
					/>
					<span class="body-medium muted">× {servingAt(food, servingIndex).description}</span>
				</span>
			</label>
			<p class="body-medium numeric adds" aria-live="polite">
				{adds.kcal} kcal · {adds.protein} g protein · {adds.carbs} g carbs · {adds.fat} g fat
			</p>
			<div class="actions spread">
				<button class="btn text" type="button" onclick={() => (step = 'search')}>Back</button>
				<button class="btn filled" type="submit" disabled={amount <= 0}>Add</button>
			</div>
		</form>
	{:else if step === 'describe'}
		<form
			class="add"
			onsubmit={(e) => {
				e.preventDefault();
				describe();
			}}
		>
			<h2 class="title-medium">Describe what to add</h2>
			<label class="visually-hidden" for="ingredient-said">What it is, and how much</label>
			<textarea
				id="ingredient-said"
				class="field"
				rows="3"
				maxlength={MAX_DESCRIPTION_LENGTH}
				autocapitalize="sentences"
				placeholder="half an avocado and a fried egg"
				bind:value={said}
			></textarea>
			<p class="body-small muted">The model estimates the figures. Amounts and brands make the estimate closer.</p>
			<div class="actions spread">
				<button class="btn text" type="button" onclick={() => (step = home)}>Back</button>
				<button class="btn filled" type="submit" disabled={said.trim() === ''}>Estimate</button>
			</div>
		</form>
	{:else if step === 'reading'}
		<div class="add">
			<h2 class="title-medium">{ofPhoto ? 'Reading the photo' : 'Reading the description'}</h2>
			{#if phase === 'failed'}
				<p class="body-medium error-text" role="alert">{failure}</p>
				<div class="actions spread">
					<button class="btn text" type="button" onclick={stopReading}>Back</button>
					<button class="btn filled" type="button" onclick={() => void read()}>Try again</button>
				</div>
			{:else}
				<div class="status" role="status">
					<p class="body-medium">{readingStatus(phase, seconds, ofPhoto, reasoning)}</p>
					<p class="body-small muted numeric">{seconds} s</p>
				</div>
				{#if partial}
					<div class="so-far" aria-label="The answer so far">
						<p class="section-label">The answer so far</p>
						{#if partial.name}<p class="title-small">{partial.name}</p>{/if}
						{#if partial.ingredientNames.length > 0}
							<p class="body-small muted">{partial.ingredientNames.join(' · ')}</p>
						{/if}
						<p class="body-small muted">Still being written; any of it can change.</p>
					</div>
				{/if}
				<div class="actions">
					<button class="btn text" type="button" onclick={stopReading}>Cancel</button>
				</div>
			{/if}
		</div>
	{:else if step === 'read' && result}
		<div class="add">
			<div>
				<h2 class="title-medium">{result.meal.name}</h2>
				{#if result.note}<p class="body-small muted">{result.note}</p>{/if}
			</div>
			<ul class="card list reads" aria-label="What the model read">
				{#each reads as row, i (i)}
					{@const of = rowFigures(row)}
					<li class="item read">
						<span class="title-small">{row.name}</span>
						<span class="body-small muted numeric">
							{formatAmount(row.serving)} {row.unit} · {of.kcal} kcal · {of.protein} g protein
						</span>
					</li>
				{/each}
			</ul>
			<p class="body-medium numeric adds" aria-live="polite">
				{result.meal.figures.kcal} kcal · {result.meal.figures.protein} g protein · {result.meal.figures.carbs} g carbs ·
				{result.meal.figures.fat} g fat
			</p>
			<p class="body-small muted">Each becomes a row of the meal, where its amount can be changed.</p>
			<div class="actions spread">
				<button class="btn text" type="button" onclick={() => (step = ofPhoto ? home : 'describe')}>Back</button>
				<button class="btn filled" type="button" onclick={addRead}>
					{reads.length === 1 ? 'Add' : `Add ${reads.length} ingredients`}
				</button>
			</div>
		</div>
	{:else}
		<form
			class="add"
			onsubmit={(e) => {
				e.preventDefault();
				addTyped();
			}}
		>
			<h2 class="title-medium">Add an ingredient</h2>
			{#if ai}{@render fromModel()}{/if}
			<label class="section-label" for="ingredient-name">Name</label>
			<input
				id="ingredient-name"
				class="field"
				maxlength={MAX_NAME_LENGTH}
				autocapitalize="sentences"
				placeholder="e.g. Avocado"
				bind:value={name}
				oninput={() => (problem = null)}
			/>
			{#if problem}<p class="body-small error-text" role="alert">{problem}</p>{/if}
			<p class="body-small muted">Enter what this ingredient adds to the meal.</p>
			<FigureFields bind:figures prefix="ingredient" />
			<div class="actions" class:spread={lookup}>
				{#if lookup}<button class="btn text" type="button" onclick={() => (step = 'search')}>Search instead</button>{/if}
				<span>
					<button class="btn text" type="button" onclick={() => (open = false)}>Cancel</button>
					<button class="btn filled" type="submit">Add</button>
				</span>
			</div>
		</form>
	{/if}
</Sheet>

<BarcodeScanner bind:open={scanning} onfound={found} />

<style>
	.add {
		display: grid;
		align-content: start;
		gap: 10px;
		padding: 8px 16px calc(16px + var(--safe-bottom));
	}
	.add.scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
	}
	.add p,
	.add h2 {
		margin: 0;
	}
	.model {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 8px;
	}
	.model .btn {
		gap: 8px;
	}
	.pick {
		position: relative;
		cursor: pointer;
	}
	.add textarea {
		resize: none;
		font: inherit;
		font-size: 16px;
	}
	.status,
	.so-far {
		display: grid;
		gap: 4px;
		padding: 12px 14px;
		border-radius: 12px;
		background: var(--surface-container);
	}
	.list {
		overflow: hidden;
		background: var(--surface-container);
	}
	.reads {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.item {
		min-height: 52px;
		border-bottom: 1px solid var(--outline-variant);
		cursor: pointer;
	}
	.item:last-child {
		border-bottom: 0;
	}
	.item.read {
		display: grid;
		align-content: center;
		padding: 8px 16px;
		cursor: default;
	}
	.item input {
		width: 20px;
		height: 20px;
		accent-color: var(--primary);
		flex: none;
	}
	.grow {
		flex: 1;
		min-width: 0;
		display: grid;
	}
	.how-much {
		display: grid;
		gap: 6px;
	}
	.amount {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.amount .field {
		width: 96px;
		flex: none;
		text-align: right;
	}
	.adds {
		padding: 10px 14px;
		border-radius: 12px;
		background: var(--secondary-container);
		color: var(--on-secondary-container);
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		align-items: center;
		gap: 8px;
	}
	.actions.spread {
		justify-content: space-between;
	}
</style>
