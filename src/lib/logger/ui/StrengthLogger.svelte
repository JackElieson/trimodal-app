<!--
	The strength logger: a session being logged set by set, or a saved one being
	edited. It owns the session while it is open; the page around it decides
	where that session is kept and where it goes when it is saved.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import type { ExerciseCategory, LoadingType, SetType } from '../../core/enums.ts';
	import type { Region } from '../../core/load/modality-regions.ts';
	import { solvePlates } from '../../core/strength/plate-math.ts';
	import Dialog from '../../ui/Dialog.svelte';
	import Icon from '../../ui/Icon.svelte';
	import Sheet from '../../ui/Sheet.svelte';
	import Stepper from '../../ui/Stepper.svelte';
	import type { LoggerContext } from '../context.ts';
	import {
		MAX_DURATION,
		MIN_DURATION,
		addSet,
		barAndPlates,
		blockRpe,
		blockStats,
		canSave,
		clampDuration,
		durationDoubt,
		exerciseOption,
		fmtWeight,
		isFuture,
		newBlock,
		readClock,
		removeSet,
		saveLabel,
		setBlockRpe,
		shortDuration,
		syncClock,
		syncRpe,
		toKg,
		toSessionInput,
		touch,
		unitLabel,
		volumeLabel,
		type DurationDoubt,
		type ExerciseOption,
		type LoggerDraft
	} from '../model.ts';
	import { foldExerciseName, type StrengthSessionInput } from '../wire.ts';
	import BlockCard from './BlockCard.svelte';
	import ExerciseEditor from './ExerciseEditor.svelte';
	import ExercisePicker from './ExercisePicker.svelte';
	import LiftEffortSheet from './LiftEffortSheet.svelte';
	import PlateSheet from './PlateSheet.svelte';
	import SessionHeader from './SessionHeader.svelte';

	let {
		initial,
		context,
		options,
		editing = false,
		title,
		routine = null,
		onchange,
		onsave,
		onclose,
		onbar,
		oncreate
	}: {
		/** The session to open with: new, resumed, or a saved one being edited. */
		initial: LoggerDraft;
		context: LoggerContext;
		options: ReadonlyMap<string, ExerciseOption>;
		editing?: boolean;
		title: string;
		/** A routine to lay out when the session opens empty. */
		routine?: { items: { exerciseId: string; targetSets: number; targetReps: number | null }[] } | null;
		/** The session as it now stands, or null once there is nothing in it. Not called when editing. */
		onchange?: (draft: LoggerDraft | null) => void;
		/** Saves the session. Resolves to a sentence when it could not be saved. */
		onsave: (session: StrengthSessionInput) => Promise<string | void> | string | void;
		onclose: () => void;
		/** The athlete changed the bar an exercise is loaded on, in kg. */
		onbar: (exerciseId: string, barKg: number) => void;
		/** Adds a lift the library does not have and returns its id. */
		oncreate: (exercise: { name: string; region: Region; category: ExerciseCategory; loadingType: LoadingType }) => string;
	} = $props();

	const key = () => Math.random().toString(36).slice(2, 12);

	// The session is this component's from here on: the caller's copy is a starting point.
	const draft: LoggerDraft = $state(untrack(() => $state.snapshot(initial) as LoggerDraft));
	let nowMs = $state(Date.now());
	let saving = $state(false);

	// Lifts added in this sitting, so a block can be built before the caller's list catches up.
	const added = new Map<string, ExerciseOption>();
	const optionFor = (id: string) => options.get(id) ?? added.get(id);
	const lastFor = (id: string) => (Object.hasOwn(context.last, id) ? context.last[id] : undefined);

	const units = $derived(draft.units);
	const unit = $derived(unitLabel(draft.units));
	const future = $derived(isFuture(draft, nowMs));
	const clock = $derived(editing || draft.durationIsOwn ? null : readClock(draft, nowMs));
	const takenNames = $derived(new Set([...options.values()].map((e) => foldExerciseName(e.name))));

	// A routine lays its lifts out once, when the session opens with nothing in it.
	untrack(() => {
		if (routine && draft.blocks.length === 0) {
			for (const item of routine.items) {
				const exercise = optionFor(item.exerciseId);
				// A lift that has since left the library is skipped.
				if (!exercise) continue;
				draft.blocks.push(
					newBlock({
						exercise,
						last: lastFor(exercise.id),
						units: draft.units,
						key,
						targetSets: item.targetSets,
						targetReps: item.targetReps
					})
				);
			}
		}
		if (!editing) {
			syncRpe(draft, context.bestE1rmKg);
			syncClock(draft, nowMs);
		}
	});

	// The clock. An edit has none: its duration is a fact about a session that is over.
	$effect(() => {
		if (editing) return;
		const tick = () => {
			if (saving) return;
			nowMs = Date.now();
			syncClock(draft, nowMs);
		};
		const timer = setInterval(tick, 1000);
		document.addEventListener('visibilitychange', tick);
		return () => {
			clearInterval(timer);
			document.removeEventListener('visibilitychange', tick);
		};
	});

	// Every change is stored as it happens, so nothing typed can be lost to a
	// phone call, a locked screen or a tab the browser threw away.
	// Not once it is being saved: from then on it is a session, and reporting
	// it again would bring it back as a draft.
	$effect(() => {
		if (editing || saving) return;
		const snapshot = $state.snapshot(draft) as LoggerDraft;
		untrack(() => onchange?.(snapshot.blocks.length > 0 ? snapshot : null));
	});

	/** Runs a change to the session and everything that follows from one. */
	function change(run: () => void) {
		run();
		if (editing) return;
		nowMs = Date.now();
		touch(draft, nowMs);
		syncRpe(draft, context.bestE1rmKg);
		syncClock(draft, nowMs);
	}

	const findSet = (blockKey: string, setKey: string) =>
		draft.blocks.find((b) => b.key === blockKey)?.sets.find((s) => s.key === setKey);

	// ---- sheets and dialogs ------------------------------------------------------

	let picking = $state(false);
	let creating = $state(false);
	let createSeed = $state('');
	let effortFor = $state<string | null>(null);
	let menuFor = $state<{ blockKey: string; setKey: string } | null>(null);
	let platesFor = $state<{ blockKey: string; setKey: string } | null>(null);
	let doubt = $state<DurationDoubt | null>(null);
	let confirmMinutes = $state(MIN_DURATION);
	let toast = $state<string | null>(null);
	let toastTimer: ReturnType<typeof setTimeout> | undefined;

	function say(message: string) {
		toast = message;
		clearTimeout(toastTimer);
		toastTimer = setTimeout(() => (toast = null), 4000);
	}

	const effortBlock = $derived(draft.blocks.find((b) => b.key === effortFor));
	const menuBlock = $derived(draft.blocks.find((b) => b.key === menuFor?.blockKey));
	const menuSet = $derived(menuBlock?.sets.find((s) => s.key === menuFor?.setKey));
	const menuKit = $derived(menuBlock ? kitFor(menuBlock.exerciseId) : null);
	const platesBlock = $derived(draft.blocks.find((b) => b.key === platesFor?.blockKey));
	const platesSet = $derived(platesBlock?.sets.find((s) => s.key === platesFor?.setKey));
	const platesKit = $derived(platesBlock ? kitFor(platesBlock.exerciseId) : null);

	/** The bar and plates for a lift, or null when plate math does not apply to it. */
	function kitFor(exerciseId: string) {
		const exercise = optionFor(exerciseId);
		if (!exercise || !exercise.isBarbell || exercise.isBodyweight) return null;
		const kit = barAndPlates(context, exerciseId);
		return kit.plates.length > 0 ? kit : null;
	}

	function showPlates(blockKey: string, setKey: string) {
		const block = draft.blocks.find((b) => b.key === blockKey);
		const set = block?.sets.find((s) => s.key === setKey);
		const kit = block ? kitFor(block.exerciseId) : null;
		if (!set || !kit) return;
		if (!solvePlates({ target: set.weight, bar: kit.bar, plates: kit.plates })) {
			say(`${fmtWeight(set.weight)} ${unit} is under your ${fmtWeight(kit.bar)} ${unit} bar.`);
			return;
		}
		platesFor = { blockKey, setKey };
	}

	function addExercise(exercise: ExerciseOption) {
		change(() => {
			draft.blocks.push(newBlock({ exercise, last: lastFor(exercise.id), units: draft.units, key }));
		});
	}

	const TYPE_CHOICES: { type: SetType; label: string }[] = [
		{ type: 'working', label: 'Normal set' },
		{ type: 'warmup', label: 'Warm-up' },
		{ type: 'drop', label: 'Drop set' }
	];

	// ---- saving ------------------------------------------------------------------

	async function finish() {
		saving = true;
		const error = await onsave(toSessionInput($state.snapshot(draft) as LoggerDraft));
		if (typeof error === 'string') {
			saving = false;
			say(error);
		}
	}

	function submit() {
		nowMs = Date.now();
		if (saving || !canSave(draft, nowMs)) return;
		if (!editing) syncClock(draft, nowMs);
		const question = durationDoubt(draft, { nowMs, editing });
		if (question) {
			confirmMinutes = question.proposed;
			doubt = question;
			return;
		}
		void finish();
	}

	const plural = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;
