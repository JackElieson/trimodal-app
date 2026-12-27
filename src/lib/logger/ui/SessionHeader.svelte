<!--
	The session's own numbers, pinned above the sets: when it started, how long
	it has run, how hard it was, and the load those make. Collapsed to one line
	until it is opened.
-->
<script lang="ts">
	import Dialog from '../../ui/Dialog.svelte';
	import Icon from '../../ui/Icon.svelte';
	import NumberDialog from '../../ui/NumberDialog.svelte';
	import {
		MAX_DURATION,
		MIN_DURATION,
		RPE_WORDS,
		clockTime,
		formatWhen,
		rpeSourceLabel,
		stopwatch,
		type ClockReading
	} from '../model.ts';
	import type { SessionRpeSource } from '../../core/strength/session-rpe.ts';

	let {
		startMs,
		nowMs,
		durationMin,
		clock,
		rpe,
		rpeSource,
		volumeLabel,
		future,
		onstart,
		onduration,
		onrpe
	}: {
		startMs: number;
		nowMs: number;
		durationMin: number;
		/** The live clock, or null when the duration is a number the athlete set. */
		clock: ClockReading | null;
		rpe: number;
		rpeSource: SessionRpeSource;
		volumeLabel: string | null;
		/** The start time is later than now: the header stays open until it is fixed. */
		future: boolean;
		onstart: (ms: number) => void;
		onduration: (minutes: number) => void;
		onrpe: (rpe: number) => void;
	} = $props();

	let opened = $state(false);
	let editingDuration = $state(false);
	let editingStart = $state(false);
	let startText = $state('');

	const open = $derived(opened || future);
	const running = $derived(clock !== null && !clock.stopped);
	const elapsed = $derived(clock !== null && running ? stopwatch(clock.seconds) : `${durationMin} min`);
	const sourceLabel = $derived(rpeSourceLabel(rpeSource) ?? RPE_WORDS[rpe]);

	const pad = (n: number) => String(n).padStart(2, '0');
	/** An instant as the value a datetime-local field takes, on this device's clock. */
	function localInput(ms: number): string {
		const d = new Date(ms);
		return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
	}
</script>

<header class="header">
	<button
		class="summary"
		type="button"
		disabled={future}
		aria-expanded={open}
		aria-label={open ? 'Hide session' : 'Edit session'}
		onclick={() => (opened = !opened)}
	>
		<span class="muted"><Icon name="clock" size={16} /></span>
		<span class="label-large muted line">
			{#if open}Session{:else}{formatWhen(startMs, nowMs)}&nbsp; · &nbsp;<span class="numeric">{elapsed}</span>&nbsp; · &nbsp;RPE {rpe}{/if}
		</span>
		<span class="load title-small numeric" aria-label="Session load {durationMin * rpe}, {durationMin} minutes times RPE {rpe}">
			<Icon name="bolt" size={16} />{durationMin * rpe}
		</span>
		{#if !future}<span class="muted"><Icon name={open ? 'chevron-up' : 'chevron-down'} size={20} /></span>{/if}
	</button>

	{#if volumeLabel}<p class="volume body-small muted numeric">{volumeLabel}</p>{/if}

	{#if open}
		<div class="body">
			<button
				class="edit-row"
				type="button"
				onclick={() => {
					startText = localInput(startMs);
					editingStart = true;
				}}
			>
				<span class="label-large">Started</span>
				<span class="value body-medium">{formatWhen(startMs, nowMs)}</span>
				<span class="chev"><Icon name="chevron-right" size={20} /></span>
			</button>
			<button class="edit-row" type="button" onclick={() => (editingDuration = true)}>
				<span class="label-large">Duration</span>
				<span class="value body-medium numeric">
					{#if clock === null}
						{durationMin} min
					{:else if clock.stopped}
						{durationMin} min · nothing logged since {clockTime(new Date(clock.endMs))}
					{:else}
						{stopwatch(clock.seconds)} · running
					{/if}
				</span>
				<span class="chev"><Icon name="chevron-right" size={20} /></span>
			</button>

			<div class="effort">
				<span class="label-large">Overall effort</span>
				<span class="body-small muted">{rpe} · {sourceLabel}</span>
			</div>
			<input
				class="slider"
				type="range"
				min="1"
				max="10"
				step="1"
				value={rpe}
				aria-label="Overall effort, RPE"
				aria-valuetext="{rpe}, {RPE_WORDS[rpe]}"
				oninput={(e) => onrpe(Number(e.currentTarget.value))}
			/>

			{#if future}
				<p class="warning body-small error-text"><Icon name="warning" size={18} /> This start time is in the future.</p>
			{/if}
		</div>
	{/if}
</header>

<NumberDialog
	bind:open={editingDuration}
	title="Session length"
	unit="min"
	value={durationMin}
	min={MIN_DURATION}
	max={MAX_DURATION}
	onset={onduration}
/>

<Dialog bind:open={editingStart} title="Started">
	<input class="field" type="datetime-local" bind:value={startText} max={localInput(nowMs)} aria-label="Started" />
	{#snippet actions()}
		<button class="btn text" type="button" onclick={() => (editingStart = false)}>Cancel</button>
		<button
			class="btn filled"
			type="button"
			onclick={() => {
				const ms = new Date(startText).getTime();
				if (Number.isFinite(ms)) onstart(ms);
				editingStart = false;
			}}
		>
			Set
		</button>
	{/snippet}
</Dialog>

<style>
	.header {
		background: var(--surface-container-low);
		border-bottom: 1px solid var(--outline-variant);
	}
	.summary {
		display: flex;
		align-items: center;
		gap: 6px;
		width: 100%;
		min-height: var(--touch);
		padding: 8px 12px 8px 16px;
		text-align: left;
		color: inherit;
	}
	.line {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.load {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		color: var(--primary);
		font-weight: 800;
	}
	.volume {
		padding: 0 16px 8px 38px;
		margin-top: -4px;
	}
	.body {
		padding: 0 16px 12px;
	}
	.edit-row {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		min-height: var(--touch);
		text-align: left;
	}
	.value {
		flex: 1;
		text-align: right;
		font-weight: 600;
	}
	.chev {
		color: var(--on-surface-variant);
		opacity: 0.7;
	}
	.effort {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		margin-top: 8px;
	}
	.slider {
		width: 100%;
		height: var(--touch);
		margin: 0;
		accent-color: var(--primary);
	}
	.warning {
		display: flex;
		align-items: center;
		gap: 6px;
	}
</style>
