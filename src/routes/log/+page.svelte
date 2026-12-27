<script lang="ts">
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import type { LoggerRoutine } from '#lib/logger/context.ts';
	import { newDraft, reviveDraft, type LoggerDraft } from '#lib/logger/model.ts';
	import { logger, newId } from '#lib/logger/store.svelte.ts';
	import StrengthLogger from '#lib/logger/ui/StrengthLogger.svelte';

	// The session this page opened with. Worked out once, and again only if
	// something other than this logger rewrote the stored draft.
	let opened = $state.raw<{ initial: LoggerDraft; routine: LoggerRoutine | null; revision: number } | null>(null);

	// Once the session is saved it is no longer a draft, whatever the logger
	// reports on its way out.
	let saved = false;

	// A routine this phone has not heard of yet is asked for once before the
	// session opens without it.
	let askedForRoutine = false;
	let asked = $state(0);

	$effect(() => {
		const revision = logger.draftRevision;
		void asked;
		if (!logger.ready || !logger.context) return;
		if (opened && opened.revision === revision) return;
		opened = untrack(() => {
			const context = logger.context!;
			// A session in progress always comes first: starting another must not replace it.
			const stored = reviveDraft(logger.draft, logger.options, context.units);
			if (stored) return { initial: stored, routine: null, revision };

			const routineId = page.url.searchParams.get('routine');
			const routine = context.routines.find((r) => r.id === routineId) ?? null;
			if (routineId && !routine && !askedForRoutine) {
				askedForRoutine = true;
				void logger.sync().finally(() => asked++);
				return null;
			}
			// `start` and `minutes`: sets for a workout the watch already recorded.
			// Starting the session where the watch did is what lets the two be matched.
			const start = Number(page.url.searchParams.get('start'));
			const minutes = Number(page.url.searchParams.get('minutes'));
			const past =
				Number.isFinite(start) && start > 0 && Number.isFinite(minutes) && minutes >= 1
					? { startMs: start, durationMin: Math.round(minutes) }
					: null;
			return {
				initial: newDraft({
					sessionId: newId(),
					units: context.units,
					nowMs: Date.now(),
					title: routine?.name ?? null,
					past
				}),
				routine,
				revision
			};
		});
	});
</script>

<svelte:head><title>Log strength · Trimodal</title></svelte:head>

{#if opened && logger.context}
	{#key opened.revision}
		<StrengthLogger
			initial={opened.initial}
			routine={opened.routine}
			context={logger.context}
			options={logger.options}
			title={opened.initial.title ?? 'Log strength'}
			onchange={(draft) => {
				if (!saved) logger.setDraft(draft);
			}}
			onsave={(session) => {
				// Saved on the phone first; the server gets it now if it can be
				// reached and later if it cannot.
				saved = true;
				logger.enqueue({ kind: 'session', session });
				logger.setDraft(null);
				void goto('/');
			}}
			onclose={() => void goto('/')}
			onbar={(exerciseId, barKg) => logger.enqueue({ kind: 'bar', exerciseId, barKg })}
			oncreate={(exercise) => {
				const id = newId();
				logger.enqueue({ kind: 'exercise', exercise: { id, ...exercise } });
				return id;
			}}
		/>
	{/key}
{:else}
	<main class="page waiting">
		{#if !logger.ready || logger.reachable !== false}
			<p class="body-medium muted">Loading exercises…</p>
		{:else}
			<h1 class="title-large">Can't reach the server</h1>
			<p class="body-medium muted">
				This phone has no saved copy of your exercises yet, so the logger cannot open without the
				server. Open it once with a connection and it will work without one after that.
			</p>
			<button class="btn tonal" type="button" onclick={() => void logger.sync()}>Try again</button>
			<a class="btn text" href="/">Back</a>
		{/if}
	</main>
{/if}

<style>
	.waiting {
		display: grid;
		align-content: center;
		justify-items: center;
		gap: 16px;
		padding: 24px;
		text-align: center;
	}
</style>
