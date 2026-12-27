<!--
	Finding a food by its barcode: the camera reads it, or a photo is read, or
	the number is typed. Whichever way the digits arrive, they are looked up
	here and the food is handed to the page.

	The camera needs HTTPS and the athlete's leave. When it has neither, this
	says so and the other two ways still work.
-->
<script lang="ts">
	import { cleanBarcode, type FoodItem } from '#lib/core/food/food-item.ts';
	import { foodByBarcode } from '#lib/food/lookup.ts';
	import Icon from '#lib/ui/Icon.svelte';

	let {
		open = $bindable(false),
		onfound
	}: {
		open?: boolean;
		onfound: (food: FoodItem) => void;
	} = $props();

	/** How long before a frame is read again. */
	const FRAME_MS = 160;
	/** A frame wider than this is shrunk first: the bars are still plain, and reading is quicker. */
	const FRAME_WIDTH = 1280;
	/** After a lookup failed for a reason that may pass, the same barcode waits this long. */
	const RETRY_MS = 4000;

	let el: HTMLDialogElement | undefined = $state();
	let video: HTMLVideoElement | undefined = $state();
	let camera = $state<'starting' | 'live' | 'off'>('starting');
	/** Why the camera is off. */
	let cameraSays = $state('');
	/** The barcode being looked up. */
	let looking = $state<string | null>(null);
	/** What the last lookup or the last photo came to, when it was not a food. */
	let said = $state<string | null>(null);
	let typed = $state('');
	let reading = $state(false);

	// When each barcode may be looked up again: never, for one the database does not know.
	const held = new Map<string, number>();
	let stream: MediaStream | null = null;
	// Each start and each stop is a new session; a loop from an earlier one sees that and ends.
	let session = 0;

	$effect(() => {
		if (!el) return;
		if (open && !el.open) el.showModal();
		else if (!open && el.open) el.close();
	});

	$effect(() => {
		if (!open || !video) return;
		const target = video;
		void start(target);
		const returned = () => {
			// iOS ends the camera when the app leaves the screen.
			if (!document.hidden && stream?.getVideoTracks()[0]?.readyState !== 'live') void start(target);
		};
		document.addEventListener('visibilitychange', returned);
		return () => {
			document.removeEventListener('visibilitychange', returned);
			stop();
		};
	});

	function stop() {
		session++;
		for (const track of stream?.getTracks() ?? []) track.stop();
		stream = null;
	}

	const reader = () => import('#lib/food/barcode-reader.ts');

	async function start(target: HTMLVideoElement) {
		stop();
		const mine = session;
		camera = 'starting';
		cameraSays = '';
		said = null;
		looking = null;
		typed = '';
		held.clear();

		if (!navigator.mediaDevices?.getUserMedia) {
			camera = 'off';
			cameraSays = window.isSecureContext
				? 'This browser gives pages no camera.'
				: 'The camera only works on a page opened over HTTPS.';
			return;
		}
		try {
			const got = await navigator.mediaDevices.getUserMedia({
				audio: false,
				video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
			});
			if (mine !== session) {
				for (const track of got.getTracks()) track.stop();
				return;
			}
			stream = got;
			target.srcObject = got;
			await target.play();
		} catch (e) {
			if (mine !== session) return;
			const name = e instanceof DOMException ? e.name : '';
			camera = 'off';
			cameraSays =
				name === 'NotAllowedError' || name === 'SecurityError'
					? 'Camera access is off for this site.'
					: name === 'NotFoundError' || name === 'OverconstrainedError'
						? 'No camera was found.'
						: 'The camera could not be started.';
			return;
		}

		const canvas = document.createElement('canvas');
		const context = canvas.getContext('2d', { willReadFrequently: true });
		let readBarcode: Awaited<ReturnType<typeof reader>>['readBarcode'];
		try {
			({ readBarcode } = await reader());
		} catch {
			readBarcode = () => Promise.reject(new Error('no reader'));
		}
		if (mine !== session) return;
		camera = 'live';

		let failures = 0;
		while (mine === session) {
			await new Promise((r) => setTimeout(r, FRAME_MS));
			if (mine !== session) break;
			if (!context || looking !== null || document.hidden || target.readyState < 2 || target.videoWidth === 0) continue;
			const scale = Math.min(1, FRAME_WIDTH / target.videoWidth);
			canvas.width = Math.round(target.videoWidth * scale);
			canvas.height = Math.round(target.videoHeight * scale);
			context.drawImage(target, 0, 0, canvas.width, canvas.height);
			let code: string | null = null;
			try {
				code = await readBarcode(context.getImageData(0, 0, canvas.width, canvas.height));
				failures = 0;
			} catch {
				// The reader itself failing, frame after frame, means it never loaded.
				if (++failures >= 5 && mine === session) {
					stop();
					camera = 'off';
					cameraSays = 'The barcode reader could not be loaded.';
					return;
				}
			}
			if (code && mine === session && (held.get(code) ?? 0) <= Date.now()) await lookUp(code);
		}
	}

	async function lookUp(code: string) {
		if (looking !== null) return;
		looking = code;
		said = null;
		const asked = await foodByBarcode(code);
		looking = null;
		if (asked.ok) {
			open = false;
			onfound(asked.food);
			return;
		}
		const settled = asked.failure === 'notFound' || asked.failure === 'invalid';
		held.set(code, settled ? Number.POSITIVE_INFINITY : Date.now() + RETRY_MS);
		said = `${asked.message} (${code})`;
	}

	function lookUpTyped() {
		const code = cleanBarcode(typed);
		if (!code) {
			said = 'A barcode is 8 to 14 digits.';
			return;
		}
		void lookUp(code);
	}

	async function readPhoto(input: HTMLInputElement) {
		const file = input.files?.[0];
		input.value = '';
		if (!file || reading) return;
		reading = true;
		said = null;
		let code: string | null = null;
		try {
			code = await (await reader()).readBarcode(file);
		} catch {
			code = null;
		}
		reading = false;
		if (code) void lookUp(code);
		else said = 'No barcode could be read in that photo.';
	}

	const prompt = $derived(
		looking !== null
			? `Looking up ${looking}…`
			: reading
				? 'Reading the photo…'
				: camera === 'starting'
					? 'Starting the camera…'
					: camera === 'live'
						? 'Point the camera at a barcode.'
						: `${cameraSays} A barcode can be typed in, or read from a photo.`
	);
