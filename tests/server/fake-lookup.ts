// A stand-in for vitto-lookup: the same routes, the same bearer check, the
// same error shape (`{ error: { code, message } }`), answering from a few
// foods held in memory. It records what it was asked.

export const YOGURT = {
	id: '4881229',
	name: 'Greek Yogurt',
	brand: 'Fage',
	imageUrl: null,
	source: 'search',
	kcal: 90,
	protein: 18,
	carbs: 5,
	fat: 0,
	saturatedFat: 0,
	sugars: 5,
	fiber: 0,
	sodium: 65,
	servingUnit: '1 container',
	servingGrams: 170,
	servings: [
		{ description: '1 container', grams: 170, kcal: 90, protein: 18, carbs: 5, fat: 0, saturatedFat: 0, sugars: 5, fiber: 0, sodium: 65 },
		{ description: '100 g', grams: 100, kcal: 53, protein: 10, carbs: 3, fat: 0, saturatedFat: 0, sugars: 3, fiber: 0, sodium: 38 }
	],
	ingredients: null,
	sourceFatsecretFoodId: '4881229',
	sourceUpc: null
};

export const BAR = {
	id: '60512',
	name: 'Protein Bar',
	brand: 'Quest',
	imageUrl: null,
	source: 'search',
	kcal: 190,
	protein: 21,
	carbs: 22,
	fat: 8,
	saturatedFat: 3,
	sugars: 1,
	fiber: 14,
	sodium: 220,
	servingUnit: '1 bar',
	servingGrams: 60,
	servings: [{ description: '1 bar', grams: 60, kcal: 190, protein: 21, carbs: 22, fat: 8, saturatedFat: 3, sugars: 1, fiber: 14, sodium: 220 }],
	ingredients: null,
	sourceFatsecretFoodId: '60512',
	sourceUpc: null
};

export const CHICKEN = {
	id: '1641',
	name: 'Chicken Breast',
	brand: null,
	imageUrl: null,
	source: 'search',
	kcal: 195,
	protein: 30,
	carbs: 0,
	fat: 8,
	saturatedFat: 2,
	sugars: 0,
	fiber: 0,
	sodium: 393,
	servingUnit: '100 g',
	servingGrams: 100,
	servings: [
		{ description: '1/2 breast, bone and skin removed', grams: 86, kcal: 168, protein: 26, carbs: 0, fat: 7, saturatedFat: 2, sugars: 0, fiber: 0, sodium: 338 },
		{ description: '100 g', grams: 100, kcal: 195, protein: 30, carbs: 0, fat: 8, saturatedFat: 2, sugars: 0, fiber: 0, sodium: 393 },
		{ description: '1 oz boneless, cooked', grams: 28.35, kcal: 55, protein: 8, carbs: 0, fat: 2, saturatedFat: 1, sugars: 0, fiber: 0, sodium: 111 }
	],
	ingredients: null,
	sourceFatsecretFoodId: '1641',
	sourceUpc: null
};

/** The bar's barcode: a UPC-A, as a 13-digit GTIN. A scanner may read it as the 12 digits after the zero. */
export const BAR_UPC = '0888849000012';
/** The yogurt's barcode: an EAN-13. */
export const YOGURT_EAN = '5901234123457';

export interface FakeLookup {
	fetch: typeof globalThis.fetch;
	/** Every request, as `path?query`. */
	asked: string[];
	/** The `Authorization` header of every request, or null. */
	presented: Array<string | null>;
	/** Set to make every route but /health answer as if FatSecret had refused. */
	upstream: string | null;
}

const json = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const error = (status: number, code: string, message: string) => json(status, { error: { code, message } });

export function fakeLookup(options: { token?: string; keepsFoods?: boolean } = {}): FakeLookup {
	const foods = new Map<string, typeof YOGURT | typeof CHICKEN>([YOGURT, BAR, CHICKEN].map((food) => [food.id, food]));
	const barcodes = new Map([
		[BAR_UPC, BAR],
		[YOGURT_EAN, YOGURT]
	]);
	const fake: FakeLookup = {
		asked: [],
		presented: [],
		upstream: null,
		fetch: async (input, init) => {
			const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
			const headers = new Headers(init?.headers);
			fake.asked.push(`${url.pathname}${url.search}`);
			fake.presented.push(headers.get('authorization'));
			const parts = url.pathname.split('/').filter((part) => part !== '');

			if (parts.length === 1 && parts[0] === 'health') return json(200, { ok: true, db: options.keepsFoods ?? true });
			if (options.token && headers.get('authorization') !== `Bearer ${options.token}`) {
				return error(401, 'unauthorized', 'Missing or invalid bearer token.');
			}
			if (parts.length === 1 && parts[0] === 'search') {
				const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
				if (q === '') return json(200, { results: [] });
				if (q.length > 100) return error(400, 'invalid-argument', 'query too long');
				if (fake.upstream) return error(502, 'upstream', fake.upstream);
				const results = [...foods.values()]
					.filter((food) => `${food.name} ${food.brand ?? ''}`.toLowerCase().includes(q))
					.map((food) => ({
						foodId: food.id,
						id: food.id,
						name: food.name,
						brand: food.brand,
						description: `Per ${food.servingUnit} - Calories: ${food.kcal}kcal | Fat: ${food.fat}.00g | Carbs: ${food.carbs}.00g | Protein: ${food.protein}.00g`
					}));
				return json(200, { results });
			}
			if (fake.upstream) return error(502, 'upstream', fake.upstream);
			if (parts.length === 2 && parts[0] === 'food') {
				const food = foods.get(parts[1]);
				return food ? json(200, food) : error(404, 'not-found', 'Food not found');
			}
			if (parts.length === 2 && parts[0] === 'barcode') {
				if (!/^\d{8,14}$/.test(parts[1])) return error(400, 'invalid-argument', 'invalid barcode format');
				const food = barcodes.get(parts[1].padStart(13, '0'));
				return food
					? json(200, { ...food, source: 'barcode', sourceUpc: parts[1], imageUrl: 'https://images.openfoodfacts.org/bar.jpg' })
					: error(404, 'not-found', 'Barcode not found');
			}
			return error(404, 'not-found', 'Unknown route.');
		}
	};
	return fake;
}
