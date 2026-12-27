<!-- "How hard was that lift?": one RPE for all its working sets, in reps left. -->
<script lang="ts">
	import Icon from '../../ui/Icon.svelte';
	import Sheet from '../../ui/Sheet.svelte';
	import { LIFT_EFFORT_CHOICES } from '../model.ts';

	let {
		open = $bindable(false),
		exerciseName,
		current,
		onpick,
		onclose
	}: {
		open?: boolean;
		exerciseName: string;
		current: number | null;
		onpick: (rpe: number | null) => void;
		onclose?: () => void;
	} = $props();
</script>

<Sheet bind:open label="How hard was {exerciseName}?" {onclose}>
	<h2 class="title-medium heading">How hard was {exerciseName}?</h2>
	{#each LIFT_EFFORT_CHOICES as choice (choice.rpe)}
		{@const selected = choice.rpe === current}
		<button
			class="row-btn choice"
			type="button"
			aria-pressed={selected}
			onclick={() => {
				onpick(choice.rpe);
				open = false;
				onclose?.();
			}}
		>
			<span class="value title-medium numeric" class:selected>{choice.rpe ?? '—'}</span>
			<span class="body-medium muted meaning">{choice.meaning}</span>
			{#if selected}<span class="tick"><Icon name="check" size={20} /></span>{/if}
		</button>
	{/each}
</Sheet>

<style>
	.heading {
		padding: 0 20px 8px;
	}
	.choice {
		padding: 8px 20px;
		gap: 16px;
	}
	.value {
		width: 34px;
		text-align: center;
		font-weight: 800;
	}
	.value.selected,
	.tick {
		color: var(--primary);
	}
	.meaning {
		flex: 1;
	}
</style>