</script>

<dialog bind:this={el} class="scanner" aria-label="Scan a barcode" onclose={() => (open = false)}>
	{#if open}
		<div class="top">
			<button class="icon-btn light" type="button" aria-label="Close the scanner" onclick={() => (open = false)}>
				<Icon name="close" />
			</button>
			<h2 class="title-medium">Scan a barcode</h2>
			<span class="icon-btn"></span>
		</div>

		<div class="view" class:off={camera === 'off'}>
			<!-- svelte-ignore a11y_media_has_caption -->
			<video bind:this={video} playsinline muted autoplay></video>
			{#if camera === 'live'}<div class="frame" aria-hidden="true"></div>{/if}
		</div>

		<div class="panel">
			<p class="body-medium prompt" role="status">{prompt}</p>
			{#if said}<p class="body-medium error-text" role="alert">{said}</p>{/if}
			<form
				class="typed"
				onsubmit={(e) => {
					e.preventDefault();
					lookUpTyped();
				}}
			>
				<label class="visually-hidden" for="barcode-digits">The number under the bars</label>
				<input
					id="barcode-digits"
					class="field"
					inputmode="numeric"
					autocomplete="off"
					maxlength="20"
					placeholder="The number under the bars"
					bind:value={typed}
				/>
				<button class="btn tonal" type="submit" disabled={looking !== null || typed.trim() === ''}>Look up</button>
			</form>
			<label class="btn text photo">
				<Icon name="camera" size={18} />Read a photo of the barcode
				<input
					class="visually-hidden"
					type="file"
					accept="image/*"
					capture="environment"
					aria-label="A photo of the barcode"
					onchange={(e) => void readPhoto(e.currentTarget)}
				/>
			</label>
		</div>
	{/if}
</dialog>

<style>
	.scanner {
		position: fixed;
		inset: 0;
		width: 100vw;
		max-width: none;
		height: 100dvh;
		max-height: none;
		margin: 0;
		padding: 0;
		border: 0;
		background: #000;
		color: #fff;
	}
	.scanner[open] {
		display: flex;
		flex-direction: column;
	}
	.top {
		flex: none;
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: calc(6px + var(--safe-top)) 8px 6px;
	}
	.light {
		color: #fff;
	}
	.view {
		position: relative;
		flex: 1;
		min-height: 0;
		overflow: hidden;
	}
	.view.off {
		flex: 0 0 0;
	}
	video {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.frame {
		position: absolute;
		left: 50%;
		top: 45%;
		width: min(78%, 320px);
		aspect-ratio: 7 / 4;
		transform: translate(-50%, -50%);
		border: 3px solid rgb(255 255 255 / 0.9);
		border-radius: 14px;
		box-shadow: 0 0 0 100vmax rgb(0 0 0 / 0.45);
	}
	.panel {
		flex: none;
		display: grid;
		gap: 10px;
		width: 100%;
		max-width: var(--page);
		margin: 0 auto;
		padding: 16px 16px calc(12px + var(--safe-bottom));
		border-radius: 24px 24px 0 0;
		background: var(--surface);
		color: var(--on-surface);
	}
	.view.off + .panel {
		flex: 1;
		align-content: start;
		border-radius: 0;
	}
	.panel p {
		margin: 0;
	}
	.typed {
		display: flex;
		gap: 8px;
	}
	.typed .field {
		flex: 1;
		min-width: 0;
	}
	.photo {
		position: relative;
		justify-self: start;
		gap: 8px;
		cursor: pointer;
	}
</style>
