import {
	IngredientItem,
	RecipeRecord,
	RecipeVariant,
} from "../types";
import { buildIngredientItem, splitIngredientLine } from "./quantity";

export function parseFrontmatterRaw(markdown: string): {
	frontmatter: Record<string, unknown>;
	body: string;
} {
	const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
	if (!match) {
		return { frontmatter: {}, body: markdown };
	}

	const yaml = match[1];
	const body = match[2];
	const fm: Record<string, unknown> = {};
	const lines = yaml.split(/\r?\n/);

	let currentArrayKey: string | null = null;

	const parseScalar = (raw: string): unknown => {
		const trimmed = raw.trim();
		if (
			(trimmed.startsWith('"') && trimmed.endsWith('"')) ||
			(trimmed.startsWith("'") && trimmed.endsWith("'"))
		) {
			return trimmed.slice(1, -1);
		}
		if (trimmed === "true") return true;
		if (trimmed === "false") return false;
		if (trimmed === "null" || trimmed === "~") return null;
		if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
		if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
			const inner = trimmed.slice(1, -1).trim();
			if (!inner) return [];
			return inner.split(",").map((part) => parseScalar(part));
		}
		return trimmed;
	};

	for (const line of lines) {
		if (!line.trim() || line.trim().startsWith("#")) continue;

		const listItem = line.match(/^\s*-\s+(.*)$/);
		if (listItem && currentArrayKey) {
			const arr = fm[currentArrayKey];
			if (Array.isArray(arr)) {
				arr.push(parseScalar(listItem[1]));
			}
			continue;
		}

		const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
		if (kv) {
			const key = kv[1];
			const val = kv[2].trim();
			if (!val) {
				fm[key] = [];
				currentArrayKey = key;
			} else {
				currentArrayKey = null;
				fm[key] = parseScalar(val);
			}
		}
	}

	return { frontmatter: fm, body };
}

export function parseDurationMinutes(raw: unknown): number | null {
	if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
		return Math.round(raw);
	}
	if (typeof raw !== "string") return null;
	const s = raw.trim();
	if (!s) return null;

	// Pure number string
	if (/^\d+$/.test(s)) {
		return Number.parseInt(s, 10);
	}

	// ISO-8601 duration e.g. PT1H20M, PT45M, P0DT2H15M
	const iso = s.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
	if (iso && (iso[1] || iso[2] || iso[3] || iso[4])) {
		const days = Number.parseInt(iso[1] || "0", 10);
		const hours = Number.parseInt(iso[2] || "0", 10);
		const mins = Number.parseInt(iso[3] || "0", 10);
		const secs = Number.parseInt(iso[4] || "0", 10);
		const total = days * 1440 + hours * 60 + mins + Math.round(secs / 60);
		return total > 0 ? total : null;
	}

	// Natural German & English duration phrases e.g. "ca. 1 Stunde 5 Minuten", "1 Std. 15 Min.", "20 mins"
	let totalMinutes = 0;
	let matched = false;

	const hourMatch = s.match(/(\d+(?:[.,]\d+)?)\s*(?:Stunden?|Std\.?|hours?|hrs?|h)\b/i);
	if (hourMatch) {
		totalMinutes += Math.round(Number.parseFloat(hourMatch[1].replace(",", ".")) * 60);
		matched = true;
	}

	const minMatch = s.match(/(\d+(?:[.,]\d+)?)\s*(?:Minuten?|Min\.?|minutes?|mins?|m)\b/i);
	if (minMatch) {
		totalMinutes += Math.round(Number.parseFloat(minMatch[1].replace(",", ".")));
		matched = true;
	}

	return matched && totalMinutes > 0 ? totalMinutes : null;
}

