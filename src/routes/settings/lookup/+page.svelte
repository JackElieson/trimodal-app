<!--
	Food lookup: where the lookup server is, and the token it asks for. Both are
	typed here by the athlete and go straight to this app's server, which does
	the asking; the token is never shown again and never kept on the phone.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import type { LookupCheck } from '#lib/server/lookup/client.ts';
	import type { LookupStatus } from '#lib/server/lookup/settings.ts';
	import Dialog from '#lib/ui/Dialog.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	let status = $state<LookupStatus | null>(null);
	let check = $state<LookupCheck | null>(null);
	let checking = $state(false);
	let unreachable = $state(false);
	let url = $state('');
	let token = $state('');
	let busy = $state(false);
	let message = $state<string | null>(null);
	let confirmRemove = $state(false);

	const fixed = $derived(status?.from === 'env');
	/** The address typed is not the saved one, which the saved token goes with. */
	const movedAway = $derived(status?.url != null && url.trim().replace(/\/+$/, '') !== status.url);

	async function call(path: string, method = 'GET', body?: unknown): Promise<boolean> {
		try {
			const response = await fetch(path, {
				method,
				headers: body === undefined ? undefined : { 'content-type': 'application/json' },
				body: body === undefined ? undefined : JSON.stringify(body),
				// A lookup server that does not answer is waited on twice before the check gives up.
				signal: AbortSignal.timeout(40_000)
			});
			const answer = (await response.json()) as { ok?: boolean; message?: string; lookup?: LookupStatus; check?: LookupCheck };
			unreachable = false;
			if (answer.lookup) status = answer.lookup;
			check = answer.check ?? null;
			if (!answer.ok) {
				message = answer.message ?? 'The server refused that.';
				return false;
			}
			return true;
		} catch {
			unreachable = true;
			return false;
		}
	}

	async function runCheck() {
		if (!status?.configured) return;
		checking = true;
		message = null;
		await call('/api/food/lookup?check=1');
		checking = false;
	}

	async function load() {
		if (await call('/api/food/lookup')) {
			url = status?.url ?? '';
			await runCheck();
		}
	}

	async function save() {
		busy = true;
		checking = true;
		message = null;
		if (await call('/api/food/lookup', 'PUT', { url, token })) {
			token = '';
			url = status?.url ?? url;
		}
		checking = false;
		busy = false;
	}

	async function remove() {
		confirmRemove = false;
		busy = true;
		message = null;
		if (await call('/api/food/lookup', 'DELETE')) {
			url = '';
			token = '';
		}
		busy = false;
	}

	onMount(() => void load());
</script>

<svelte:head><title>Food lookup · Trimodal</title></svelte:head>

