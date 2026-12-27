// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
	namespace App {
		interface Locals {
			/** The athlete this server is for. Empty only while the app is being built. */
			userId: string;
		}
	}
}

export {};