export function parseTimingLine(text: string): {
	prepTimeMinutes: number | null;
	cookTimeMinutes: number | null;
	totalTimeMinutes: number | null;
	matchedLine: string | null;
} {
	const lines = text.split(/\r?\n/);
	for (const line of lines) {
		const trimmed = line.trim();
		if (!trimmed) continue;

		if (
			/\b(?:Arbeitszeit|Vorbereitungszeit|Kochzeit|Backzeit|Koch-?\/?Backzeit|Gesamtzeit|Prep(?:\s+time)?|Cook(?:\s+time)?|Total(?:\s+time)?)\b/i.test(
				trimmed
			) &&
			/\d/.test(trimmed)
		) {
			let prep: number | null = null;
			let cook: number | null = null;
			let total: number | null = null;

			const segments = trimmed.split("|");
			for (const seg of segments) {
				if (/^(?:Arbeitszeit|Vorbereitungszeit|Prep)/i.test(seg.trim())) {
					prep = parseDurationMinutes(seg);
				} else if (/^(?:Koch|Backzeit|Cook)/i.test(seg.trim())) {
					cook = parseDurationMinutes(seg);
				} else if (/^(?:Gesamtzeit|Total)/i.test(seg.trim())) {
					total = parseDurationMinutes(seg);
				}
			}

			if (total === null && (prep !== null || cook !== null)) {
				total = (prep ?? 0) + (cook ?? 0);
			}

			if (prep !== null || cook !== null || total !== null) {
				return {
					prepTimeMinutes: prep,
					cookTimeMinutes: cook,
					totalTimeMinutes: total,
					matchedLine: trimmed,
				};
			}
		}
	}

	return {
		prepTimeMinutes: null,
		cookTimeMinutes: null,
		totalTimeMinutes: null,
		matchedLine: null,
	};
}

export function parseServingsHeading(headingText: string): {
	servings: number | null;
	servingsMax: number | null;
	servingsUnit: string;
	servingsLabel: string;
	variantTitle: string;
} {
	const cleaned = headingText.replace(/^#{1,3}\s+/, "").trim();
	const strippedPrefix = cleaned
		.replace(/^(?:Zutaten|Ingredients)\s*(?:für|for)?\s*/i, "")
		.replace(/^[:\-]\s*/, "")
		.trim();

	if (!strippedPrefix) {
		return {
			servings: null,
			servingsMax: null,
			servingsUnit: "",
			servingsLabel: "",
			variantTitle: cleaned,
		};
	}

	// Check parenthetical first if outer is like "1 Blech (ca. 4 Portionen)"
	const parenPortions = strippedPrefix.match(
		/\((?:ca\.?\s*)?(\d+(?:[.,]\d+)?)(?:\s*[–-]\s*(\d+(?:[.,]\d+)?))?\s*(Portion(?:en)?|servings?)\)/i
	);
	if (parenPortions) {
		const sMin = Number.parseFloat(parenPortions[1].replace(",", "."));
		const sMax = parenPortions[2]
			? Number.parseFloat(parenPortions[2].replace(",", "."))
			: null;
		return {
			servings: Number.isFinite(sMin) ? sMin : null,
			servingsMax: sMax !== null && Number.isFinite(sMax) ? sMax : null,
			servingsUnit: parenPortions[3],
			servingsLabel: strippedPrefix,
			variantTitle: strippedPrefix,
		};
	}

	const numMatch = strippedPrefix.match(
		/^(?:ca\.?\s*)?(\d+(?:[.,]\d+)?)(?:\s*[–-]\s*(\d+(?:[.,]\d+)?))?\s*(.*)$/i
	);
	if (numMatch) {
		const sMin = Number.parseFloat(numMatch[1].replace(",", "."));
		const sMax = numMatch[2]
			? Number.parseFloat(numMatch[2].replace(",", "."))
			: null;
		let restUnit = (numMatch[3] || "").trim();
		// Trim trailing " (Hauptgericht) oder ..." or "(mit Rum & Butter)" from unit while keeping clean word
		const unitWordMatch = restUnit.match(/^([A-Za-zÄÖÜäöüß]+(?:\s+[A-Za-zÄÖÜäöüß]+)?)/);
		let cleanUnit = unitWordMatch ? unitWordMatch[1].trim() : restUnit;
		if (/^Portion(?:en)?$/i.test(cleanUnit)) cleanUnit = "Portionen";
		// For "500 ml Kefir" or "2,5 Liter Brühe", keep "ml Kefir" / "Liter Brühe"
		if (/^(?:ml|l|g|kg|Liter)\b/i.test(restUnit)) {
			cleanUnit = restUnit.replace(/\s*\([^)]*\)$/, "").trim();
		} else if (unitWordMatch && !/^(?:ml|l|g|kg|Liter)$/i.test(unitWordMatch[1])) {
			cleanUnit = restUnit.split(/[(\s]/)[0].trim() || cleanUnit;
		}

		return {
			servings: Number.isFinite(sMin) ? sMin : null,
			servingsMax: sMax !== null && Number.isFinite(sMax) ? sMax : null,
			servingsUnit: cleanUnit || "Portionen",
			servingsLabel: strippedPrefix,
			variantTitle: strippedPrefix,
		};
	}

	return {
		servings: null,
		servingsMax: null,
		servingsUnit: "",
		servingsLabel: strippedPrefix,
		variantTitle: strippedPrefix,
	};
}

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|avif|svg|bmp)$/i;

