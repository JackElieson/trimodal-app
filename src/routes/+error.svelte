<script lang="ts">
	import { page } from '$app/state';
	import { logger } from '#lib/logger/store.svelte.ts';
</script>

<main class="page stuck">
	{#if page.status === 404}
		<h1 class="title-large">Not here</h1>
		<p class="body-medium muted">{page.error?.message}</p>
		<a class="btn tonal" href="/">Home</a>
	{:else}
		<h1 class="title-large">Can't reach the server</h1>
		<p class="body-medium muted">
			This page needs it. You can still log a workout: it is kept on this phone and sent when the
			server is back.
		</p>
		<a class="btn filled" href="/log">{logger.draft ? 'Resume session' : 'Log strength'}</a>
		<button class="btn text" type="button" onclick={() => location.reload()}>Try again</button>
		<a class="btn text" href="/" aria-label="Back to home">Home</a>
	{/if}
</main>

<style>
	.stuck {
		display: grid;
		align-content: center;
		justify-items: center;
		gap: 16px;
		padding: 24px;
		text-align: center;
	}
</style>
