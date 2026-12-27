<script lang="ts">
	import { goto } from '$app/navigation';
	import { draftFromSession, exerciseOption } from '#lib/logger/model.ts';
	import { logger, newId } from '#lib/logger/store.svelte.ts';
	import StrengthLogger from '#lib/logger/ui/StrengthLogger.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const back = $derived(`/strength/${data.session.id}`);
	// Everything the athlete can pick now, plus this session's own lifts even if
	// they have since been retired.
	const options = $derived(
		new Map([...data.exercises.map((e) => [e.id, exerciseOption(e, undefined)] as const), ...logger.options])
	);
	const missing = $derived(data.session.sets.some((s) => !options.has(s.exerciseId)));
	const initial = $derived(
		draftFromSession({
			session: data.session,
			units: data.units,
			nowMs: Date.now(),
			key: () => Math.random().toString(36).slice(2, 12)
		})
	);
</script>

<svelte:head><title>Edit session · Trimodal</title></svelte:head>

{#if missing}
	<main class="page stuck">
		<h1 class="title-large">Edit session</h1>
		<p class="body-medium muted">
			One of this session's exercises is missing, so editing it here would drop those sets. Nothing
			has been changed.
		</p>
		<a class="btn tonal" href={back}>Back</a>
	</main>
{:else if logger.context}
	<StrengthLogger
		{initial}
		context={logger.context}
		{options}
		editing
		title="Edit session"
		onsave={async (session) => {
			// A lift added during this edit has to reach the server before the session that uses it.
			await logger.sync();
			try {
				const response = await fetch(`/api/strength-sessions/${session.id}`, {
					method: 'PUT',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify(session)
				});
				const answer = (await response.json()) as { ok?: boolean; message?: string };
				if (!response.ok || !answer.ok) return answer.message ?? 'The server refused that.';
			} catch {
				return "Can't reach the server. Your changes are not saved yet.";
			}
			// "Last time" in the logger may be this session.
			await logger.sync();
			await goto(back, { invalidateAll: true });
		}}
		onclose={() => void goto(back)}
		onbar={(exerciseId, barKg) => logger.enqueue({ kind: 'bar', exerciseId, barKg })}
		oncreate={(exercise) => {
			const id = newId();
			logger.enqueue({ kind: 'exercise', exercise: { id, ...exercise } });
			return id;
		}}
	/>
{:else}
	<main class="page stuck"><p class="body-medium muted">Loading exercises…</p></main>
{/if}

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