</script>

<div class="page logger">
	<div class="top">
		<div class="appbar">
			<button class="icon-btn" type="button" aria-label={editing ? 'Cancel' : 'Minimise'} onclick={onclose}>
				<Icon name={editing ? 'close' : 'chevron-down'} />
			</button>
			<h1 class="title-large name">{title}</h1>
		</div>
		<SessionHeader
			startMs={draft.startMs}
			{nowMs}
			durationMin={draft.durationMin}
			{clock}
			rpe={draft.rpe}
			rpeSource={draft.rpeSource}
			volumeLabel={volumeLabel(draft, options, context.bodyweightKg)}
			{future}
			onstart={(ms) => change(() => (draft.startMs = ms))}
			onduration={(minutes) =>
				change(() => {
					draft.durationMin = clampDuration(minutes);
					draft.durationIsOwn = true;
				})}
			onrpe={(rpe) =>
				change(() => {
					draft.rpe = rpe;
					draft.rpeSource = 'athlete';
				})}
		/>
	</div>

	<main class="list">
		{#if draft.blocks.length === 0}
			<div class="empty">
				<span class="muted"><Icon name="dumbbell" size={48} /></span>
				<p class="title-medium">Add your first exercise</p>
				<p class="body-medium muted">Pick a lift, then log your sets.</p>
				<button class="btn tonal" type="button" onclick={() => (picking = true)}>
					<Icon name="add" size={18} /> Add exercise
				</button>
			</div>
		{:else}
			{#each draft.blocks as block (block.key)}
				{@const exercise = optionFor(block.exerciseId)}
				{#if exercise}
					<BlockCard
						{block}
						{exercise}
						{units}
						{nowMs}
						stats={blockStats({
							block,
							exercise,
							last: editing ? undefined : lastFor(block.exerciseId),
							units,
							bodyweightKg: context.bodyweightKg
						})}
						kit={kitFor(block.exerciseId)}
						onset={(setKey, patch) =>
							change(() => {
								const set = findSet(block.key, setKey);
								if (set) Object.assign(set, patch);
							})}
						onaddset={() => change(() => addSet(block, exercise, units, key))}
						onmenu={(setKey) => (menuFor = { blockKey: block.key, setKey })}
						oneffort={() => (effortFor = block.key)}
						onplates={(setKey) => showPlates(block.key, setKey)}
					/>
				{/if}
			{/each}
			<button class="btn outlined wide" type="button" onclick={() => (picking = true)}>
				<Icon name="add" size={18} /> Add exercise
			</button>
			<label class="notes">
				<span class="label-small muted">Notes (optional)</span>
				<textarea
					class="field"
					rows="2"
					maxlength="5000"
					autocapitalize="sentences"
					value={draft.notes}
					oninput={(e) => change(() => (draft.notes = e.currentTarget.value))}
				></textarea>
			</label>
		{/if}
	</main>

	<div class="bottom">
		<button class="btn filled wide tall" type="button" disabled={saving || !canSave(draft, nowMs)} onclick={submit}>
			{saveLabel(draft, { nowMs, editing })}
		</button>
	</div>

	{#if toast}<div class="toast body-medium" role="status">{toast}</div>{/if}
</div>

<ExercisePicker
	bind:open={picking}
	exercises={[...options.values()]}
	onpick={addExercise}
	oncreate={(seed) => {
		createSeed = seed;
		creating = true;
	}}
/>

<ExerciseEditor
	bind:open={creating}
	initialName={createSeed}
	{takenNames}
	onadd={(input) => {
		const id = oncreate(input);
		const exercise = exerciseOption({ id, ...input, custom: true }, undefined);
		added.set(id, exercise);
		picking = false;
		addExercise(exercise);
	}}
/>

<LiftEffortSheet
	open={effortBlock !== undefined}
	exerciseName={effortBlock ? (optionFor(effortBlock.exerciseId)?.name ?? '') : ''}
	current={effortBlock ? blockRpe(effortBlock) : null}
	onpick={(rpe) => {
		const block = effortBlock;
		if (block) change(() => setBlockRpe(block, rpe));
	}}
	onclose={() => (effortFor = null)}
/>

<Sheet open={menuSet !== undefined} label="Set options" onclose={() => (menuFor = null)}>
	{#if menuFor && menuSet}
		{@const at = menuFor}
		{#each TYPE_CHOICES as choice (choice.type)}
			<button
				class="row-btn menu-row"
				type="button"
				aria-pressed={menuSet.type === choice.type}
				onclick={() => {
					change(() => {
						const set = findSet(at.blockKey, at.setKey);
						if (set) set.type = choice.type;
					});
					menuFor = null;
				}}
			>
				<span class="menu-tick">{#if menuSet.type === choice.type}<Icon name="check" size={20} />{/if}</span>
				{choice.label}
			</button>
		{/each}
		<hr />
		{#if menuKit}
			<button
				class="row-btn menu-row"
				type="button"
				onclick={() => {
					menuFor = null;
					showPlates(at.blockKey, at.setKey);
				}}
			>
				<span class="menu-tick"><Icon name="dumbbell" size={20} /></span>
				Plate math
			</button>
		{/if}
		<button
			class="row-btn menu-row"
			type="button"
			onclick={() => {
				change(() => removeSet(draft, at.blockKey, at.setKey));
				menuFor = null;
			}}
		>
			<span class="menu-tick"><Icon name="delete" size={20} /></span>
			Remove set
		</button>
	{/if}
</Sheet>

{#if platesBlock && platesSet && platesKit}
	{@const exerciseId = platesBlock.exerciseId}
	<PlateSheet
		open
		exerciseName={optionFor(exerciseId)?.name ?? ''}
		target={platesSet.weight}
		bar={platesKit.bar}
		plates={platesKit.plates}
		{unit}
		metric={units === 'metric'}
		onbar={(bar) => onbar(exerciseId, toKg(bar, units))}
		onclose={() => (platesFor = null)}
	/>
{/if}

<Dialog open={doubt !== null} title="How long did this take?" onclose={() => (doubt = null)}>
	{#if doubt}
		<p>
			{#if doubt.reason === 'impossible'}
				{plural(doubt.sets, 'set')} in {plural(doubt.minutes, 'minute')} isn't possible, and the load
				is built from the time.
			{:else if doubt.reason === 'doubtful'}
				{plural(doubt.sets, 'set')} in {plural(doubt.minutes, 'minute')} looks like a session logged
				after it happened — the clock only started when this form opened. The load is built from the
				time, so set how long it really took.
			{:else}
				This session was open for {shortDuration(doubt.wallMinutes)}, but sets were being logged for
				{plural(doubt.minutes, 'minute')} of it. Any stretch of more than 30 minutes with nothing logged
				is left out. The load is built from the time, so check how long it really took.
			{/if}
		</p>
		<div class="confirm-stepper">
			<Stepper
				value={confirmMinutes}
				label="min"
				step={5}
				min={MIN_DURATION}
				max={MAX_DURATION}
				editTitle="Session length"
				onchange={(v) => (confirmMinutes = clampDuration(v))}
			/>
		</div>
	{/if}
	{#snippet actions()}
		<button class="btn text" type="button" onclick={() => (doubt = null)}>Cancel</button>
		<button
			class="btn filled"
			type="button"
			onclick={() => {
				draft.durationMin = confirmMinutes;
				draft.durationIsOwn = true;
				doubt = null;
				void finish();
			}}
		>
			Save
		</button>
	{/snippet}
</Dialog>

<style>
	.logger {
		display: flex;
		flex-direction: column;
	}
	.top {
		position: sticky;
		top: 0;
		z-index: 2;
		background: var(--surface);
		padding-top: var(--safe-top);
	}
	.appbar {
		display: flex;
		align-items: center;
		gap: 4px;
		height: 56px;
		padding: 0 4px;
	}
	.name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.list {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 12px 16px calc(120px + var(--safe-bottom));
	}
	.empty {
		display: grid;
		justify-items: center;
		gap: 8px;
		padding: 64px 16px;
		text-align: center;
	}
	.empty .btn {
		margin-top: 12px;
	}
	.notes {
		display: grid;
		gap: 4px;
	}
	.notes textarea {
		resize: vertical;
	}
	.bottom {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 2;
		max-width: var(--page);
		margin: 0 auto;
		padding: 12px 16px calc(12px + var(--safe-bottom));
		background: linear-gradient(transparent, var(--surface) 30%);
	}
	.toast {
		position: fixed;
		left: 16px;
		right: 16px;
		bottom: calc(88px + var(--safe-bottom));
		z-index: 3;
		max-width: calc(var(--page) - 32px);
		margin: 0 auto;
		padding: 14px 16px;
		border-radius: 8px;
		background: var(--inverse-surface);
		color: var(--inverse-on-surface);
	}
	.menu-row {
		padding: 8px 20px;
		min-height: 52px;
	}
	.menu-tick {
		display: grid;
		place-items: center;
		width: 24px;
		color: var(--primary);
	}
	hr {
		margin: 4px 0;
		border: 0;
		border-top: 1px solid var(--outline-variant);
	}
	.confirm-stepper {
		margin-top: 16px;
		color: var(--on-surface);
	}
</style>
