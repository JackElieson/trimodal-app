// Reading JSON that has not finished arriving, so an answer can be shown while
// the model is still writing it. Ported from Vitto (`lib/ai/partial_json.dart`).
//
// The text is cut at the latest point where what came before is known to be
// complete, the open brackets are closed, and the result is parsed. Display
// only: the meal that is logged is parsed from the whole answer.

const CLOSES: Record<string, string> = { '{': '}', '[': ']' };

/** The text from its first brace or bracket, with a leading code fence and anything after a closing one dropped. */
function jsonBody(raw: string): string | null {
	// Left only: trailing whitespace is evidence. A space after `620` is what
	// proves the number is not the first three digits of `6200`.
	let text = raw.trimStart();
	if (text.startsWith('```')) {
		const newline = text.indexOf('\n');
		text = newline < 0 ? '' : text.slice(newline + 1);
	}
	const fence = text.indexOf('```');
	if (fence >= 0) text = text.slice(0, fence);
	const open = text.search(/[{[]/);
	return open < 0 ? null : text.slice(open);
}

function parsed(candidate: string): unknown {
	try {
		return JSON.parse(candidate);
	} catch {
		return undefined;
	}
}

const asObject = (v: unknown): Record<string, unknown> | null =>
	typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** As much of a truncated JSON object as can be read, or null when nothing can. Never throws. */
export function decodePartialJson(truncated: string): Record<string, unknown> | null {
	const body = jsonBody(truncated);
	if (body === null) return null;

	// Every offset at which the text so far could be closed into valid JSON,
	// with the closers that would do it. Tried newest first.
	const ends: number[] = [];
	const closers: string[] = [];
	const stack: string[] = [];
	const closeAll = () => [...stack].reverse().join('');
	const mark = (end: number) => {
		ends.push(end);
		closers.push(closeAll());
	};

	let inString = false;
	let escaped = false;
	for (let i = 0; i < body.length; i++) {
		const c = body[i];
		if (inString) {
			if (escaped) escaped = false;
			else if (c === '\\') escaped = true;
			else if (c === '"') {
				inString = false;
				mark(i + 1);
			}
			continue;
		}
		if (c === '"') inString = true;
		else if (c === '{' || c === '[') {
			stack.push(CLOSES[c]);
			mark(i + 1);
		} else if (c === '}' || c === ']') {
			// Before the closer the value that precedes it is complete; after it this container is.
			mark(i);
			stack.pop();
			mark(i + 1);
		} else if (c === ',' || c === ':' || c === ' ' || c === '\n' || c === '\r' || c === '\t') {
			// A delimiter proves whatever came before it finished, which is the
			// only way a number or a literal is ever known to be whole.
			mark(i);
		}
	}

	// A string cut mid-word is the one unfinished token worth keeping.
	if (inString && !escaped) {
		const whole = asObject(parsed(`${body}"${closeAll()}`));
		if (whole) return whole;
	}
	for (let i = ends.length - 1; i >= 0; i--) {
		const value = parsed(body.slice(0, ends[i]) + closers[i]);
		if (value !== undefined) return asObject(value);
	}
	return null;
}
