<!--
	Food's three views: one day, what the days add up to, and what was eaten
	against what the watch counted burned. The same row of views as Training,
	so the two sections read alike.
-->
<script lang="ts">
	import { page } from '$app/state';

	const views = [
		{ href: '/food', label: 'Day' },
		{ href: '/food/trends', label: 'Trends' },
		{ href: '/food/balance', label: 'Balance' }
	];
	const here = $derived(page.url.pathname.replace(/\/$/, '') || '/');
</script>

<nav class="views" aria-label="Food views">
	{#each views as view (view.href)}
		<a class="label-large" class:on={here === view.href} href={view.href} aria-current={here === view.href ? 'page' : undefined}>
			{view.label}
		</a>
	{/each}
</nav>

<style>
	.views {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 4px;
		margin-top: 8px;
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
