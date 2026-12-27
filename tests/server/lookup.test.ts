// Asking the lookup server, against a stand-in for it, and keeping its address
// and token.

import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LookupClient, LookupError, checkLookup, lookupClient, lookupRefusal } from '../../src/lib/server/lookup/client.ts';
import {
	deleteLookupSettings,
	lookupStatus,
	looksLikeToken,
	normalizeLookupUrl,
	readLookupSettings,
	writeLookupSettings
} from '../../src/lib/server/lookup/settings.ts';
import { BAR_UPC, fakeLookup } from './fake-lookup.ts';

const URL_ = 'http://lookup.test:8787';
const TOKEN = 'a-lookup-token-0123456789';

const failure = async (run: () => Promise<unknown>) => {
	try {
		await run();
	} catch (e) {
		if (e instanceof LookupError) return e;
		throw e;
	}
	throw new Error('Nothing was refused.');
};

describe('the lookup client', () => {
	it('sends the token as a bearer header, to the saved address, on every ask', async () => {
		const fake = fakeLookup({ token: TOKEN });
		const client = new LookupClient({ url: URL_, token: TOKEN, fetch: fake.fetch });
		const rows = await client.search('  greek   yogurt ');
		expect(rows).toEqual([
			{ foodId: '4881229', name: 'Greek Yogurt', brand: 'Fage', description: 'Per 1 container - Calories: 90kcal | Fat: 0.00g | Carbs: 5.00g | Protein: 18.00g' }
		]);
		expect(fake.asked).toEqual(['/search?q=greek%20yogurt']);
		expect(fake.presented).toEqual([`Bearer ${TOKEN}`]);
	});

	it('sends no header when there is no token', async () => {
		const fake = fakeLookup();
		await new LookupClient({ url: URL_, fetch: fake.fetch }).search('bar');
		expect(fake.presented).toEqual([null]);
	});

	it('asks nothing for a blank search, and refuses one too long before asking', async () => {
		const fake = fakeLookup();
		const client = new LookupClient({ url: URL_, fetch: fake.fetch });
		expect(await client.search('   ')).toEqual([]);
		expect((await failure(() => client.search('x'.repeat(101)))).failure).toBe('invalid');
		expect(fake.asked).toEqual([]);
	});

	it('reads one food with all its servings', async () => {
		const fake = fakeLookup();
		const food = await new LookupClient({ url: URL_, fetch: fake.fetch }).food('4881229');
		expect(food).toMatchObject({ id: '4881229', name: 'Greek Yogurt', brand: 'Fage', preferred: 0 });
		expect(food.servings.map((s) => s.description)).toEqual(['1 container', '100 g']);
	});

	it('reads the food a barcode is on, typed with gaps or not', async () => {
		const fake = fakeLookup();
		const client = new LookupClient({ url: URL_, fetch: fake.fetch });
		const food = await client.barcode('0 88884 90000 12');
		expect(food).toMatchObject({ id: '60512', name: 'Protein Bar', upc: '0888849000012', imageUrl: 'https://images.openfoodfacts.org/bar.jpg' });
		expect(fake.asked).toEqual([`/barcode/${BAR_UPC}`]);
	});

	it('never asks for a barcode or an id that could not be one', async () => {
		const fake = fakeLookup();
		const client = new LookupClient({ url: URL_, fetch: fake.fetch });
		expect((await failure(() => client.barcode('12345'))).failure).toBe('invalid');
		expect((await failure(() => client.barcode('../health'))).failure).toBe('invalid');
		expect((await failure(() => client.food('../search?q=x'))).failure).toBe('invalid');
		expect((await failure(() => client.food(''))).failure).toBe('invalid');
		expect(fake.asked).toEqual([]);
	});

	it('tells an unknown food and an unknown barcode from a server that is not a lookup server', async () => {
		const fake = fakeLookup();
		const client = new LookupClient({ url: URL_, fetch: fake.fetch });
		expect((await failure(() => client.food('999'))).failure).toBe('notFound');
		expect((await failure(() => client.barcode('4006381333931'))).failure).toBe('notFound');

		// Something else at the address: its 404 has no lookup error in it.
		const other = new LookupClient({ url: URL_, fetch: async () => new Response('<h1>Not Found</h1>', { status: 404 }) });
		expect((await failure(() => other.food('999'))).failure).toBe('badAnswer');
		expect((await failure(() => other.health())).failure).toBe('badAnswer');
		// A lookup server asked for a route it does not have is not "no such food".
		const routeless = new LookupClient({
			url: URL_,
			fetch: async () => new Response(JSON.stringify({ error: { code: 'not-found', message: 'Unknown route.' } }), { status: 404 })
		});
		expect((await failure(() => routeless.search('yogurt'))).failure).toBe('badAnswer');
	});

	it('names a refused token, and passes on what the food database said', async () => {
		const fake = fakeLookup({ token: TOKEN });
		const wrong = new LookupClient({ url: URL_, token: 'not-the-token', fetch: fake.fetch });
		expect((await failure(() => wrong.search('yogurt'))).failure).toBe('unauthorized');

		fake.upstream = 'FatSecret error 21: Invalid IP address detected';
		const client = new LookupClient({ url: URL_, token: TOKEN, fetch: fake.fetch });
		const refused = await failure(() => client.search('yogurt'));
		expect(refused.failure).toBe('upstream');
		expect(lookupRefusal(refused, 'search')).toEqual({
			status: 502,
			message: 'The lookup server reported a problem: FatSecret error 21: Invalid IP address detected'
		});
	});

	it('calls a server that does not answer, or not in time, unreachable', async () => {
		const down = new LookupClient({
			url: URL_,
			fetch: async () => {
				throw new TypeError('fetch failed');
			}
		});
		expect((await failure(() => down.search('yogurt'))).failure).toBe('unreachable');

		const slow = new LookupClient({
			url: URL_,
			timeoutMs: 20,
			fetch: (_input, init) =>
				new Promise((_resolve, reject) => {
					init?.signal?.addEventListener('abort', () => reject(new DOMException('timed out', 'TimeoutError')));
				})
		});
		expect((await failure(() => slow.food('1'))).failure).toBe('unreachable');
	});

	it('does not take an answer that is not what was asked for', async () => {
		const answers = (body: unknown) => new LookupClient({ url: URL_, fetch: async () => new Response(JSON.stringify(body)) });
		expect((await failure(() => answers(['a', 'list']).search('x'))).failure).toBe('badAnswer');
		expect((await failure(() => answers({ results: 'none' }).search('x'))).failure).toBe('badAnswer');
		expect((await failure(() => answers({ name: 'No id' }).food('1'))).failure).toBe('badAnswer');
		expect((await failure(() => answers({ ok: false }).health())).failure).toBe('badAnswer');
		const html = new LookupClient({ url: URL_, fetch: async () => new Response('<html>hello</html>') });
		expect((await failure(() => html.health())).failure).toBe('badAnswer');
	});

	it('never lets the token follow a redirect', async () => {
		let redirect: RequestRedirect | undefined;
		const client = new LookupClient({
			url: URL_,
			token: TOKEN,
			fetch: async (_input, init) => {
				redirect = init?.redirect;
				return new Response(JSON.stringify({ ok: true, db: true }));
			}
		});
		await client.health();
		expect(redirect).toBe('error');
	});
});

