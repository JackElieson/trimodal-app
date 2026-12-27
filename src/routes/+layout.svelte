<script lang="ts">
	import { onMount } from 'svelte';
	import { refreshAll } from '$app/navigation';
	import { page } from '$app/state';
	import ActiveSessionBar from '#lib/logger/ui/ActiveSessionBar.svelte';
	import { logger } from '#lib/logger/store.svelte.ts';
	import TabBar from '#lib/ui/TabBar.svelte';
	import '../app.css';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	onMount(() => logger.start());

	// Once a queued workout has reached the server, whatever this page shows
	// from the server is out of date.
	let seen = 0;
	$effect(() => {
		if (logger.delivered !== seen) {
			seen = logger.delivered;
			void refreshAll();
		}
	});

	// The logger is the session; everywhere else, the session is a bar to get back to it.
	const onLogger = $derived(page.url.pathname === '/log');
	// Tabs on the top-level places only: a page reached from one has a back arrow.
	const tabs = $derived(
		page.url.pathname === '/' || /^\/(food(\/(trends|balance))?|training(\/(running|lifting))?)\/?$/.test(page.url.pathname)
	);
</script>

<svelte:head>
	<title>Trimodal</title>
</svelte:head>

{@render children()}

{#if logger.draft && !onLogger}
	<div class="bar-space" class:above-tabs={tabs}></div>
	<ActiveSessionBar
		draft={logger.draft}
		options={logger.options}
		aboveTabs={tabs}
		ondiscard={() => logger.setDraft(null)}
	/>
{/if}
{#if tabs}
	<div class="tab-space"></div>
	<TabBar path={page.url.pathname} resuming={logger.draft !== null} />
{/if}

<style>
	.bar-space {
		height: calc(72px + var(--safe-bottom));
	}
	.bar-space.above-tabs {
		height: 72px;
	}
	.tab-space {
		height: calc(var(--tabbar) + var(--safe-bottom));
	}
</style>
