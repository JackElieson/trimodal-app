// Keeps the app itself on the phone, so it opens with no signal.
//
// What is kept: the page shell (the same HTML for every route, since pages are
// rendered in the browser), the built code and styles, and the icons. What is
// never kept: anything from the server about the athlete. The app holds its own
// copy of that (see lib/logger/store.svelte.ts) and says when it is stale.
//
// Each build has its own cache, named by its version, so a page that is open
// keeps the code it started with; the next launch moves to the new one.

import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';
import { self } from '$app/service-worker';

const CACHE = `trimodal-${version}`;
/** Where the shell is fetched from and kept. Any route would give the same HTML. */
const SHELL = '/';
/** A page waiting on the server gives up after this long and says so. */
const DATA_TIMEOUT_MS = 8_000;

const absolute = (path: string) => (path.startsWith('/') ? path : `/${path}`);
const BUILT = [...immutable, ...assets].map((file) => absolute(file.path));
// The barcode reader is a megabyte that only the scanner uses. It is not
// fetched until the scanner first opens, and kept from then on.
const isLazy = (path: string) => path.endsWith('.wasm');
const FILES = new Set(BUILT.filter((path) => !isLazy(path)));
const LAZY = new Set(BUILT.filter(isLazy));

self.addEventListener('install', (event) => {
	event.waitUntil(
		caches.open(CACHE).then(async (cache) => {
			await cache.addAll([...FILES]);
			// `reload` so the shell comes from this server now, not an HTTP cache.
			await cache.add(new Request(SHELL, { cache: 'reload' }));
		})
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
			.then(() => self.clients.claim())
	);
});

self.addEventListener('fetch', (event) => {
	const { request } = event;
	if (request.method !== 'GET') return;
	const url = new URL(request.url);
	if (url.origin !== self.location.origin) return;
	// The app talks to the API itself, with its own timeouts and its own queue.
	if (url.pathname.startsWith('/api/')) return;

	if (request.mode === 'navigate') {
		// The shell is the app: serve the kept copy and let the page fetch what it shows.
		event.respondWith(
			caches
				.open(CACHE)
				.then((cache) => cache.match(SHELL))
				.then((shell) => shell ?? fetch(request))
		);
		return;
	}

	if (FILES.has(url.pathname)) {
		event.respondWith(
			caches
				.open(CACHE)
				.then((cache) => cache.match(url.pathname))
				.then((file) => file ?? fetch(request))
		);
		return;
	}

	if (LAZY.has(url.pathname)) {
		event.respondWith(
			caches.open(CACHE).then(async (cache) => {
				const kept = await cache.match(url.pathname);
				if (kept) return kept;
				const fetched = await fetch(request);
				if (fetched.ok) void cache.put(url.pathname, fetched.clone());
				return fetched;
			})
		);
		return;
	}

	// Anything else is a page asking the server for its data. A phone on a weak
	// signal does not fail quickly, it hangs, so the wait is bounded here and the
	// page gets an answer it can show.
	event.respondWith(
		fetch(request, { signal: AbortSignal.timeout(DATA_TIMEOUT_MS) }).catch(
			() => new Response("Can't reach the server.", { status: 503, statusText: 'Server unreachable' })
		)
	);
});
