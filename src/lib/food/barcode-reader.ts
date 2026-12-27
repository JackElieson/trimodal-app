// Reading a barcode out of a picture: a frame of the camera, or a photo.
//
// The decoder is ZXing compiled to WebAssembly. It is loaded only when the
// scanner opens (this module is imported on demand), and its .wasm file is
// served by this app like any other file of the build: the library's default
// is to fetch it from a public CDN, which this app never does.

import { prepareZXingModule, readBarcodes, type ReaderOptions } from 'zxing-wasm/reader';
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import { cleanBarcode } from '../core/food/food-item.ts';

prepareZXingModule({
	overrides: {
		locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path)
	}
});

// The four kinds printed on food.
const OPTIONS: ReaderOptions = {
	formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE'],
	tryHarder: true,
	tryRotate: true,
	tryDownscale: true,
	maxNumberOfSymbols: 1
};

/** The digits of the first barcode in the picture, or null when none could be read. */
export async function readBarcode(image: ImageData | Blob): Promise<string | null> {
	for (const result of await readBarcodes(image, OPTIONS)) {
		const digits = result.isValid ? cleanBarcode(result.text) : null;
		if (digits) return digits;
	}
	return null;
}
