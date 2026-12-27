<!-- What a history page shows in place of its content while it has none. -->
<script lang="ts">
	import Icon from './Icon.svelte';
	import type { ServerData } from './server-data.svelte.ts';

	let { source }: { source: ServerData<unknown> } = $props();
</script>

{#if source.failed}
	<p class="notice body-medium" role="status">
		<Icon name="warning" size={20} /><span class="grow">{source.failed}</span>
		<button class="btn text" type="button" onclick={() => void source.load()}>Retry</button>
	</p>
{:else if source.loading && source.data === null}
	<p class="body-medium muted waiting">Loading…</p>
{/if}

<style>
	.notice {
		display: flex;
		align-items: center;
		gap: 12px;
		margin: 12px 0 0;
		padding: 12px 8px 12px 16px;
		border-radius: var(--radius);
		background: var(--secondary-container);
		color: var(--on-secondary-container);
	}
	.grow {
		flex: 1;
		min-width: 0;
	}
	.notice .btn {
		color: inherit;
		text-decoration: underline;
	}
	.waiting {
		padding: 8px 4px;
	}
</style>
