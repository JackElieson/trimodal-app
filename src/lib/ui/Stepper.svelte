<!-- A number with a minus and a plus either side. Tapping the number types it. -->
<script lang="ts">
	import Icon from './Icon.svelte';
	import NumberDialog from './NumberDialog.svelte';

	let {
		value,
		label,
		step,
		min,
		max,
		decimal = false,
		editTitle,
		format = String,
		onchange
	}: {
		value: number;
		/** The unit, shown under the number. */
		label: string;
		step: number;
		min: number;
		max: number;
		decimal?: boolean;
		editTitle: string;
		format?: (v: number) => string;
		onchange: (value: number) => void;
	} = $props();

	let typing = $state(false);
	const clamp = (v: number) => Math.min(Math.max(v, min), max);
</script>

<div class="stepper">
	<button class="icon-btn" type="button" aria-label="Decrease {editTitle}" onclick={() => onchange(clamp(value - step))}>
		<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14" /></svg>
	</button>
	<button class="value" type="button" aria-label="{editTitle}, {format(value)} {label}" onclick={() => (typing = true)}>
		<span class="title-medium numeric">{format(value)}</span>
		<span class="label-small muted">{label}</span>
	</button>
	<button class="icon-btn" type="button" aria-label="Increase {editTitle}" onclick={() => onchange(clamp(value + step))}>
		<Icon name="add" size={20} />
	</button>
</div>

<NumberDialog bind:open={typing} title={editTitle} unit={label} {value} {min} {max} {decimal} onset={onchange} />

<style>
	.stepper {
		display: flex;
		align-items: center;
		min-height: var(--touch);
		border: 1px solid var(--outline-variant);
		border-radius: 12px;
	}
	.value {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		padding: 6px 0;
	}
</style>
