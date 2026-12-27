<!--
	AI model: which model reads a meal from a photo or a description, and how
	this app's server reaches it. The key, when there is one, is typed here and
	goes straight to the server; it is never shown again and never kept on the
	phone.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import type { AiCheck } from '#lib/server/ai/check.ts';
	import type { AiStatus } from '#lib/server/ai/settings.ts';
	import Dialog from '#lib/ui/Dialog.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Sheet from '#lib/ui/Sheet.svelte';

	let status = $state<AiStatus | null>(null);
	let check = $state<AiCheck | null>(null);
	let checking = $state(false);
	let unreachable = $state(false);
	let baseUrl = $state('');
	let model = $state('');
	let apiKey = $state('');
	let keepLoaded = $state(false);
	let busy = $state(false);
	let message = $state<string | null>(null);
	let confirmRemove = $state(false);

	let listing = $state(false);
	let models = $state<string[] | null>(null);
	let choosing = $state(false);

	const fixed = $derived(status?.from === 'env');
	/** The address typed is not the saved one, which the saved key goes with. */
	const movedAway = $derived(
		status?.baseUrl != null && baseUrl.trim().replace(/\/+$/, '') !== status.baseUrl && `${baseUrl.trim().replace(/\/+$/, '')}/v1` !== status.baseUrl
	);

	async function call(path: string, method = 'GET', body?: unknown): Promise<Record<string, unknown> | null> {
		try {
			const response = await fetch(path, {
				method,
				headers: body === undefined ? undefined : { 'content-type': 'application/json' },
				body: body === undefined ? undefined : JSON.stringify(body),
				signal: AbortSignal.timeout(40_000)
			});
			const answer = (await response.json()) as Record<string, unknown> & { ok?: boolean; message?: string; ai?: AiStatus; check?: AiCheck };
			unreachable = false;
			if (answer.ai) status = answer.ai;
			if ('check' in answer || method !== 'GET') check = answer.check ?? null;
			if (!answer.ok) {
				message = answer.message ?? 'The server refused that.';
				return null;
			}
			return answer;
		} catch {
			unreachable = true;
			return null;
		}
	}

	function showSaved() {
		baseUrl = status?.baseUrl ?? '';
		model = status?.model ?? '';
		keepLoaded = status?.keepLoaded ?? false;
		apiKey = '';
	}

	async function runCheck() {
		if (!status?.configured) return;
		checking = true;
		message = null;
		await call('/api/food/ai?check=1');
		checking = false;
	}

	async function load() {
		if (await call('/api/food/ai')) {
			showSaved();
			await runCheck();
		}
	}

	async function save() {
		busy = true;
		checking = true;
		message = null;
		if (await call('/api/food/ai', 'PUT', { baseUrl, model, apiKey, keepLoaded })) showSaved();
		checking = false;
		busy = false;
	}

	async function remove() {
		confirmRemove = false;
		busy = true;
		message = null;
		if (await call('/api/food/ai', 'DELETE')) showSaved();
		busy = false;
	}

	async function listModels() {
		listing = true;
		message = null;
		const answer = await call('/api/food/ai/models', 'POST', { baseUrl, apiKey });
		listing = false;
		if (!answer) return;
		models = answer.models as string[];
		if (models.length === 0) {
			message = 'That server answered, but lists no models. On Ollama one has to be pulled first, for example: ollama pull llama3.2-vision';
			return;
		}
		choosing = true;
	}

	onMount(() => void load());
</script>

<svelte:head><title>AI model · Trimodal</title></svelte:head>

