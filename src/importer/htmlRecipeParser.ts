import { splitIngredientLine } from "../parser/quantity";
import { parseDurationMinutes } from "../parser/recipeParser";
import { ImportedIngredientDraft, ImportedRecipeDraft } from "../types";

const NAMED_HTML_ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
	auml: "ä",
	ouml: "ö",
	uuml: "ü",
	Auml: "Ä",
	Ouml: "Ö",
	Uuml: "Ü",
	szlig: "ß",
	ndash: "–",
	mdash: "—",
	rsquo: "’",
	lsquo: "‘",
	rdquo: "”",
	ldquo: "“",
	bdquo: "„",
	hellip: "…",
	frac12: "½",
	frac14: "¼",
	frac34: "¾",
	deg: "°",
	euro: "€",
};

export function decodeHtmlEntities(str: string): string {
	return str
		.replace(/&#(\d+);/g, (_m: string, dec: string) => {
			const code = Number.parseInt(dec, 10);
			return Number.isFinite(code) ? String.fromCodePoint(code) : _m;
		})
		.replace(/&#x([0-9a-fA-F]+);/g, (_m: string, hex: string) => {
			const code = Number.parseInt(hex, 16);
			return Number.isFinite(code) ? String.fromCodePoint(code) : _m;
		})
		.replace(/&([a-zA-Z0-9]+);/g, (m: string, name: string) =>
			Object.prototype.hasOwnProperty.call(NAMED_HTML_ENTITIES, name)
				? NAMED_HTML_ENTITIES[name]
				: m
		);
}

function stripControlChars(input: string): string {
	let out = "";
	for (let i = 0; i < input.length; i++) {
		const code = input.charCodeAt(i);
		out += code <= 0x1f ? " " : input[i];
	}
	return out;
}

