<!--
	The way between the app's top-level places, and the two things logged by
	hand: a lifting session and food. Cardio comes from the watch, so the plus
	offers those two and nothing else.
-->
<script lang="ts">
	import Icon from './Icon.svelte';
	import Sheet from './Sheet.svelte';

	let { path, resuming = false }: { path: string; resuming?: boolean } = $props();

	const tabs = [
		{ href: '/', label: 'Today', icon: 'today', on: (p: string) => p === '/' },
		{ href: '/training', label: 'Training', icon: 'insights', on: (p: string) => p.startsWith('/training') },
		{ href: '/food', label: 'Food', icon: 'food', on: (p: string) => p.startsWith('/food') }
	] as const;

	let adding = $state(false);
</script>

<nav class="tabbar" aria-label="Main">
	{#each tabs as tab (tab.href)}
		<a class="tab" class:on={tab.on(path)} href={tab.href} aria-current={tab.on(path) ? 'page' : undefined}>
			<Icon name={tab.icon} size={22} /><span class="label-small">{tab.label}</span>
		</a>
	{/each}
	<button class="plus" type="button" aria-label="Add" aria-haspopup="dialog" onclick={() => (adding = true)}>
		<Icon name={resuming ? 'dumbbell' : 'add'} size={26} />
	</button>
</nav>

<Sheet bind:open={adding} label="Add">
	<div class="choices">
		<a class="row-btn choice" href="/log" aria-label={resuming ? 'Resume session' : 'Log strength'} onclick={() => (adding = false)}>
			<span class="badge"><Icon name="dumbbell" size={22} /></span>
			<span class="grow">
				<span class="title-small">{resuming ? 'Resume the lifting session' : 'Lifting session'}</span>
				<span class="body-small muted">{resuming ? 'Pick up where the sets left off' : 'Log it set by set'}</span>
			</span>
		</a>
		<a class="row-btn choice" href="/food/add" aria-label="Log food" onclick={() => (adding = false)}>
			<span class="badge"><Icon name="food" size={22} /></span>
			<span class="grow">
				<span class="title-small">Food</span>
				<span class="body-small muted">Add a meal to today</span>
			</span>
		</a>
	</div>
</Sheet>

<style>
	.tabbar {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 2;
		display: grid;
		grid-template-columns: 1fr 1fr 1fr auto;
		align-items: center;
		max-width: var(--page);
		height: calc(var(--tabbar) + var(--safe-bottom));
		margin: 0 auto;
		padding: 0 12px var(--safe-bottom);
		background: var(--surface-container);
		border-top: 1px solid var(--outline-variant);
	}
	.tab {
		display: grid;
		justify-items: center;
		gap: 2px;
		padding: 8px 0;
		color: var(--on-surface-variant);
		text-decoration: none;
	}
	.tab.on {
		color: var(--primary);
	}
	.tab.on .label-small {
		font-weight: 700;
	}
	.plus {
		display: grid;
		place-items: center;
		width: 52px;
		height: 52px;
		margin: 0 4px 0 8px;
		border-radius: 50%;
		background: var(--primary);
		color: var(--on-primary);
	}
	.plus:active {
		opacity: 0.85;
	}
	.choices {
		display: grid;
		padding: 0 0 12px;
	}
	.choice {
		min-height: 68px;
		gap: 16px;
		padding: 8px 20px;
	}
	.badge {
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border-radius: 50%;
		background: var(--secondary-container);
		color: var(--on-secondary-container);
	}
	.grow {
		display: grid;
	}
</style>
