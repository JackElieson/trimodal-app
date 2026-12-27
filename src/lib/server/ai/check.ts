// Asking a model server whether it is there, takes the key, and has the model.

import { AnalysisError } from '../../core/food/analysis.ts';
import type { ModelServer } from './provider.ts';

/** What checking a model server found. */
export interface AiCheck {
	reached: boolean;
	/** Whether the server lists the model; null when it could not be asked. */
	modelFound: boolean | null;
	message: string;
}

/** The sentence for a model server that could not be asked for its models. */
export function serverRefusal(e: unknown): string {
	if (!(e instanceof AnalysisError)) return 'The model server could not be asked.';
	if (e.failure === 'network') return 'No model server answered at that address.';
	if (e.failure === 'unauthorized') return 'The model server refused the API key.';
	return e.detail ? `The model server reported a problem: ${e.detail.replace(/\s+/g, ' ').trim().slice(0, 200)}` : 'Something answered at that address, but not as a model server.';
}

/** Lists the server's models to see whether the address, the key and the model are right. Never throws. */
export async function checkModelServer(server: Pick<ModelServer, 'listModels'>, model: string): Promise<AiCheck> {
	let models: string[];
	try {
		models = await server.listModels();
	} catch (e) {
		return { reached: false, modelFound: null, message: serverRefusal(e) };
	}
	if (models.length === 0) {
		return {
			reached: true,
			modelFound: false,
			message: 'The model server answered, but lists no models. On Ollama one has to be pulled first, for example: ollama pull llama3.2-vision'
		};
	}
	return models.includes(model)
		? { reached: true, modelFound: true, message: `The model server answered and has ${model}.` }
		: { reached: true, modelFound: false, message: `The model server answered, but lists no model called ${model}.` };
}
