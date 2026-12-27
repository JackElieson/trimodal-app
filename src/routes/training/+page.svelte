<!--
	Every session, cardio and lifting together, newest first.

	History needs the server, and says so when it cannot be reached.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { formatWhen } from '#lib/logger/model.ts';
	import { logger } from '#lib/logger/store.svelte.ts';
	import type { SessionListItem } from '#lib/server/sessions.ts';
	import { SPORT_LABELS, distanceText, durationText } from '#lib/today/format.ts';
	import Icon from '#lib/ui/Icon.svelte';

	const nowMs = Date.now();
	const units = $derived(logger.context?.units ?? 'metric');

	let sessions = $state<SessionListItem[]>([]);
	let more = $state(false);
	let loading = $state(true);
	let failed = $state(false);

	async function load() {
		loading = true;
		failed = false;
		try {
			const before = sessions.at(-1)?.startMs;
			const response = await fetch(`/api/sessions${before ? `?before=${before}` : ''}`, {
				signal: AbortSignal.timeout(8000)
			});
			const answer = (await response.json()) as { ok?: boolean; sessions?: SessionListItem[]; more?: boolean };
			if (!response.ok || !answer.ok) throw new Error('not the server');
			sessions = [...sessions, ...(answer.sessions ?? [])];
			more = answer.more ?? false;
		} catch {
			failed = true;
		}
		loading = false;
	}

	/** "Back Squat, Bench Press +2" */
	function liftsLine(lifts: string[]): string {
		if (lifts.length === 0) return 'No sets';
		const shown = lifts.slice(0, 2).join(', ');
		return lifts.length > 2 ? `${shown} +${lifts.length - 2}` : shown;
	}

	function detail(session: SessionListItem): string {
		const parts = [durationText(session.durationMin)];
		if (session.watchOnly) parts.unshift('Watch only, no sets');
		if (session.sport && session.distanceMeters !== null && session.distanceMeters > 0) {
			parts.unshift(distanceText(session.distanceMeters, units, session.sport));
		}
		parts.push(`RPE ${session.rpe}${session.estimated ? ', estimated' : ''}`);
		return parts.join(' · ');
	}

	onMount(load);
</script>

<svelte:head><title>Training · Trimodal</title></svelte:head>

<section class="sessions">
	{#if sessions.length > 0}
		<div class="card list">
			{#each sessions as session (session.kind + session.id)}
				<a class="row-btn item" href={session.kind === 'cardio' ? `/session/${session.id}` : `/strength/${session.id}`}>
					<span class="grow">
						<span class="title-small">
							{session.kind === 'cardio' && session.sport ? SPORT_LABELS[session.sport] : 'Lift'} ·
							{formatWhen(session.startMs, nowMs)}
						</span>
						<span class="body-small muted clip">
							{session.kind === 'strength' ? `${liftsLine(session.lifts)} · ` : ''}{detail(session)}
						</span>
					</span>
					<span class="title-small load numeric"><Icon name="bolt" size={14} />{session.srpe}</span>
					<span class="muted"><Icon name="chevron-right" size={20} /></span>
				</a>
			{/each}
		</div>
	{:else if !loading && !failed}
		<p class="body-medium muted empty">Nothing logged yet. Your sessions will be listed here.</p>
	{/if}

	{#if failed}
		<p class="notice body-medium" role="status">
			<Icon name="warning" size={20} /><span class="grow">Can't reach the server, so the list could not be loaded.</span>
			<button class="btn text" type="button" onclick={() => void load()}>Retry</button>
		</p>
	{:else if loading}
		<p class="body-medium muted empty">Loading…</p>
	{:else if more}
		<button class="btn tonal wide more" type="button" onclick={() => void load()}>Show older</button>
	{/if}
</section>

<style>
	.sessions {
		margin-top: 16px;
	}
	.list {
		overflow: hidden;
	}
	.item {
		min-height: 64px;
		border-bottom: 1px solid var(--outline-variant);
	}
	.item:last-child {
		border-bottom: 0;
	}
	.grow {
		flex: 1;
		min-width: 0;
		display: grid;
	}
	.clip {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.load {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		color: var(--primary);
	}
	.empty {
		padding: 8px 4px;
	}
	.more {
		margin-top: 12px;
	}
	.notice {
		display: flex;
		align-items: center;
		gap: 12px;
		margin-top: 12px;
		padding: 12px 8px 12px 16px;
		border-radius: var(--radius);
		background: var(--secondary-container);
		color: var(--on-secondary-container);
	}
	.notice .btn {
		color: inherit;
		text-decoration: underline;
	}
</style>
