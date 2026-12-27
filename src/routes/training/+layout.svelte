<!--
	Training: the log, and the two pictures drawn from it. One heading and one
	row of views, so the three read as one place.
-->
<script lang="ts">
	import { page } from '$app/state';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	const views = [
		{ href: '/training', label: 'Sessions' },
		{ href: '/training/running', label: 'Running' },
		{ href: '/training/lifting', label: 'Lifting' }
	];
	const here = $derived(page.url.pathname.replace(/\/$/, '') || '/');
</script>

<main class="page training">
	<h1 class="title-large top">Training</h1>
	<nav class="views" aria-label="Training views">
		{#each views as view (view.href)}
			<a class="label-large" class:on={here === view.href} href={view.href} aria-current={here === view.href ? 'page' : undefined}>
				{view.label}
			</a>
		{/each}
	</nav>
	{@render children()}
</main>

<style>
	.training {
		padding: calc(16px + var(--safe-top)) 16px 24px;
	}
	.top {
		margin: 0 0 12px;
	}
	.views {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 4px;
		padding: 4px;
		border-radius: 999px;
		background: var(--surface-container);
	}
	.views a {
		display: grid;
		place-items: center;
		min-height: 36px;
		border-radius: 999px;
		color: var(--on-surface-variant);
		text-decoration: none;
	}
	.views a.on {
		background: var(--surface-container-lowest);
		color: var(--on-surface);
		font-weight: 700;
		box-shadow: 0 1px 2px rgb(0 0 0 / 0.12);
	}
</style>
