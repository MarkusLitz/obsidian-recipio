export type ValidImageExtension = "jpg" | "png" | "gif" | "webp" | "avif";

function toUint8Array(buffer: ArrayBuffer | Uint8Array): Uint8Array {
	return buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
}

export function detectImageExtensionFromBytes(
	buffer: ArrayBuffer | Uint8Array
): ValidImageExtension | null {
	const bytes = toUint8Array(buffer);
	if (bytes.length < 12) return null;

	// JPEG: FF D8 FF
	if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
		return "jpg";
	}

	// PNG: 89 50 4E 47 0D 0A 1A 0A
	if (
		bytes[0] === 0x89 &&
		bytes[1] === 0x50 &&
		bytes[2] === 0x4e &&
		bytes[3] === 0x47 &&
		bytes[4] === 0x0d &&
		bytes[5] === 0x0a &&
		bytes[6] === 0x1a &&
		bytes[7] === 0x0a
	) {
		return "png";
	}

	// GIF: GIF87a / GIF89a
	if (
		bytes[0] === 0x47 &&
		bytes[1] === 0x49 &&
		bytes[2] === 0x46 &&
		bytes[3] === 0x38
	) {
		return "gif";
	}

	// WebP: RIFF....WEBP
	if (
		bytes[0] === 0x52 &&
		bytes[1] === 0x49 &&
		bytes[2] === 0x46 &&
		bytes[3] === 0x46 &&
		bytes[8] === 0x57 &&
		bytes[9] === 0x45 &&
		bytes[10] === 0x42 &&
		bytes[11] === 0x50
	) {
		return "webp";
	}

	// AVIF / HEIF ISO BMFF: ....ftyp(avif|avis|mif1|heic)
	if (
		bytes[4] === 0x66 &&
		bytes[5] === 0x74 &&
		bytes[6] === 0x79 &&
		bytes[7] === 0x70
	) {
		const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
		if (brand === "avif" || brand === "avis" || brand === "mif1" || brand === "heic") {
			return "avif";
		}
	}

	return null;
}

export function isValidImageResponse(
	buffer: ArrayBuffer | Uint8Array,
	contentType?: string
): { valid: boolean; extension: ValidImageExtension | null } {
	const ct = (contentType || "").toLowerCase().trim();
	if (
		ct.startsWith("text/") ||
		ct.includes("html") ||
		ct.includes("json") ||
		ct.includes("xml")
	) {
		return { valid: false, extension: null };
	}

	const extension = detectImageExtensionFromBytes(buffer);
	if (!extension) {
		return { valid: false, extension: null };
	}

	return { valid: true, extension };
}
