<!--
	The workout in progress, shown wherever else in the app the athlete is.
	Tapping it goes back to the logger; the cross throws the session away.
-->
<script lang="ts">
	import Dialog from '../../ui/Dialog.svelte';
	import Icon from '../../ui/Icon.svelte';
	import { clockTime, draftTitle, formatWhen, readClock, setCount, shortDuration, type ExerciseOption, type LoggerDraft } from '../model.ts';

	let {
		draft,
		options,
		aboveTabs = false,
		ondiscard
	}: {
		draft: LoggerDraft;
		options: ReadonlyMap<string, ExerciseOption>;
		/** Whether the tab bar is on screen, so this sits on top of it rather than at the bottom. */
		aboveTabs?: boolean;
		ondiscard: () => void;
	} = $props();

	let nowMs = $state(Date.now());
	let confirming = $state(false);

	$effect(() => {
		const timer = setInterval(() => (nowMs = Date.now()), 30_000);
		return () => clearInterval(timer);
	});

	const title = $derived(draftTitle(draft, options));
	const sets = $derived(setCount(draft));
	const setsLabel = $derived(`${sets} ${sets === 1 ? 'set' : 'sets'}`);
	const clock = $derived(readClock(draft, nowMs));
	const length = $derived(draft.durationIsOwn ? draft.durationMin : clock.minutes);
	// Today's time is enough on its own; an older one needs its day.
	const since = $derived(
		new Date(clock.endMs).toDateString() === new Date(nowMs).toDateString()
			? clockTime(new Date(clock.endMs))
			: formatWhen(clock.endMs, nowMs).replace(/^[TY]/, (c) => c.toLowerCase())
	);
	const status = $derived(
		clock.stopped ? `${shortDuration(length)} · nothing logged since ${since}` : shortDuration(length)
	);
</script>

<div class="bar" class:above-tabs={aboveTabs}>
	<a class="resume" href="/log" aria-label="Resume {title}, {setsLabel}, {status}">
		<Icon name="dumbbell" size={18} />
		<span class="words">
			<span class="label-large title">{title}</span>
			<span class="label-small detail">{setsLabel} · {status}</span>
		</span>
	</a>
	<button class="icon-btn" type="button" aria-label="Discard session" onclick={() => (confirming = true)}>
		<Icon name="close" size={20} />
	</button>
</div>

<Dialog bind:open={confirming} title="Discard this session?">
	<p>{sets === 1 ? '1 set is' : `${sets} sets are`} logged and not saved. This cannot be undone.</p>
	{#snippet actions()}
		<button class="btn text" type="button" onclick={() => (confirming = false)}>Keep</button>
		<button
			class="btn text danger"
			type="button"
			onclick={() => {
				confirming = false;
				ondiscard();
			}}
		>
			Discard
		</button>
	{/snippet}
</Dialog>

<style>
	.bar {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 2;
		display: flex;
		align-items: center;
		max-width: var(--page);
		margin: 0 auto;
		padding: 10px 8px calc(10px + var(--safe-bottom)) 16px;
		background: var(--secondary-container);
		color: var(--on-secondary-container);
	}
	.bar.above-tabs {
		bottom: calc(var(--tabbar) + var(--safe-bottom));
		padding-bottom: 10px;
	}
	.resume {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.words {
		display: grid;
		min-width: 0;
	}
	.title {
		font-weight: 700;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.detail {
		opacity: 0.8;
		letter-spacing: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.icon-btn {
		color: inherit;
	}
</style>