export function normalizeImageTarget(raw: string): string {
	let s = raw.trim();
	// Strip surrounding ![[...]] or [[...]]
	const wiki = s.match(/^!?\[\[([^\]]+)\]\]$/);
	if (wiki) s = wiki[1];
	// Strip |alias or |size
	s = s.split("|")[0].trim();
	return s;
}

export function extractCoverImage(
	frontmatter: Record<string, unknown>,
	body: string
): string | null {
	const fmImage = frontmatter.image ?? frontmatter.cover;
	if (typeof fmImage === "string" && fmImage.trim()) {
		return normalizeImageTarget(fmImage);
	}

	// Scan body for ![[target]] or ![alt](target)
	const embedRe = /!\[\[([^\]]+)\]\]|!\[[^\]]*\]\(([^)]+)\)/g;
	for (const match of body.matchAll(embedRe)) {
		const rawTarget = (match[1] || match[2] || "").trim();
		const target = normalizeImageTarget(rawTarget);
		if (!target) continue;
		if (IMAGE_EXT_RE.test(target) || !target.includes(".")) {
			return target;
		}
	}

	return null;
}

function normalizeTags(rawTags: unknown): string[] {
	if (Array.isArray(rawTags)) {
		return rawTags
			.map((t) => String(t).replace(/^#/, "").trim())
			.filter((t) => t.length > 0);
	}
	if (typeof rawTags === "string") {
		return rawTags
			.split(/[,\s]+/)
			.map((t) => t.replace(/^#/, "").trim())
			.filter((t) => t.length > 0);
	}
	return [];
}

function parseIngredientsBlock(lines: string[]): IngredientItem[] {
	const items: IngredientItem[] = [];
	let currentGroup: string | undefined;

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i].trim();
		if (!line) continue;

		const subHeading = line.match(/^###\s+(.+)$/);
		if (subHeading) {
			currentGroup = subHeading[1].trim();
			continue;
		}

		// Markdown table row
		if (line.startsWith("|")) {
			const cells = line
				.split("|")
				.slice(1, line.endsWith("|") ? -1 : undefined)
				.map((c) => c.replace(/\\\|/g, "|").trim());
			if (cells.length >= 2) {
				const c0 = cells[0];
				const c1 = cells[1];
				// Skip header and separator rows
				if (/^[-:\s]+$/.test(c0) && /^[-:\s]+$/.test(c1)) continue;
				if (
					/^(?:Menge|Amount|Quantity)$/i.test(c0) &&
					/^(?:Zutat|Zutaten|Ingredient|Ingredients)$/i.test(c1)
				) {
					continue;
				}
				if (c1) {
					items.push(buildIngredientItem(c0, c1, currentGroup));
				}
			}
			continue;
		}

		// Bullet / checkbox / numbered ingredient lines
		if (/^(?:[-*•]\s+|\d+\.\s+)/.test(line)) {
			const { quantity, name } = splitIngredientLine(line);
			if (name) {
				items.push(buildIngredientItem(quantity, name, currentGroup));
			}
		}
	}

	return items;
}

function cleanInstructionsMarkdown(
	lines: string[],
	coverImageLink: string | null,
	timingMatchedLine: string | null
): string {
	let start = 0;
	while (start < lines.length && !lines[start].trim()) start++;
	// Strip leading decorative horizontal rule directly under ## Zubereitung
	if (start < lines.length && /^---+$/.test(lines[start].trim())) {
		start++;
	}

	const filtered: string[] = [];
	for (let i = start; i < lines.length; i++) {
		const raw = lines[i];
		const trimmed = raw.trim();

		// Remove trailing horizontal rule separating variants
		if (i === lines.length - 1 && /^---+$/.test(trimmed)) continue;

		// Remove duplicated timing metadata line so it is shown cleanly in hero pills instead
		if (timingMatchedLine && trimmed === timingMatchedLine) continue;

		// Remove standalone cover image embed if it duplicates the extracted cover hero
		if (coverImageLink) {
			const imgMatch = trimmed.match(/^(?:!\[\[([^\]]+)\]\]|!\[[^\]]*\]\(([^)]+)\))$/);
			if (imgMatch) {
				const target = normalizeImageTarget(imgMatch[1] || imgMatch[2] || "");
				if (target === coverImageLink) continue;
			}
		}

		filtered.push(raw);
	}

	return filtered
		.join("\n")
		.replace(/^\n+/, "")
		.replace(/\n{3,}/g, "\n\n")
		.replace(/\n+---+\s*$/, "")
		.trim();
}