describe('checking the settings', () => {
	it('says when the server answers and takes the token', async () => {
		const fake = fakeLookup({ token: TOKEN });
		const check = await checkLookup(new LookupClient({ url: URL_, token: TOKEN, fetch: fake.fetch }));
		expect(check).toEqual({ reached: true, tokenAccepted: true, message: 'The lookup server answered and accepted the token.' });
		// The token is checked with an empty search, which costs the food database nothing.
		expect(fake.asked).toEqual(['/health', '/search?q=']);
	});

	it('says when the token is refused, though the health check passes without one', async () => {
		const fake = fakeLookup({ token: TOKEN });
		const check = await checkLookup(new LookupClient({ url: URL_, token: 'wrong', fetch: fake.fetch }));
		expect(check).toEqual({ reached: true, tokenAccepted: false, message: 'The lookup server answered, and refused the token.' });
	});

	it('says when the server keeps nothing it looks up', async () => {
		const fake = fakeLookup({ keepsFoods: false });
		const check = await checkLookup(new LookupClient({ url: URL_, fetch: fake.fetch }));
		expect(check.tokenAccepted).toBe(true);
		expect(check.message).toContain('keeps nothing it looks up');
	});

	it('tells no answer from the wrong kind of answer', async () => {
		const nothing = await checkLookup(
			new LookupClient({
				url: URL_,
				fetch: async () => {
					throw new TypeError('fetch failed');
				}
			})
		);
		expect(nothing).toEqual({ reached: false, tokenAccepted: null, message: 'No server answered at that address.' });
		const other = await checkLookup(new LookupClient({ url: URL_, fetch: async () => new Response('<html></html>') }));
		expect(other).toEqual({
			reached: false,
			tokenAccepted: null,
			message: 'Something answered at that address, but not as a lookup server.'
		});
	});
});

describe('what the phone is told', () => {
	const said = (kind: ConstructorParameters<typeof LookupError>[0], ask: Parameters<typeof lookupRefusal>[1]) =>
		lookupRefusal(new LookupError(kind), ask);

	it('has a sentence and a status for every failure', () => {
		expect(said('notConfigured', 'search').status).toBe(409);
		expect(said('notFound', 'barcode')).toEqual({ status: 404, message: 'That barcode is not in the food database.' });
		expect(said('notFound', 'food')).toEqual({ status: 404, message: 'That food is not in the food database.' });
		expect(said('invalid', 'barcode').message).toBe('That is not a barcode the food database can look up.');
		expect(said('invalid', 'search').message).toBe('A search can be at most 100 characters.');
		expect(said('unauthorized', 'search').message).toContain('refused the token');
		expect(said('unreachable', 'food')).toEqual({ status: 502, message: 'The lookup server could not be reached.' });
		expect(said('upstream', 'food').message).toBe('The lookup server reported a problem.');
		expect(said('badAnswer', 'food').status).toBe(502);
	});
});

