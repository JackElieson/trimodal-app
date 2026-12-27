<!--
	A number typed straight into a table cell. The model only ever takes a valid
	value; while the field holds something it cannot use, the model keeps the
	last good number, and the field goes back to showing it on blur, so what is
	on screen is what will be saved.
-->
<script lang="ts">
	let {
		value,
		format,
		parse,
		onvalue,
		label,
		placeholder = '',
		decimal = false,
		dim = false,
		onfocuschange
	}: {
		value: number;
		format: (v: number) => string;
		/** Null means "not usable: keep the old value". */
		parse: (text: string) => number | null;
		onvalue: (v: number) => void;
		label: string;
		placeholder?: string;
		decimal?: boolean;
		/** A ticked row's fields are tinted, not locked. */
		dim?: boolean;
		onfocuschange?: (focused: boolean) => void;
	} = $props();

	let focused = $state(false);
	let text = $state('');

	$effect(() => {
		const shown = format(value);
		if (!focused) text = shown;
	});
</script>

<input
	class="num numeric"
	class:dim
	type="text"
	inputmode={decimal ? 'decimal' : 'numeric'}
	pattern={decimal ? undefined : '[0-9]*'}
	autocomplete="off"
	enterkeyhint="done"
	aria-label={label}
	{placeholder}
	bind:value={text}
	oninput={() => {
		const v = parse(text);
		if (v !== null && v !== value) onvalue(v);
	}}
	onfocus={(e) => {
		focused = true;
		onfocuschange?.(true);
		// Typing replaces the number rather than appending to it.
		const el = e.currentTarget;
		setTimeout(() => el.select(), 0);
	}}
	onblur={() => {
		focused = false;
		text = format(value);
		onfocuschange?.(false);
	}}
	onkeydown={(e) => {
		if (e.key === 'Enter') e.currentTarget.blur();
	}}
/>

<style>
	.num {
		width: 100%;
		height: var(--touch);
		padding: 0 4px;
		border: 0;
		border-radius: 10px;
		background: var(--surface-container-highest);
		text-align: center;
		/* 16px or iOS zooms the page when the field takes focus. */
		font-size: 16px;
		font-weight: 600;
	}
	.num.dim {
		background: color-mix(in srgb, var(--primary-container) 35%, transparent);
	}
	.num:focus {
		outline: 2px solid var(--primary);
		outline-offset: 0;
	}
	.num::placeholder {
		color: var(--on-surface-variant);
		font-weight: 500;
		opacity: 0.7;
	}
</style>