function stripTags(html: string): string {
	return decodeHtmlEntities(
		html
			.replace(/<br\s*\/?>/gi, "\n")
			.replace(/<\/(?:p|div|li|h[1-6])>/gi, "\n")
			.replace(/<[^>]+>/g, " ")
	)
		.replace(/[ \t]+/g, " ")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

function isRecipeType(typeVal: unknown): boolean {
	if (typeof typeVal === "string") {
		return /(?:^|\/|:)Recipe$/i.test(typeVal.trim());
	}
	if (Array.isArray(typeVal)) {
		return typeVal.some((item) => isRecipeType(item));
	}
	return false;
}

function findRecipeJsonLdNode(node: unknown): Record<string, unknown> | null {
	if (!node || typeof node !== "object") return null;

	if (Array.isArray(node)) {
		for (const item of node) {
			const found = findRecipeJsonLdNode(item);
			if (found) return found;
		}
		return null;
	}

	const obj = node as Record<string, unknown>;
	if (isRecipeType(obj["@type"])) {
		return obj;
	}

	if (Array.isArray(obj["@graph"])) {
		const found = findRecipeJsonLdNode(obj["@graph"]);
		if (found) return found;
	}

	if (obj.mainEntity) {
		const found = findRecipeJsonLdNode(obj.mainEntity);
		if (found) return found;
	}

	return null;
}

function collectJsonLdIdMap(
	node: unknown,
	idMap: Map<string, Record<string, unknown>>
): void {
	if (!node || typeof node !== "object") return;
	if (Array.isArray(node)) {
		for (const item of node) {
			collectJsonLdIdMap(item, idMap);
		}
		return;
	}

	const obj = node as Record<string, unknown>;
	if (typeof obj["@id"] === "string" && obj["@id"].trim()) {
		const id = obj["@id"].trim();
		const keys = Object.keys(obj);
		// Only register full entity nodes (not bare { "@id": "..." } reference stubs)
		if (keys.length > 1) {
			const existing = idMap.get(id);
			if (!existing || Object.keys(obj).length > Object.keys(existing).length) {
				idMap.set(id, obj);
			}
		}
	}

	for (const val of Object.values(obj)) {
		if (val && typeof val === "object") {
			collectJsonLdIdMap(val, idMap);
		}
	}
}

function isLikelyHtmlPageUrl(resolvedUrl: string): boolean {
	try {
		const u = new URL(resolvedUrl);
		if (/#primaryimage$/i.test(u.hash)) return true;
		if (/\.html?$/i.test(u.pathname)) return true;
	} catch {
		if (/\.html?(?:[#?]|$)/i.test(resolvedUrl)) return true;
	}
	return false;
}

function extractImageUrl(
	raw: unknown,
	baseUrl: string,
	idMap?: Map<string, Record<string, unknown>>,
	visited: Set<string> = new Set()
): string | null {
	const resolveRelative = (candidate: string): string => {
		const clean = decodeHtmlEntities(candidate.trim());
		if (!clean) return "";
		try {
			return new URL(clean, baseUrl).href;
		} catch {
			return clean;
		}
	};

	if (typeof raw === "string") {
		const resolved = resolveRelative(raw);
		if (!resolved || isLikelyHtmlPageUrl(resolved)) return null;
		return resolved;
	}
	if (Array.isArray(raw)) {
		let bestUrl: string | null = null;
		let bestArea = -1;
		for (const entry of raw) {
			const u = extractImageUrl(entry, baseUrl, idMap, visited);
			if (!u) continue;
			let area = 0;
			if (entry && typeof entry === "object") {
				const obj = entry as Record<string, unknown>;
				const w = Number(obj.width);
				const h = Number(obj.height);
				if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
					area = w * h;
				}
			}
			if (bestUrl === null || area > bestArea) {
				bestUrl = u;
				bestArea = area;
			}
		}
		return bestUrl;
	}
	if (raw && typeof raw === "object") {
		const obj = raw as Record<string, unknown>;
		const direct = obj.contentUrl ?? obj.url;
		if (typeof direct === "string") {
			const resolved = resolveRelative(direct);
			if (resolved && !isLikelyHtmlPageUrl(resolved)) return resolved;
		}
		if (typeof obj["@id"] === "string" && idMap) {
			const refId = obj["@id"].trim();
			if (refId && !visited.has(refId)) {
				visited.add(refId);
				const target = idMap.get(refId);
				if (target) {
					return extractImageUrl(target, baseUrl, idMap, visited);
				}
			}
		}
	}
	return null;
}

function parseYield(raw: unknown): { servings: number | null; servingsUnit: string } {
	const parseStr = (str: string): { servings: number | null; servingsUnit: string } => {
		const clean = decodeHtmlEntities(str).trim();
		const m = clean.match(/(\d+(?:[.,]\d+)?)\s*(.*)/);
		if (!m) return { servings: null, servingsUnit: "" };
		const num = Number.parseFloat(m[1].replace(",", "."));
		const unit = m[2].trim() || "Portionen";
		return {
			servings: Number.isFinite(num) && num > 0 ? num : null,
			servingsUnit: unit,
		};
	};

	if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
		return { servings: raw, servingsUnit: "Portionen" };
	}
	if (typeof raw === "string") {
		return parseStr(raw);
	}
	if (Array.isArray(raw) && raw.length > 0) {
		// Prefer an entry with explicit unit text, else first
		for (const item of raw) {
			const parsed = parseYield(item);
			if (parsed.servings !== null) return parsed;
		}
	}
	return { servings: null, servingsUnit: "" };
}

function extractInstructionsFromJsonLd(raw: unknown): string {
	if (!raw) return "";
	if (typeof raw === "string") {
		return stripTags(raw);
	}
	if (Array.isArray(raw)) {
		const blocks: string[] = [];
		for (const item of raw) {
			if (typeof item === "string") {
				const s = stripTags(item);
				if (s) blocks.push(s);
			} else if (item && typeof item === "object") {
				const obj = item as Record<string, unknown>;
				if (isHowToSection(obj["@type"])) {
					const secName = typeof obj.name === "string" ? stripTags(obj.name) : "";
					const subSteps = extractInstructionsFromJsonLd(obj.itemListElement);
					if (secName && subSteps) {
						blocks.push(`### ${secName}\n\n${subSteps}`);
					} else if (subSteps) {
						blocks.push(subSteps);
					}
				} else {
					const txt =
						typeof obj.text === "string"
							? stripTags(obj.text)
							: typeof obj.name === "string"
								? stripTags(obj.name)
								: "";
					if (txt) blocks.push(txt);
				}
			}
		}
		return blocks.join("\n\n").trim();
	}
	if (typeof raw === "object") {
		const obj = raw as Record<string, unknown>;
		if (typeof obj.text === "string") return stripTags(obj.text);
		if (obj.itemListElement) return extractInstructionsFromJsonLd(obj.itemListElement);
	}
	return "";
}

function isHowToSection(typeVal: unknown): boolean {
	if (typeof typeVal === "string") return /HowToSection/i.test(typeVal);
	if (Array.isArray(typeVal)) return typeVal.some((v) => isHowToSection(v));
	return false;
}

function extractTagsFromJsonLd(recipe: Record<string, unknown>): string[] {
	const collected = new Set<string>();
	const addVal = (val: unknown): void => {
		if (typeof val === "string") {
			for (const part of val.split(",")) {
				const clean = decodeHtmlEntities(part).trim();
				if (clean && clean.length <= 36) collected.add(clean);
			}
		} else if (Array.isArray(val)) {
			for (const item of val) addVal(item);
		}
	};

	addVal(recipe.recipeCategory);
	addVal(recipe.recipeCuisine);
	addVal(recipe.keywords);
	return [...collected].slice(0, 6);
}

function extractMetaContent(html: string, attrName: string, attrVal: string): string | null {
	const re1 = new RegExp(
		`<meta[^>]*${attrName}=["']${attrVal}["'][^>]*content=["']([^"']*)["'][^>]*>`,
		"i"
	);
	const m1 = html.match(re1);
	if (m1 && m1[1]) return decodeHtmlEntities(m1[1]).trim();

	const re2 = new RegExp(
		`<meta[^>]*content=["']([^"']*)["'][^>]*${attrName}=["']${attrVal}["'][^>]*>`,
		"i"
	);
	const m2 = html.match(re2);
	if (m2 && m2[1]) return decodeHtmlEntities(m2[1]).trim();

	return null;
}

function extractMicrodataRecipe(html: string, sourceUrl: string): ImportedRecipeDraft | null {
	if (!/schema\.org\/Recipe/i.test(html)) return null;

	const titleMatch =
		html.match(/itemprop=["']name["'][^>]*>([\s\S]*?)<\/[a-z0-9]+>/i) ??
		html.match(/itemprop=["']name["'][^>]*content=["']([^"']+)["']/i);
	const title = titleMatch ? stripTags(titleMatch[1]) : "";

	const ingMatches = [
		...html.matchAll(
			/itemprop=["'](?:recipeIngredient|ingredients)["'][^>]*>([\s\S]*?)<\/[a-z0-9]+>/gi
		),
	];
	const ingredients: ImportedIngredientDraft[] = ingMatches
		.map((m) => stripTags(m[1]))
		.filter((s) => s.length > 0)
		.map((s) => splitIngredientLine(s));

	const instrMatches = [
		...html.matchAll(
			/itemprop=["']recipeInstructions["'][^>]*>([\s\S]*?)<\/(?:div|section|ol|ul|p|span)>/gi
		),
	];
	const instructions = instrMatches
		.map((m) => stripTags(m[1]))
		.filter((s) => s.length > 0)
		.join("\n\n");

	if (!title && ingredients.length === 0 && !instructions) {
		return null;
	}

	const prepMatch = html.match(/itemprop=["']prepTime["'][^>]*content=["']([^"']+)["']/i);
	const cookMatch = html.match(/itemprop=["']cookTime["'][^>]*content=["']([^"']+)["']/i);
	const totalMatch = html.match(/itemprop=["']totalTime["'][^>]*content=["']([^"']+)["']/i);
	const yieldMatch =
		html.match(/itemprop=["']recipeYield["'][^>]*content=["']([^"']+)["']/i) ??
		html.match(/itemprop=["']recipeYield["'][^>]*>([\s\S]*?)<\/[a-z0-9]+>/i);
	const imgMatch =
		html.match(/itemprop=["']image["'][^>]*src=["']([^"']+)["']/i) ??
		html.match(/itemprop=["']image["'][^>]*content=["']([^"']+)["']/i);

	const yieldInfo = yieldMatch
		? parseYield(stripTags(yieldMatch[1]))
		: { servings: null, servingsUnit: "" };

	const prep = prepMatch ? parseDurationMinutes(prepMatch[1]) : null;
	const cook = cookMatch ? parseDurationMinutes(cookMatch[1]) : null;
	const total =
		(totalMatch ? parseDurationMinutes(totalMatch[1]) : null) ??
		(prep !== null || cook !== null ? (prep ?? 0) + (cook ?? 0) : null);

	return {
		title: title || extractFallbackTitle(html),
		sourceUrl,
		servings: yieldInfo.servings,
		servingsUnit: yieldInfo.servingsUnit || "Portionen",
		prepTimeMinutes: prep,
		cookTimeMinutes: cook,
		totalTimeMinutes: total,
		tags: [],
		imageUrl: imgMatch ? extractImageUrl(imgMatch[1], sourceUrl) : null,
		ingredients,
		instructions,
	};
}

function extractFallbackTitle(html: string): string {
	const ogTitle = extractMetaContent(html, "property", "og:title");
	if (ogTitle) return ogTitle;
	const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
	return titleTag ? stripTags(titleTag[1]) : "";
}

export function extractRecipeFromHtml(
	html: string,
	sourceUrl: string
): { draft: ImportedRecipeDraft; quality: "full" | "partial" } {
	// 1. JSON-LD extraction (parse all blocks upfront so @id references resolve across blocks)
	const ldRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
	const parsedBlocks: unknown[] = [];
	const idMap = new Map<string, Record<string, unknown>>();

	for (const match of html.matchAll(ldRegex)) {
		const rawJson = match[1].trim();
		if (!rawJson) continue;

		let parsed: unknown = null;
		try {
			parsed = JSON.parse(rawJson);
		} catch {
			// Sanitize literal control characters inside JSON strings on malformed sites
			try {
				parsed = JSON.parse(stripControlChars(rawJson));
			} catch {
				continue;
			}
		}

		parsedBlocks.push(parsed);
		collectJsonLdIdMap(parsed, idMap);
	}

	for (const parsed of parsedBlocks) {
		const recipeNode = findRecipeJsonLdNode(parsed);
		if (!recipeNode) continue;

		const title =
			typeof recipeNode.name === "string"
				? stripTags(recipeNode.name)
				: extractFallbackTitle(html);

		const rawIngredients = Array.isArray(recipeNode.recipeIngredient)
			? recipeNode.recipeIngredient
			: Array.isArray(recipeNode.ingredients)
				? recipeNode.ingredients
				: [];

		const ingredients: ImportedIngredientDraft[] = rawIngredients
			.map((entry) => stripTags(String(entry)))
			.filter((line) => line.length > 0)
			.map((line) => splitIngredientLine(line));

		const instructions = extractInstructionsFromJsonLd(recipeNode.recipeInstructions);
		const prepTimeMinutes = parseDurationMinutes(recipeNode.prepTime);
		const cookTimeMinutes = parseDurationMinutes(recipeNode.cookTime);
		const totalTimeMinutes =
			parseDurationMinutes(recipeNode.totalTime) ??
			(prepTimeMinutes !== null || cookTimeMinutes !== null
				? (prepTimeMinutes ?? 0) + (cookTimeMinutes ?? 0)
				: null);

		const yieldInfo = parseYield(recipeNode.recipeYield);
		const imageUrl =
			extractImageUrl(recipeNode.image, sourceUrl, idMap) ??
			extractImageUrl(recipeNode.thumbnailUrl, sourceUrl, idMap) ??
			extractImageUrl(extractMetaContent(html, "property", "og:image"), sourceUrl) ??
			extractImageUrl(extractMetaContent(html, "property", "og:image:secure_url"), sourceUrl);
		const tags = extractTagsFromJsonLd(recipeNode);

		const quality =
			ingredients.length > 0 || instructions.length > 0 ? "full" : "partial";

		return {
			draft: {
				title,
				sourceUrl,
				servings: yieldInfo.servings,
				servingsUnit: yieldInfo.servingsUnit || "Portionen",
				prepTimeMinutes,
				cookTimeMinutes,
				totalTimeMinutes,
				tags,
				imageUrl,
				ingredients,
				instructions,
			},
			quality,
		};
	}

	// 2. Microdata fallback
	const microdata = extractMicrodataRecipe(html, sourceUrl);
	if (microdata) {
		return {
			draft: microdata,
			quality:
				microdata.ingredients.length > 0 || microdata.instructions.length > 0
					? "full"
					: "partial",
		};
	}

	// 3. OpenGraph / Title fallback
	const ogImage = extractMetaContent(html, "property", "og:image");
	return {
		draft: {
			title: extractFallbackTitle(html),
			sourceUrl,
			servings: null,
			servingsUnit: "Portionen",
			prepTimeMinutes: null,
			cookTimeMinutes: null,
			totalTimeMinutes: null,
			tags: [],
			imageUrl: ogImage ? extractImageUrl(ogImage, sourceUrl) : null,
			ingredients: [],
			instructions: "",
		},
		quality: "partial",
	};
}
