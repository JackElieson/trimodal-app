<!--
	The eight figures of a food as fields: the four that matter most, and the
	other four behind "More nutrients". Digits only; a blank is zero.
-->
<script lang="ts">
	import { parseWhole } from '#lib/core/food/meal-edit.ts';
	import type { NutrientKey, Nutrients } from '#lib/core/food/nutrients.ts';
	import Icon from '#lib/ui/Icon.svelte';

	let {
		figures = $bindable(),
		prefix
	}: {
		figures: Nutrients;
		/** Makes the fields' ids unique when two forms are on a page. */
		prefix: string;
	} = $props();

	const MAIN: { key: NutrientKey; label: string; unit: string }[] = [
		{ key: 'kcal', label: 'Calories', unit: 'kcal' },
		{ key: 'protein', label: 'Protein', unit: 'g' },
		{ key: 'carbs', label: 'Carbs', unit: 'g' },
		{ key: 'fat', label: 'Fat', unit: 'g' }
	];
	const MORE: { key: NutrientKey; label: string; unit: string }[] = [
		{ key: 'fiber', label: 'Fiber', unit: 'g' },
		{ key: 'sugars', label: 'Sugars', unit: 'g' },
		{ key: 'saturatedFat', label: 'Saturated fat', unit: 'g' },
		{ key: 'sodium', label: 'Sodium', unit: 'mg' }
	];

	// Open already when any of the four has a value, so nothing typed is hidden.
	let more = $state(MORE.some((f) => figures[f.key] > 0));
	// What is in each field, as typed. A zero shows as an empty field.
	let text = $state(Object.fromEntries([...MAIN, ...MORE].map((f) => [f.key, figures[f.key] > 0 ? String(figures[f.key]) : ''])) as Record<NutrientKey, string>);

	function typed(key: NutrientKey, raw: string) {
		const digits = raw.replace(/\D/g, '').slice(0, 6);
		text[key] = digits;
		figures = { ...figures, [key]: parseWhole(digits) };
	}
</script>

{#snippet rows(fields: typeof MAIN)}
	<div class="card rows">
		{#each fields as field (field.key)}
			<label class="row" for="{prefix}-{field.key}">
				<span class="title-small grow">{field.label}</span>
				<input
					id="{prefix}-{field.key}"
					class="num numeric"
					inputmode="numeric"
					pattern="[0-9]*"
					placeholder="0"
					autocomplete="off"
					value={text[field.key]}
					oninput={(e) => {
						typed(field.key, e.currentTarget.value);
						e.currentTarget.value = text[field.key];
					}}
				/>
				<span class="body-small muted unit">{field.unit}</span>
			</label>
		{/each}
	</div>
{/snippet}

{@render rows(MAIN)}
<button class="btn text toggle" type="button" aria-expanded={more} onclick={() => (more = !more)}>
	{more ? 'Fewer details' : 'More nutrients'}<Icon name={more ? 'chevron-up' : 'chevron-down'} size={18} />
</button>
{#if more}{@render rows(MORE)}{/if}

<style>
	.rows {
		overflow: hidden;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 52px;
		padding: 0 16px;
		border-bottom: 1px solid var(--outline-variant);
	}
	.row:last-child {
		border-bottom: 0;
	}
	.grow {
		flex: 1;
	}
	.num {
		width: 84px;
		min-height: 40px;
		padding: 0 8px;
		border: 1px solid var(--outline-variant);
		border-radius: 10px;
		background: transparent;
		text-align: right;
		/* 16px or iOS zooms the page when the field takes focus. */
		font-size: 16px;
	}
	.num:focus {
		outline: none;
		border-color: var(--primary);
	}
	.unit {
		width: 30px;
	}
	.toggle {
		justify-self: start;
	}
</style>
