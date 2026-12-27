<!-- A centred dialog for a question that has to be answered before going on. -->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		open = $bindable(false),
		title,
		children,
		actions,
		onclose
	}: {
		open?: boolean;
		title: string;
		children?: Snippet;
		actions: Snippet;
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
	class="dialog"
	onclose={() => {
		open = false;
		onclose?.();
	}}
>
	{#if open}
		<h2 class="title-large">{title}</h2>
		{#if children}
			<div class="body body-medium muted">{@render children()}</div>
		{/if}
		<div class="actions">{@render actions()}</div>
	{/if}
</dialog>

<style>
	.dialog {
		width: min(100% - 48px, 400px);
		padding: 24px;
		border: 0;
		border-radius: 28px;
		background: var(--surface-container-high);
		color: var(--on-surface);
	}
	.dialog::backdrop {
		background: rgb(0 0 0 / 0.4);
	}
	.body {
		margin-top: 16px;
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
		margin-top: 24px;
	}
</style>