export function parseRecipeMarkdown(
	filePath: string,
	basename: string,
	content: string,
	frontmatterOverride?: Record<string, unknown>,
	stats?: { ctime: number; mtime: number }
): RecipeRecord | null {
	const parsedFm = parseFrontmatterRaw(content);
	const fm: Record<string, unknown> =
		frontmatterOverride && Object.keys(frontmatterOverride).length > 0
			? { ...parsedFm.frontmatter, ...frontmatterOverride }
			: parsedFm.frontmatter;
	const body = parsedFm.body;

	// Allow users to explicitly hide non-recipe notes via `recipe: false`
	if (fm.recipe === false || String(fm.recipe).toLowerCase() === "false") {
		return null;
	}

	const title =
		typeof fm.title === "string" && fm.title.trim() ? fm.title.trim() : basename;
	const tags = normalizeTags(fm.tags);
	const source =
		typeof fm.source === "string" && fm.source.trim()
			? fm.source.trim()
			: typeof fm.url === "string" && fm.url.trim()
				? fm.url.trim()
				: null;
	const imageLink = extractCoverImage(fm, body);

	const ratingRaw = typeof fm.rating === "number" ? fm.rating : Number(fm.rating);
	const rating =
		Number.isFinite(ratingRaw) && ratingRaw >= 1 && ratingRaw <= 5
			? Math.round(ratingRaw)
			: null;
	const favorite = fm.favorite === true || String(fm.favorite).toLowerCase() === "true";
	const category =
		typeof fm.category === "string" && fm.category.trim() ? fm.category.trim() : null;
	const cuisine =
		typeof fm.cuisine === "string" && fm.cuisine.trim() ? fm.cuisine.trim() : null;

	const fmPrep = parseDurationMinutes(fm.prep_time ?? fm.prepTime);
	const fmCook = parseDurationMinutes(fm.cook_time ?? fm.cookTime);
	const fmTotal = parseDurationMinutes(fm.total_time ?? fm.totalTime);
	const fmServings =
		typeof fm.servings === "number" && Number.isFinite(fm.servings) && fm.servings > 0
			? fm.servings
			: typeof fm.servings === "string" && /^\d+(?:[.,]\d+)?$/.test(fm.servings.trim())
				? Number.parseFloat(fm.servings.trim().replace(",", "."))
				: null;

	// Scan headings to pair ingredient sections and preparation sections (supporting multi-variant files)
	const lines = body.split(/\r?\n/);
	const ingHeadingRe = /^#{1,2}\s+(Zutaten|Ingredients)\b.*$/i;
	const prepHeadingRe = /^#{1,2}\s+(Zubereitung|Instructions|Directions|Preparation)\b.*$/i;
	const variantH1Re = /^#\s+(.+)$/;

	interface RawSectionPair {
		variantH1Title: string | null;
		ingHeadingLine: string;
		ingStart: number;
		ingEnd: number;
		prepStart: number | null;
		prepEnd: number | null;
	}

	const pairs: RawSectionPair[] = [];
	let pendingVariantH1: string | null = null;

	for (let i = 0; i < lines.length; i++) {
		const trimmed = lines[i].trim();
		if (ingHeadingRe.test(trimmed)) {
			pairs.push({
				variantH1Title: pendingVariantH1,
				ingHeadingLine: trimmed,
				ingStart: i + 1,
				ingEnd: lines.length,
				prepStart: null,
				prepEnd: null,
			});
			pendingVariantH1 = null;
			continue;
		}

		if (prepHeadingRe.test(trimmed) && pairs.length > 0) {
			const last = pairs[pairs.length - 1];
			if (last.prepStart === null) {
				last.ingEnd = i;
				last.prepStart = i + 1;
				last.prepEnd = lines.length;
			}
			continue;
		}

		const h1Match = trimmed.match(variantH1Re);
		if (h1Match && !ingHeadingRe.test(trimmed) && !prepHeadingRe.test(trimmed)) {
			// Close previous prep section at new H1 variant heading
			if (pairs.length > 0) {
				const last = pairs[pairs.length - 1];
				if (last.prepStart !== null && last.prepEnd === lines.length) {
					last.prepEnd = i;
				} else if (last.prepStart === null && last.ingEnd === lines.length) {
					last.ingEnd = i;
				}
			}
			pendingVariantH1 = h1Match[1].trim();
		}
	}

	// Ensure earlier pairs terminate before the next pair's ingHeading
	for (let p = 0; p < pairs.length - 1; p++) {
		const curr = pairs[p];
		const nextHeadingIdx = pairs[p + 1].ingStart - 1;
		if (curr.prepEnd !== null && curr.prepEnd > nextHeadingIdx) {
			curr.prepEnd = nextHeadingIdx;
		}
		if (curr.ingEnd > nextHeadingIdx) {
			curr.ingEnd = nextHeadingIdx;
		}
	}

	const variants: RecipeVariant[] = [];
	for (let idx = 0; idx < pairs.length; pIndexCheck(pairs.length), idx++) {
		const pair = pairs[idx];
		const ingInfo = parseServingsHeading(pair.ingHeadingLine);
		const ingLines = lines.slice(pair.ingStart, pair.ingEnd);
		const ingredients = parseIngredientsBlock(ingLines);

		const prepLines =
			pair.prepStart !== null && pair.prepEnd !== null
				? lines.slice(pair.prepStart, pair.prepEnd)
				: [];
		const prepRaw = prepLines.join("\n");
		const timing = parseTimingLine(prepRaw);
		const instructionsMarkdown = cleanInstructionsMarkdown(
			prepLines,
			imageLink,
			timing.matchedLine
		);

		const servings = ingInfo.servings ?? (idx === 0 ? fmServings : null);
		const prepTimeMinutes = timing.prepTimeMinutes ?? (idx === 0 ? fmPrep : null);
		const cookTimeMinutes = timing.cookTimeMinutes ?? (idx === 0 ? fmCook : null);
		const totalTimeMinutes =
			timing.totalTimeMinutes ??
			(idx === 0 ? fmTotal : null) ??
			(prepTimeMinutes !== null || cookTimeMinutes !== null
				? (prepTimeMinutes ?? 0) + (cookTimeMinutes ?? 0)
				: null);

		const variantTitle = pair.variantH1Title
			? pair.variantH1Title
			: ingInfo.variantTitle || `${title} #${idx + 1}`;

		if (ingredients.length > 0 || instructionsMarkdown.length > 0) {
			variants.push({
				id: `variant-${idx + 1}`,
				title: variantTitle,
				servings,
				servingsMax: ingInfo.servingsMax,
				servingsUnit: ingInfo.servingsUnit || "Portionen",
				servingsLabel: ingInfo.servingsLabel,
				ingredients,
				prepTimeMinutes,
				cookTimeMinutes,
				totalTimeMinutes,
				instructionsMarkdown,
			});
		}
	}

	const primaryVariant = variants[0];
	const isStructured = variants.some((v) => v.ingredients.length > 0);
	const bodyTiming = parseTimingLine(body);

	const prepTimeMinutes = fmPrep ?? primaryVariant?.prepTimeMinutes ?? bodyTiming.prepTimeMinutes;
	const cookTimeMinutes = fmCook ?? primaryVariant?.cookTimeMinutes ?? bodyTiming.cookTimeMinutes;
	const totalTimeMinutes =
		fmTotal ??
		primaryVariant?.totalTimeMinutes ??
		bodyTiming.totalTimeMinutes ??
		(prepTimeMinutes !== null || cookTimeMinutes !== null
			? (prepTimeMinutes ?? 0) + (cookTimeMinutes ?? 0)
			: null);

	const servings = fmServings ?? primaryVariant?.servings ?? null;
	const servingsUnit = primaryVariant?.servingsUnit || "Portionen";

	const ingredientNames = variants
		.flatMap((v) => v.ingredients.map((i) => i.name))
		.join(" ");
	const searchableText = [
		title,
		tags.join(" "),
		category ?? "",
		cuisine ?? "",
		ingredientNames,
		body,
	]
		.join(" ")
		.toLowerCase();

	return {
		filePath,
		basename,
		title,
		ctime: stats?.ctime ?? 0,
		mtime: stats?.mtime ?? 0,
		tags,
		source,
		imageLink,
		rating,
		favorite,
		category,
		cuisine,
		prepTimeMinutes,
		cookTimeMinutes,
		totalTimeMinutes,
		servings,
		servingsUnit,
		variants,
		rawBodyWithoutFrontmatter: body.trim(),
		isStructured,
		searchableText,
	};
}

function pIndexCheck(_len: number): void {
	// no-op helper for strict TS loop clarity
}
