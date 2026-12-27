<!--
	Front and back figures with each muscle tinted by its band. It knows nothing
	about fatigue: it is handed a band and a spoken sentence per muscle. A muscle
	with no band is drawn as bare anatomy, which makes no claim about it.

	Both figures are always shown: quads and hamstrings cannot share one view.
	The artwork is Ryan Graves' muscle atlas (CC BY 4.0); see Settings.
-->
<script lang="ts">
	import type { RegionFatigue } from '#lib/core/load/load-math.ts';
	import type { Region } from '#lib/core/load/modality-regions.ts';
	import { BODY_MAP } from './body-map.generated.ts';

	let {
		bands,
		labels,
		selected = null,
		onpick
	}: {
		bands: Partial<Record<Region, RegionFatigue>>;
		labels: Partial<Record<Region, string>>;
		selected?: Region | null;
		onpick?: (region: Region) => void;
	} = $props();

	const figures = [
		{ caption: 'Front', figure: BODY_MAP.front },
		{ caption: 'Back', figure: BODY_MAP.back }
	];
	const muscles = (figure: (typeof BODY_MAP)['front']) =>
		Object.entries(figure.muscles) as Array<[Region, string]>;
</script>

<div class="map" role="group" aria-label="Body map, front and back">
	{#each figures as { caption, figure } (caption)}
		<figure>
			<svg viewBox="0 0 {figure.width} {figure.height}" aria-label={caption}>
				{#each figure.silhouette as part, i (i)}
					<path class="skin" d={part.d} fill-rule={part.evenOdd ? 'evenodd' : 'nonzero'} />
				{/each}
				<!-- Paint order is back to front, so the muscle on top is the one a tap reaches. -->
				{#each muscles(figure) as [region, d] (region)}
					{#if bands[region]}
						<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
						<path
							class="muscle {bands[region]}"
							class:picked={selected === region}
							{d}
							role={onpick ? 'button' : 'img'}
							tabindex={onpick ? 0 : undefined}
							aria-label={labels[region]}
							aria-pressed={onpick ? selected === region : undefined}
							onclick={() => onpick?.(region)}
							onkeydown={(e) => {
								if (e.key === 'Enter' || e.key === ' ') {
									e.preventDefault();
									onpick?.(region);
								}
							}}
						/>
					{:else}
						<path class="muscle bare" {d} />
					{/if}
				{/each}
			</svg>
			<figcaption class="label-small muted">{caption}</figcaption>
		</figure>
	{/each}
</div>

<style>
	.map {
		display: flex;
		justify-content: center;
		gap: 14px;
	}
	figure {
		flex: 1;
		max-width: 190px;
		margin: 0;
		display: grid;
		justify-items: center;
		gap: 4px;
	}
	svg {
		width: 100%;
		height: auto;
		max-height: 420px;
		overflow: visible;
	}
	path {
		stroke: var(--outline-variant);
		stroke-width: 0.75px;
		stroke-linejoin: round;
		vector-effect: non-scaling-stroke;
	}
	.skin,
	.bare {
		fill: var(--surface-container-highest);
	}
	.muscle {
		fill-opacity: 0.85;
	}
	.bare {
		fill-opacity: 1;
	}
	.fresh {
		fill: var(--band-fresh);
	}
	.light {
		fill: var(--band-light);
	}
	.medium {
		fill: var(--band-medium);
	}
	.high {
		fill: var(--band-high);
	}
	[role='button'] {
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}
	.picked,
	[role='button']:focus-visible {
		stroke: var(--on-surface);
		stroke-width: 2px;
		outline: none;
	}
</style>
