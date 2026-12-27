<!--
	The frame around a meal being reviewed or corrected: a bar to leave by, a
	star, the meal itself, and the two things that can be done with it.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from '#lib/ui/Icon.svelte';

	interface Action {
		label: string;
		danger?: boolean;
		run: () => void;
	}

	let {
		title,
		back,
		starred,
		onstar,
		secondary,
		primary,
		busy,
		problem,
		children
	}: {
		title: string;
		back: () => void;
		/** Null while there is nothing to star yet. */
		starred: boolean | null;
		onstar: () => void;
		secondary: Action;
		primary: Action;
		busy: boolean;
		problem: string | null;
		children: Snippet;
	} = $props();
</script>

<main class="page meal">
	<div class="appbar">
		<button class="icon-btn" type="button" aria-label="Back" onclick={back}><Icon name="chevron-left" /></button>
		<h1 class="title-medium">{title}</h1>
		{#if starred !== null}
			<button
				class="icon-btn star"
				class:on={starred}
				type="button"
				aria-label={starred ? 'Remove from favourites' : 'Add to favourites'}
				aria-pressed={starred}
				disabled={busy}
				onclick={onstar}
			>
				<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
					<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z" />
				</svg>
			</button>
		{:else}
			<span class="icon-btn"></span>
		{/if}
	</div>

	<div class="body">
		{@render children()}
	</div>
</main>

<div class="bottom">
	<div class="bottom-in">
		{#if problem}<p class="body-small error-text" role="alert">{problem}</p>{/if}
		<div class="buttons">
			<button class="btn outlined" class:danger={secondary.danger} type="button" disabled={busy} onclick={secondary.run}>
				{secondary.label}
			</button>
			<button class="btn filled grow" type="button" disabled={busy} onclick={primary.run}>{primary.label}</button>
		</div>
	</div>
</div>

<style>
	.meal {
		padding: var(--safe-top) 16px calc(120px + var(--safe-bottom));
	}
	.appbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		height: 56px;
		margin: 0 -8px;
	}
	.star svg {
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linejoin: round;
	}
	.star.on {
		color: var(--primary);
	}
	.star.on svg {
		fill: currentColor;
	}
	.body {
		display: grid;
		gap: 12px;
	}
	.bottom {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 2;
		background: var(--surface);
		border-top: 1px solid var(--outline-variant);
	}
	.bottom-in {
		display: grid;
		gap: 8px;
		max-width: var(--page);
		margin: 0 auto;
		padding: 12px 16px calc(12px + var(--safe-bottom));
	}
	.buttons {
		display: flex;
		gap: 12px;
	}
	.grow {
		flex: 1;
	}
</style>
