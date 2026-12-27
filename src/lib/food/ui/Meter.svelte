<!-- A thin bar: how much of an amount is there. Its figures are printed beside it by whoever uses it. -->
<script lang="ts">
	let { share, from = 0 }: { share: number; /** Where the bright part starts; before it is drawn dimmer. */ from?: number } = $props();
	const pct = (v: number) => `${Math.min(1, Math.max(0, v)) * 100}%`;
</script>

<div class="meter" aria-hidden="true">
	{#if from > 0}<span class="before" style:width={pct(from)}></span>{/if}
	<span class="now" style:left={pct(from)} style:width={pct(Math.max(0, Math.min(1, share) - Math.min(1, from)))}></span>
</div>

<style>
	.meter {
		position: relative;
		height: 6px;
		border-radius: 3px;
		background: var(--viz-grid);
		overflow: hidden;
	}
	.before,
	.now {
		position: absolute;
		top: 0;
		bottom: 0;
	}
	.before {
		left: 0;
		background: var(--viz-1);
	}
	.now {
		background: var(--viz-accent);
		border-radius: 0 3px 3px 0;
	}
</style>