describe('the saved address and token', () => {
	let dir: string;
	let env: Record<string, string | undefined>;
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'trimodal-lookup-'));
		env = { TRIMODAL_LOOKUP_FILE: join(dir, 'lookup.json') };
	});
	afterEach(() => rmSync(dir, { recursive: true, force: true }));

	it('reads an address as typed', () => {
		expect(normalizeLookupUrl(' http://192.168.1.20:8787/ ')).toBe('http://192.168.1.20:8787');
		expect(normalizeLookupUrl('192.168.1.20:8787')).toBe('http://192.168.1.20:8787');
		expect(normalizeLookupUrl('vitto-lookup:8787')).toBe('http://vitto-lookup:8787');
		expect(normalizeLookupUrl('https://lookup.example.ts.net/api///')).toBe('https://lookup.example.ts.net/api');
		expect(normalizeLookupUrl('')).toBeNull();
		expect(normalizeLookupUrl('ftp://nas/foods')).toBeNull();
		expect(normalizeLookupUrl('file:///etc/passwd')).toBeNull();
		expect(normalizeLookupUrl('http://user:secret@nas:8787')).toBeNull();
		expect(normalizeLookupUrl('http://nas:8787/?next=1')).toBeNull();
		expect(normalizeLookupUrl('http://nas :8787')).toBeNull();
		expect(normalizeLookupUrl('not a url')).toBeNull();
	});

	it('knows a token from a sentence', () => {
		expect(looksLikeToken('3f9a1c0b7d2e4a5f8c6b9d0e1f2a3b4c')).toBe(true);
		expect(looksLikeToken('two words')).toBe(false);
		expect(looksLikeToken('')).toBe(false);
		expect(looksLikeToken('x'.repeat(513))).toBe(false);
	});

	it('starts with nothing set', () => {
		expect(readLookupSettings(env)).toBeNull();
		expect(lookupStatus(env)).toEqual({ configured: false, url: null, tokenSaved: false, from: null });
		expect(() => lookupClient(env)).toThrow(LookupError);
	});

	it('keeps the settings in a file only the server can read, and never tells the phone the token', () => {
		writeLookupSettings({ url: URL_, token: TOKEN }, env);
		expect(readLookupSettings(env)).toEqual({ url: URL_, token: TOKEN, from: 'file' });
		expect(statSync(env.TRIMODAL_LOOKUP_FILE!).mode & 0o777).toBe(0o600);
		const status = lookupStatus(env);
		expect(status).toEqual({ configured: true, url: URL_, tokenSaved: true, from: 'file' });
		expect(JSON.stringify(status)).not.toContain(TOKEN);

		writeLookupSettings({ url: 'http://other.test:8787', token: '' }, env);
		expect(lookupStatus(env)).toEqual({ configured: true, url: 'http://other.test:8787', tokenSaved: false, from: 'file' });
		expect(existsSync(`${env.TRIMODAL_LOOKUP_FILE}.new`)).toBe(false);

		deleteLookupSettings(env);
		expect(readLookupSettings(env)).toBeNull();
	});

	it("lets the deployment's settings win, and leaves them alone", () => {
		writeLookupSettings({ url: URL_, token: TOKEN }, env);
		const deployed = { ...env, TRIMODAL_LOOKUP_URL: 'http://vitto-lookup:8787/', TRIMODAL_LOOKUP_TOKEN: ' from-the-compose-file ' };
		expect(readLookupSettings(deployed)).toEqual({ url: 'http://vitto-lookup:8787', token: 'from-the-compose-file', from: 'env' });
		expect(readLookupSettings({ ...env, TRIMODAL_LOOKUP_URL: 'http://vitto-lookup:8787' })?.token).toBe('');
		// An address in the environment that is not one is no setting at all: the file is used.
		expect(readLookupSettings({ ...env, TRIMODAL_LOOKUP_URL: 'not a url' })).toEqual({ url: URL_, token: TOKEN, from: 'file' });
	});

	it('reads a damaged file as nothing set', () => {
		writeFileSync(env.TRIMODAL_LOOKUP_FILE!, '{ not json');
		expect(readLookupSettings(env)).toBeNull();
		writeFileSync(env.TRIMODAL_LOOKUP_FILE!, JSON.stringify({ url: 'ftp://nope', token: 'x' }));
		expect(readLookupSettings(env)).toBeNull();
		writeFileSync(env.TRIMODAL_LOOKUP_FILE!, JSON.stringify({ url: URL_ }));
		expect(readLookupSettings(env)).toEqual({ url: URL_, token: '', from: 'file' });
		expect(readFileSync(env.TRIMODAL_LOOKUP_FILE!, 'utf8')).toContain(URL_);
	});
});
