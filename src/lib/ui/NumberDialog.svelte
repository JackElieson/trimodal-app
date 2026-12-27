<!-- Types one number: a title, a field with its unit, Cancel and Set. -->
<script lang="ts">
	import Dialog from './Dialog.svelte';

	let {
		open = $bindable(false),
		title,
		unit,
		value,
		min,
		max,
		decimal = false,
		onset
	}: {
		open?: boolean;
		title: string;
		unit: string;
		value: number;
		min: number;
		max: number;
		decimal?: boolean;
		onset: (value: number) => void;
	} = $props();

	let text = $state('');
	let input: HTMLInputElement | undefined = $state();

	$effect(() => {
		if (open) {
			text = String(value);
			queueMicrotask(() => input?.select());
		}
	});

	function submit() {
		const clean = text.trim().replace(',', '.');
		// Unparseable input is ignored: the dialog closes and nothing changes.
		if (decimal ? /^(\d+\.?\d*|\.\d+)$/.test(clean) : /^\d+$/.test(clean)) {
			onset(Math.min(Math.max(Number(clean), min), max));
		}
		open = false;
	}
</script>

<Dialog bind:open {title}>
	<form
		id="number-dialog"
		onsubmit={(e) => {
			e.preventDefault();
			submit();
		}}
	>
		<label class="entry">
			<span class="visually-hidden">{title}</span>
			<!-- svelte-ignore a11y_autofocus -->
			<input
				bind:this={input}
				bind:value={text}
				class="field numeric"
				type="text"
				inputmode={decimal ? 'decimal' : 'numeric'}
				autocomplete="off"
				autofocus
			/>
			<span class="unit muted">{unit}</span>
		</label>
	</form>
	{#snippet actions()}
		<button class="btn text" type="button" onclick={() => (open = false)}>Cancel</button>
		<button class="btn filled" type="submit" form="number-dialog">Set</button>
	{/snippet}
</Dialog>

<style>
	.entry {
		position: relative;
		display: block;
	}
	.unit {
		position: absolute;
		right: 16px;
		top: 50%;
		translate: 0 -50%;
		pointer-events: none;
	}
</style>