<main class="page ai">
	<div class="appbar">
		<a class="icon-btn" href="/settings" aria-label="Back"><Icon name="chevron-left" /></a>
		<h1 class="title-large name">AI model</h1>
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
				<h2 class="title-medium">{status.model}</h2>
				<p class="body-medium address">{status.baseUrl}</p>
				<p class="body-medium" class:muted={checking || check === null} role="status">
					{#if checking}
						Asking the model server…
					{:else if check}
						{check.message}
					{:else}
						Not checked yet.
					{/if}
				</p>
				<button class="btn tonal" type="button" disabled={busy || checking} onclick={() => void runCheck()}>Check again</button>
			{:else}
				<h2 class="title-medium">No AI model set</h2>
				<p class="body-medium muted">
					Until one is set, a meal is searched for, scanned by its barcode or typed in. Reading one from a photo or a
					description is off.
				</p>
			{/if}
		</section>

		{#if fixed}
			<p class="body-small muted fixed">
				The model is set in this server's environment (TRIMODAL_AI_URL), so it cannot be changed here.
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
				<label class="label-large" for="ai-url">Model server address</label>
				<input
					id="ai-url"
					class="field"
					type="text"
					inputmode="url"
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					placeholder="http://192.168.1.30:11434"
					bind:value={baseUrl}
				/>
				<p class="body-small muted">
					Anything that speaks the OpenAI chat API: Ollama (port 11434), LM Studio (1234), or a hosted service. It
					is this app's server that calls it, so the address is the one that machine is reached at from the
					server. /v1 is added when the address has no path.
				</p>

				<label class="label-large" for="ai-key">API key</label>
				<input
					id="ai-key"
					class="field"
					type="password"
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					placeholder={status.keySaved && !movedAway ? 'Saved. Leave blank to keep it.' : 'None, for a server at home'}
					bind:value={apiKey}
				/>
				{#if status.keySaved && movedAway}
					<p class="body-small muted">The saved key belongs to the address it was saved with, so a new address needs it typed again.</p>
				{/if}

				<label class="label-large" for="ai-model">Model</label>
				<input
					id="ai-model"
					class="field"
					type="text"
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					placeholder="llama3.2-vision"
					bind:value={model}
				/>
				<button class="btn tonal" type="button" disabled={busy || listing || baseUrl.trim() === ''} onclick={() => void listModels()}>
					{listing ? 'Asking the server…' : "List the server's models"}
				</button>
				<p class="body-small muted">Reading a photo needs a model that accepts images.</p>

				<label class="keep body-medium">
					<input type="checkbox" bind:checked={keepLoaded} />
					<span class="grow">
						<span class="title-small">Keep the model loaded</span>
						<span class="body-small muted">
							{#if keepLoaded}
								Loaded when the Add food page opens and held about ten minutes, so the first scan is quick.
							{:else}
								Loaded only when something is scanned and handed back about two minutes after, which frees the
								machine between uses. The first scan takes longer.
							{/if}
						</span>
					</span>
				</label>

				<button class="btn filled wide" type="submit" disabled={busy || baseUrl.trim() === '' || model.trim() === ''}>
					{busy ? 'Saving…' : 'Save and check'}
				</button>
			</form>
			{#if status.configured}
				<button class="btn text remove" type="button" disabled={busy} onclick={() => (confirmRemove = true)}>Remove the AI model</button>
			{/if}
		{/if}

		<h2 class="section-label heading">What is sent</h2>
		<section class="card block body-medium">
			<p>
				A photo is shrunk on this phone, sent through this app's server to the model, and dropped once the model has
				answered. A description is sent the same way. Neither is kept, and nothing else from the log goes with them.
			</p>
			<p>
				The key stays on the server: it is not in the database and is never sent to this phone. Vitto's other two
				choices, Anthropic and Gemini, are not built here.
			</p>
		</section>
	{/if}
</main>

<Sheet bind:open={choosing} label="Models on the server" tall>
	<div class="models">
		<h2 class="title-medium">Models on the server</h2>
		<div class="card list">
			{#each models ?? [] as name (name)}
				<button
					class="row-btn item"
					type="button"
					aria-pressed={name === model.trim()}
					onclick={() => {
						model = name;
						choosing = false;
					}}
				>
					<span class="grow title-small">{name}</span>
					{#if name === model.trim()}<span class="on"><Icon name="check" size={20} /></span>{/if}
				</button>
			{/each}
		</div>
		<div class="row-end"><button class="btn text" type="button" onclick={() => (choosing = false)}>Cancel</button></div>
	</div>
</Sheet>

<Dialog bind:open={confirmRemove} title="Remove the AI model?">
	<p class="body-medium">Reading a meal from a photo or a description stops until one is set again.</p>
	{#snippet actions()}
		<button class="btn text" type="button" onclick={() => (confirmRemove = false)}>Cancel</button>
		<button class="btn text" type="button" onclick={() => void remove()}>Remove</button>
	{/snippet}
</Dialog>

<style>
	.ai {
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
	.keep {
		display: flex;
		align-items: flex-start;
		gap: 12px;
		padding: 4px 0;
		cursor: pointer;
	}
	.keep input {
		width: 22px;
		height: 22px;
		margin-top: 2px;
		accent-color: var(--primary);
		flex: none;
	}
	.grow {
		flex: 1;
		min-width: 0;
		display: grid;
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
	.remove {
		margin-top: 16px;
	}
	.models {
		flex: 1;
		min-height: 0;
		display: grid;
		grid-template-rows: auto 1fr auto;
		gap: 10px;
		padding: 8px 16px calc(12px + var(--safe-bottom));
	}
	.models h2 {
		margin: 0;
	}
	.list {
		overflow-y: auto;
		background: var(--surface-container);
	}
	.item {
		min-height: 52px;
		border-bottom: 1px solid var(--outline-variant);
	}
	.item:last-child {
		border-bottom: 0;
	}
	.on {
		color: var(--primary);
	}
	.row-end {
		display: flex;
		justify-content: flex-end;
	}
</style>