<main class="page lookup">
	<div class="appbar">
		<a class="icon-btn" href="/settings" aria-label="Back"><Icon name="chevron-left" /></a>
		<h1 class="title-large name">Food lookup</h1>
	</div>

	{#if unreachable}
		<p class="notice body-medium" role="status">
			<Icon name="warning" size={20} /><span class="grow">Can't reach the server.</span>
			<button class="btn text" type="button" onclick={() => void load()}>Retry</button>
		</p>
	{/if}
	{#if message}<p class="notice error body-medium" role="alert"><span class="grow">{message}</span></p>{/if}

	{#if status === null}
		{#if !unreachable}<p class="body-medium muted">Loading…</p>{/if}
	{:else}
		<section class="card block">
			{#if status.configured}
				<h2 class="title-medium">Lookup server set</h2>
				<p class="body-medium address">{status.url}</p>
				<p class="body-medium" class:muted={checking || check === null} role="status">
					{#if checking}
						Asking it…
					{:else if check}
						{check.message}
					{:else}
						Not checked yet.
					{/if}
				</p>
				<button class="btn tonal" type="button" disabled={busy || checking} onclick={() => void runCheck()}>Check again</button>
			{:else}
				<h2 class="title-medium">No lookup server set</h2>
				<p class="body-medium muted">
					Until one is set, food is typed in or logged again from what was eaten before. Search and barcodes are off.
				</p>
			{/if}
		</section>

		{#if fixed}
			<p class="body-small muted fixed">
				The lookup server is set in this server's environment (TRIMODAL_LOOKUP_URL), so it cannot be changed here.
			</p>
		{:else}
			<h2 class="section-label heading">{status.configured ? 'Change it' : 'Set it'}</h2>
			<form
				class="card block"
				onsubmit={(e) => {
					e.preventDefault();
					void save();
				}}
			>
				<label class="label-large" for="lookup-url">Server address</label>
				<input
					id="lookup-url"
					class="field"
					type="text"
					inputmode="url"
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					placeholder="http://192.168.1.20:8787"
					bind:value={url}
				/>
				<p class="body-small muted">
					The address this app's server reaches the lookup server at. When both run in containers on one box,
					that is the box's own address and the lookup server's port, not localhost.
				</p>
				<label class="label-large" for="lookup-token">Token</label>
				<input
					id="lookup-token"
					class="field"
					type="password"
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					placeholder={status.tokenSaved && !movedAway ? 'Saved. Leave blank to keep it.' : ''}
					bind:value={token}
				/>
				<p class="body-small muted">
					The LOOKUP_TOKEN the lookup server was started with.
					{#if !status.tokenSaved}
						Leave blank if it has none.
					{:else if movedAway}
						The saved one belongs to the address above it was saved with, so a new address needs it typed again.
					{:else}
						One is saved.
					{/if}
				</p>
				<button class="btn filled wide" type="submit" disabled={busy || url.trim() === ''}>
					{busy ? 'Saving…' : 'Save and check'}
				</button>
			</form>
			{#if status.configured}
				<button class="btn text remove" type="button" disabled={busy} onclick={() => (confirmRemove = true)}>
					Remove the lookup server
				</button>
			{/if}
		{/if}

		<h2 class="section-label heading">What it is</h2>
		<section class="card block body-medium">
			<p>
				The lookup server is vitto-lookup, the food database proxy from Vitto. It holds the FatSecret
				credentials and keeps every food it has looked up, so a food asked for twice is answered from its own copy.
			</p>
			<p>
				This app's server sends it the words searched for and the barcodes scanned, and nothing else. The
				token stays on the server: it is not in the database and is never sent to this phone.
			</p>
		</section>
	{/if}
</main>

<Dialog bind:open={confirmRemove} title="Remove the lookup server?">
	<p class="body-medium">
		Search and barcodes stop until one is set again. Meals already logged keep their figures.
	</p>
	{#snippet actions()}
		<button class="btn text" type="button" onclick={() => (confirmRemove = false)}>Cancel</button>
		<button class="btn text" type="button" onclick={() => void remove()}>Remove</button>
	{/snippet}
</Dialog>

<style>
	.lookup {
		padding: var(--safe-top) 16px 32px;
	}
	.appbar {
		display: flex;
		align-items: center;
		gap: 4px;
		height: 56px;
		margin: 0 -12px 4px;
	}
	.name {
		flex: 1;
	}
	.block {
		display: grid;
		gap: 12px;
		padding: 16px;
	}
	.block p {
		margin: 0;
	}
	.block .btn.tonal {
		justify-self: start;
	}
	.address {
		overflow-wrap: anywhere;
		font-weight: 600;
	}
	.heading {
		margin: 24px 4px 8px;
	}
	.fixed {
		margin: 12px 4px 0;
	}
	.notice {
		display: flex;
		align-items: center;
		gap: 12px;
		margin: 0 0 12px;
		padding: 12px 16px;
		border-radius: 16px;
		background: var(--surface-container-high);
	}
	.notice.error {
		background: var(--error-container);
		color: var(--on-error-container);
	}
	.grow {
		flex: 1;
		min-width: 0;
	}
	.remove {
		margin-top: 16px;
	}
</style>
