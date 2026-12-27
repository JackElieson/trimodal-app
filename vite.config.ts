import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},

			// One Node process in one container: `npm run build`, then `node build`.
			adapter: adapter(),

			// Absolute asset paths, so the HTML shell really is the same for every
			// route. The service worker keeps the shell fetched from `/` and serves
			// it for any navigation; with relative paths a page two levels deep
			// (`/strength/<id>`) looked for its code under `/strength/_app` and
			// came up blank.
			paths: { relative: false }
		})
	],
	// Tests cover the pure core and the server data layer.
	test: {
		environment: 'node',
		include: ['src/**/*.test.ts', 'tests/**/*.test.ts']
	}
});
