<!--
	A bottom sheet: a modal that rises from the bottom edge. Built on <dialog>,
	so the browser handles focus, Escape and the backdrop.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		open = $bindable(false),
		label,
		tall = false,
		children,
		onclose
	}: {
		open?: boolean;
		/** What the sheet is, for a screen reader. */
		label: string;
		/** Fill most of the screen, for a list that scrolls. */
		tall?: boolean;
		children: Snippet;
		onclose?: () => void;
	} = $props();

	let el: HTMLDialogElement | undefined = $state();

	$effect(() => {
		if (!el) return;
		if (open && !el.open) el.showModal();
		else if (!open && el.open) el.close();
	});
</script>

<dialog
	bind:this={el}
	class="sheet"
	class:tall
	aria-label={label}
	onclose={() => {
		open = false;
		onclose?.();
	}}
	onclick={(e) => {
		// Only the backdrop is the dialog itself; everything else is inside the panel.
		if (e.target === el) el?.close();
	}}
>
	{#if open}
		<div class="panel">
			<div class="handle" aria-hidden="true"></div>
			{@render children()}
		</div>
	{/if}
</dialog>

<style>
	.sheet {
		position: fixed;
		inset: auto 0 0 0;
		width: 100%;
		max-width: var(--page);
		max-height: 88dvh;
		margin: 0 auto;
		padding: 0;
		border: 0;
		border-radius: 28px 28px 0 0;
		background: var(--surface-container-low);
		color: var(--on-surface);
		overflow: hidden;
	}
	.sheet.tall {
		height: 80dvh;
	}
	.sheet::backdrop {
		background: rgb(0 0 0 / 0.4);
	}
	.panel {
		display: flex;
		flex-direction: column;
		max-height: 88dvh;
		height: 100%;
		padding-bottom: var(--safe-bottom);
		overflow-y: auto;
		overscroll-behavior: contain;
	}
	.tall .panel {
		overflow: hidden;
	}
	.handle {
		flex: none;
		width: 32px;
		height: 4px;
		margin: 12px auto 12px;
		border-radius: 2px;
		background: var(--on-surface-variant);
		opacity: 0.4;
	}
</style>
