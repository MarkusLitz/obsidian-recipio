import {
	IngredientItem,
	ParsedQuantity,
	ResolvedLocale,
	SecondaryQuantityParen,
} from "../types";

const UNICODE_FRACTIONS: Record<string, number> = {
	"½": 0.5,
	"¼": 0.25,
	"¾": 0.75,
	"⅓": 1 / 3,
	"⅔": 2 / 3,
	"⅛": 0.125,
	"⅜": 0.375,
	"⅝": 0.625,
	"⅞": 0.875,
};

const VULGAR_FRACTION_CHARS = "½¼¾⅓⅔⅛⅜⅝⅞";

const NON_SCALABLE_RE =
	/^(?:n\.\s*b\.|nach\s+bedarf|nach\s+geschmack|etwas|evtl\.?|eventuell|optional|einige|wenig|viel|reichlich|to\s+taste|as\s+needed|some|pinch\s+of|a\s+little)$/i;

const KNOWN_UNITS = [
	// Multi-word or dotted culinary modifiers + units
	"geh\\.\\s*EL",
	"gestr\\.\\s*EL",
	"geh\\.\\s*TL",
	"gestr\\.\\s*TL",
	"kleine\\s+Dose",
	"kleine\\s+Dosen",
	"große\\s+Dose",
	"große\\s+Dosen",
	"Pck\\.",
	"Pkt\\.",
	"Stk\\.",
	"Stück\\(e\\)",
	"Stück",
	"Liter",
	"Tassen",
	"Tasse",
	"Dosen",
	"Dose",
	"Becher",
	"Bund",
	"Prisen",
	"Prise",
	"Zehen",
	"Zehe",
	"Block",
	"Blöcke",
	"Schuss",
	"Zweig",
	"Zweige",
	"Scheibe",
	"Scheiben",
	"Handvoll",
	"Gläser",
	"Glas",
	"Packung",
	"Packungen",
	"Päckchen",
	"Flasche",
	"Flaschen",
	"Kopf",
	"Köpfe",
	"Knolle",
	"Knollen",
	"Stange",
	"Stangen",
	"Esslöffel",
	"Teelöffel",
	"tablespoons",
	"tablespoon",
	"teaspoons",
	"teaspoon",
	"tbsp",
	"tsp",
	"cups",
	"cup",
	"cloves",
	"clove",
	"cans",
	"can",
	"bunch",
	"bunches",
	"pinch",
	"slices",
	"slice",
	"pieces",
	"piece",
	"pkg",
	"kg",
	"mg",
	"ml",
	"dl",
	"cl",
	"EL",
	"TL",
	"oz",
	"lb",
	"lbs",
	"g",
	"l",
];

const ADJECTIVE_ONLY_UNITS = new Set([
	"große",
	"großer",
	"großes",
	"kleine",
	"kleiner",
	"kleines",
	"mittlere",
	"mittlerer",
	"mittelgroße",
	"large",
	"medium",
	"small",
]);

function escapeRegex(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseSingleNumber(token: string): number | null {
	let s = token.trim();
	if (!s) return null;

	// Mixed unicode fraction e.g. "1 ¼" or "1½"
	const mixedUnicode = s.match(
		new RegExp(`^(\\d+)\\s*([${VULGAR_FRACTION_CHARS}])$`)
	);
	if (mixedUnicode) {
		const whole = Number.parseInt(mixedUnicode[1], 10);
		const frac = UNICODE_FRACTIONS[mixedUnicode[2]];
		if (Number.isFinite(whole) && frac !== undefined) {
			return whole + frac;
		}
	}

	// Single unicode fraction
	if (s.length === 1 && UNICODE_FRACTIONS[s] !== undefined) {
		return UNICODE_FRACTIONS[s];
	}

	// Mixed ASCII fraction e.g. "1 1/2"
	const mixedAscii = s.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)$/);
	if (mixedAscii) {
		const whole = Number.parseInt(mixedAscii[1], 10);
		const num = Number.parseInt(mixedAscii[2], 10);
		const den = Number.parseInt(mixedAscii[3], 10);
		if (den !== 0) return whole + num / den;
	}

	// Simple ASCII fraction e.g. "1/4"
	const asciiFrac = s.match(/^(\d+)\s*\/\s*(\d+)$/);
	if (asciiFrac) {
		const num = Number.parseInt(asciiFrac[1], 10);
		const den = Number.parseInt(asciiFrac[2], 10);
		if (den !== 0) return num / den;
	}

	// German thousands dot e.g. "1.000" or "1.250"
	if (/^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(s)) {
		s = s.replace(/\./g, "").replace(",", ".");
		const val = Number.parseFloat(s);
		return Number.isFinite(val) ? val : null;
	}

	// Standard comma or dot decimal
	const normalized = s.replace(",", ".");
	if (/^\d+(?:\.\d+)?$/.test(normalized)) {
		const val = Number.parseFloat(normalized);
		return Number.isFinite(val) ? val : null;
	}

	return null;
}

const NUMBER_TOKEN_PATTERN = `(?:\\d{1,3}(?:\\.\\d{3})+(?:,\\d+)?|\\d+\\s+[${VULGAR_FRACTION_CHARS}]|\\d+\\s+\\d+\\s*\\/\\s*\\d+|\\d+\\s*\\/\\s*\\d+|\\d+(?:[.,]\\d+)?|[${VULGAR_FRACTION_CHARS}])`;

const LEADING_QTY_EXPR_RE = new RegExp(
	`^((?:ca\\.?|etwa|rund|knapp|approx\\.?|about|~)\\s*)?(${NUMBER_TOKEN_PATTERN})(?:\\s*(?:–|-|bis|to)\\s*(${NUMBER_TOKEN_PATTERN}))?\\s*(.*)$`,
	"i"
);

function parseParenContent(rawParen: string): SecondaryQuantityParen | undefined {
	const inner = rawParen.trim();
	if (!inner) return undefined;

	// Check for per-item marker like "à 425 g" or "je 400 g"
	const perItemMatch = inner.match(/^(?:à|je|a)\s+(.+)$/i);
	if (perItemMatch) {
		const sub = parseCoreQuantity(perItemMatch[1]);
		return {
			raw: rawParen,
			prefix: inner.slice(0, inner.length - perItemMatch[1].length),
			min: sub.min,
			max: sub.max,
			unit: sub.unit,
			suffix: sub.suffix,
			perItem: true,
		};
	}

	// Dimension/size descriptors inside parens like "ca. 3 cm" should stay constant per piece
	if (/\b(?:cm|mm|ø|durchmesser)\b/i.test(inner)) {
		return {
			raw: rawParen,
			prefix: "",
			min: null,
			max: null,
			unit: "",
			suffix: inner,
			perItem: true,
		};
	}

	const sub = parseCoreQuantity(inner);
	if (sub.min === null) {
		return {
			raw: rawParen,
			prefix: "",
			min: null,
			max: null,
			unit: "",
			suffix: inner,
			perItem: true,
		};
	}

	return {
		raw: rawParen,
		prefix: sub.prefix,
		min: sub.min,
		max: sub.max,
		unit: sub.unit,
		suffix: sub.suffix,
		perItem: false,
	};
}

function extractUnitAndSuffix(rest: string): { unit: string; suffix: string } {
	const trimmed = rest.trim();
	if (!trimmed) return { unit: "", suffix: "" };

	const unitPattern = new RegExp(
		`^(${KNOWN_UNITS.join("|")})(?=$|\\s|,|\\.|\\)|\\/)\\s*(.*)$`,
		"i"
	);
	const m = trimmed.match(unitPattern);
	if (m) {
		// Preserve original casing for known units like EL/TL/g/ml, clean trailing space
		return {
			unit: m[1].trim(),
			suffix: m[2].trim(),
		};
	}

	// Check adjective-only descriptors like "große", "kleine" (not real units)
	const firstWord = trimmed.split(/\s+/)[0];
	if (ADJECTIVE_ONLY_UNITS.has(firstWord.toLowerCase())) {
		return { unit: "", suffix: trimmed };
	}

	// Single short word unit fallback (e.g. "Kugel", "Glas", "Stangen")
	const fallback = trimmed.match(/^([A-Za-zÄÖÜäöüß.]+)\s*(.*)$/);
	if (fallback && fallback[1].length <= 16) {
		return {
			unit: fallback[1].trim(),
			suffix: fallback[2].trim(),
		};
	}

	return { unit: "", suffix: trimmed };
}

function parseCoreQuantity(rawCore: string): {
	prefix: string;
	min: number | null;
	max: number | null;
	unit: string;
	suffix: string;
} {
	const trimmed = rawCore.trim();
	const m = trimmed.match(LEADING_QTY_EXPR_RE);
	if (!m) {
		return { prefix: "", min: null, max: null, unit: "", suffix: trimmed };
	}

	const prefix = m[1] ? m[1].trim() : "";
	const min = parseSingleNumber(m[2]);
	const max = m[3] ? parseSingleNumber(m[3]) : null;
	const { unit, suffix } = extractUnitAndSuffix(m[4] || "");
	return { prefix, min, max, unit, suffix };
}

export function parseQuantity(raw: string): ParsedQuantity {
	const trimmed = raw.trim();
	if (!trimmed || NON_SCALABLE_RE.test(trimmed)) {
		return {
			raw: trimmed,
			scalable: false,
			prefix: "",
			min: null,
			max: null,
			unit: "",
			suffix: trimmed,
		};
	}

	// Split out trailing parenthetical e.g. "2 Dosen (à 425 g)" or "450 g (ca. 3 Tassen)"
	let mainPart = trimmed;
	let paren: SecondaryQuantityParen | undefined;
	const parenMatch = trimmed.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
	if (parenMatch && parenMatch[1].trim().length > 0) {
		mainPart = parenMatch[1].trim();
		paren = parseParenContent(parenMatch[2]);
	}

	const core = parseCoreQuantity(mainPart);
	if (core.min === null) {
		return {
			raw: trimmed,
			scalable: false,
			prefix: "",
			min: null,
			max: null,
			unit: "",
			suffix: trimmed,
		};
	}

	return {
		raw: trimmed,
		scalable: true,
		prefix: core.prefix,
		min: core.min,
		max: core.max,
		unit: core.unit,
		suffix: core.suffix,
		paren,
	};
}

const NICE_FRACTIONS: Array<{ value: number; char: string }> = [
	{ value: 0.125, char: "⅛" },
	{ value: 0.25, char: "¼" },
	{ value: 1 / 3, char: "⅓" },
	{ value: 0.375, char: "⅜" },
	{ value: 0.5, char: "½" },
	{ value: 0.625, char: "⅝" },
	{ value: 2 / 3, char: "⅔" },
	{ value: 0.75, char: "¾" },
	{ value: 0.875, char: "⅞" },
];

export function formatScaledNumber(
	value: number,
	unit: string,
	locale: ResolvedLocale
): string {
	if (!Number.isFinite(value) || value <= 0) return "0";

	const lowerUnit = unit.toLowerCase();
	const isMetricSmall = lowerUnit === "g" || lowerUnit === "ml" || lowerUnit === "mg";
	const isMetricLarge = lowerUnit === "kg" || lowerUnit === "l" || lowerUnit === "liter";

	const formatDecimal = (num: number, decimals: number): string => {
		const rounded = Number(num.toFixed(decimals));
		let str = String(rounded);
		if (locale === "de") {
			if (rounded >= 1000 && Number.isInteger(rounded)) {
				str = rounded.toLocaleString("de-DE");
			} else {
				str = str.replace(".", ",");
			}
		}
		return str;
	};

	if (isMetricSmall) {
		if (value >= 10) {
			return formatDecimal(Math.round(value), 0);
		}
		return formatDecimal(value, 1);
	}

	if (isMetricLarge) {
		return formatDecimal(value, 2);
	}

	// Culinary units & piece counts: try nice fractions first
	const whole = Math.floor(value);
	const frac = value - whole;
	if (frac < 0.04) {
		return formatDecimal(Math.max(whole, 0), 0);
	}
	if (frac > 0.96) {
		return formatDecimal(whole + 1, 0);
	}

	for (const candidate of NICE_FRACTIONS) {
		if (Math.abs(frac - candidate.value) <= 0.045) {
			return whole > 0 ? `${whole} ${candidate.char}` : candidate.char;
		}
	}

	return formatDecimal(value, 1);
}

function formatUnitForCount(unit: string, count: number | null): string {
	if (!unit || count === null) return unit;
	if (count > 1.01) {
		if (unit === "Dose") return "Dosen";
		if (unit === "Zehe") return "Zehen";
		if (unit === "Tasse") return "Tassen";
		if (unit === "Prise") return "Prisen";
		if (unit === "Scheibe") return "Scheiben";
	} else {
		if (unit === "Dosen") return "Dose";
		if (unit === "Zehen") return "Zehe";
		if (unit === "Tassen") return "Tasse";
		if (unit === "Prisen") return "Prise";
		if (unit === "Scheiben") return "Scheibe";
	}
	return unit;
}

export function scaleQuantity(
	parsed: ParsedQuantity,
	factor: number,
	locale: ResolvedLocale
): string {
	if (!parsed.scalable || parsed.min === null) {
		return parsed.raw;
	}
	if (Math.abs(factor - 1) < 1e-6) {
		return parsed.raw;
	}

	const scaledMin = parsed.min * factor;
	const minStr = formatScaledNumber(scaledMin, parsed.unit, locale);
	let numberPart = minStr;

	if (parsed.max !== null) {
		const scaledMax = parsed.max * factor;
		const maxStr = formatScaledNumber(scaledMax, parsed.unit, locale);
		if (maxStr !== minStr) {
			numberPart = `${minStr}–${maxStr}`;
		}
	}

	const effectiveCount = parsed.max !== null ? parsed.max * factor : scaledMin;
	const unitOut = formatUnitForCount(parsed.unit, effectiveCount);

	const parts: string[] = [];
	if (parsed.prefix) parts.push(parsed.prefix);
	parts.push(numberPart);
	if (unitOut) parts.push(unitOut);
	if (parsed.suffix) parts.push(parsed.suffix);

	let result = parts.join(" ").trim();

	if (parsed.paren) {
		if (parsed.paren.perItem || parsed.paren.min === null) {
			result += ` (${parsed.paren.raw})`;
		} else {
			const pMin = parsed.paren.min * factor;
			const pMinStr = formatScaledNumber(pMin, parsed.paren.unit, locale);
			let pNum = pMinStr;
			if (parsed.paren.max !== null) {
				const pMax = parsed.paren.max * factor;
				const pMaxStr = formatScaledNumber(pMax, parsed.paren.unit, locale);
				if (pMaxStr !== pMinStr) pNum = `${pMinStr}–${pMaxStr}`;
			}
			const pUnit = formatUnitForCount(
				parsed.paren.unit,
				parsed.paren.max !== null ? parsed.paren.max * factor : pMin
			);
			const pParts: string[] = [];
			if (parsed.paren.prefix) pParts.push(parsed.paren.prefix);
			pParts.push(pNum);
			if (pUnit) pParts.push(pUnit);
			if (parsed.paren.suffix) pParts.push(parsed.paren.suffix);
			result += ` (${pParts.join(" ").trim()})`;
		}
	}

	return result;
}

const SPLIT_LINE_UNIT_RE = new RegExp(
	`^(?:(${KNOWN_UNITS.join("|")})(?=$|\\s|,|\\.|\\()\\s*)?(.*)$`,
	"i"
);

export function splitIngredientLine(line: string): { quantity: string; name: string } {
	let cleaned = line
		.trim()
		.replace(/^[-*•]\s*(?:\[[ xX]\]\s*)?/, "")
		.replace(/^\d+\.\s+/, "")
		.trim();

	if (!cleaned) return { quantity: "", name: "" };

	// Support explicit "quantity | name" shortcut from editor textarea
	if (cleaned.includes("|")) {
		const [left, ...rest] = cleaned.split("|");
		return {
			quantity: left.trim(),
			name: rest.join("|").trim(),
		};
	}

	// Non-scalable leading phrases like "etwas Salz" or "n. B. Pfeffer"
	const nonScalablePrefix = cleaned.match(
		/^(etwas|evtl\.?|n\.\s*B\.|nach\s+Bedarf|nach\s+Geschmack|a\s+pinch\s+of|some)\s+(.+)$/i
	);
	if (nonScalablePrefix) {
		return {
			quantity: nonScalablePrefix[1].trim(),
			name: nonScalablePrefix[2].trim(),
		};
	}

	const numMatch = cleaned.match(
		new RegExp(
			`^((?:ca\\.?|etwa|rund|knapp|approx\\.?|about|~)\\s*)?(${NUMBER_TOKEN_PATTERN}(?:\\s*(?:–|-|bis|to)\\s*${NUMBER_TOKEN_PATTERN})?)\\s*(.*)$`,
			"i"
		)
	);
	if (!numMatch) {
		return { quantity: "", name: cleaned };
	}

	const prefix = numMatch[1] ? numMatch[1].trim() + " " : "";
	const numberPart = numMatch[2].trim();
	let rest = (numMatch[3] || "").trim();

	// Capture optional parenthetical attached right after number/unit e.g. "1 Dose (400 g) Tomaten"
	const unitMatch = rest.match(SPLIT_LINE_UNIT_RE);
	let unitPart = "";
	if (unitMatch && unitMatch[1]) {
		unitPart = unitMatch[1].trim();
		rest = (unitMatch[2] || "").trim();
	}

	let parenPart = "";
	const parenAfterUnit = rest.match(/^(\([^)]+\))\s*(.*)$/);
	if (parenAfterUnit && /\d/.test(parenAfterUnit[1])) {
		parenPart = " " + parenAfterUnit[1].trim();
		rest = parenAfterUnit[2].trim();
	}

	// Preserve size adjective like "1 große Zwiebel" -> qty "1 große", name "Zwiebel"
	const adjMatch = rest.match(
		/^(große[rs]?|kleine[rs]?|mittlere[rs]?|mittelgroße[rs]?|large|medium|small)\s+(.+)$/i
	);
	let adjPart = "";
	if (!unitPart && adjMatch) {
		adjPart = " " + adjMatch[1].trim();
		rest = adjMatch[2].trim();
	}

	const quantity = `${prefix}${numberPart}${unitPart ? " " + unitPart : ""}${parenPart}${adjPart}`.trim();
	const name = rest || cleaned;

	// If nothing remained for name, fallback safely
	if (!rest) {
		return { quantity: "", name: cleaned };
	}

	return { quantity, name };
}

export function normalizeIngredientKey(name: string): string {
	let s = name.toLowerCase().trim();
	// Strip parenthetical hints e.g. "(optional)", "(oder Hirtenkäse)", "(ca. 170 g)"
	s = s.replace(/\([^)]*\)/g, " ");
	// Strip preparation clauses after comma e.g. ", fein gewürfelt"
	s = s.split(",")[0];
	// Strip common trailing optional/alternative markers
	s = s.replace(/\b(?:optional|nach\s+geschmack|nach\s+bedarf|zum\s+anbraten|zum\s+garnieren)\b/g, " ");
	// Normalize common German plural/singular endings lightly for grouping
	s = s.replace(/\(n\)|\(en\)|\(e\)/g, "");
	s = s.replace(/\s+/g, " ").trim();
	return s;
}

interface CanonicalUnitResult {
	unitKey: string;
	displayUnit: string;
	multiplier: number;
}

function canonicalizeUnit(unit: string): CanonicalUnitResult {
	const u = unit.trim();
	const low = u.toLowerCase();

	if (low === "kg") return { unitKey: "g", displayUnit: "g", multiplier: 1000 };
	if (low === "g") return { unitKey: "g", displayUnit: "g", multiplier: 1 };
	if (low === "l" || low === "liter") return { unitKey: "ml", displayUnit: "ml", multiplier: 1000 };
	if (low === "ml") return { unitKey: "ml", displayUnit: "ml", multiplier: 1 };
	if (low === "dl") return { unitKey: "ml", displayUnit: "ml", multiplier: 100 };
	if (low === "cl") return { unitKey: "ml", displayUnit: "ml", multiplier: 10 };
	if (low === "el" || low === "esslöffel" || low === "tbsp" || low === "tablespoon" || low === "tablespoons") {
		return { unitKey: "EL", displayUnit: "EL", multiplier: 1 };
	}
	if (low === "tl" || low === "teelöffel" || low === "tsp" || low === "teaspoon" || low === "teaspoons") {
		return { unitKey: "TL", displayUnit: "TL", multiplier: 1 };
	}
	if (low === "dose" || low === "dosen" || low === "can" || low === "cans") {
		return { unitKey: "Dose", displayUnit: "Dose", multiplier: 1 };
	}
	if (low === "zehe" || low === "zehen" || low === "clove" || low === "cloves") {
		return { unitKey: "Zehe", displayUnit: "Zehe", multiplier: 1 };
	}
	if (low === "stück" || low === "stück(e)" || low === "stk." || low === "piece" || low === "pieces" || low === "") {
		return { unitKey: "count", displayUnit: u === "Stück(e)" ? "Stück" : u, multiplier: 1 };
	}

	return { unitKey: low, displayUnit: u, multiplier: 1 };
}

export interface MergeableIngredientInput {
	parsedQuantity: ParsedQuantity;
	name: string;
	scaleFactor: number;
}

export interface MergedIngredientResult {
	key: string;
	name: string;
	quantityDisplay: string;
	fullLine: string;
}

export function mergeIngredients(
	entries: MergeableIngredientInput[],
	locale: ResolvedLocale
): MergedIngredientResult[] {
	interface GroupBucket {
		key: string;
		displayName: string;
		numericSums: Map<
			string,
			{ min: number; max: number; hasRange: boolean; displayUnit: string }
		>;
		unmergeableParts: string[];
	}

	const buckets = new Map<string, GroupBucket>();

	for (const entry of entries) {
		const key = normalizeIngredientKey(entry.name) || entry.name.toLowerCase().trim();
		if (!key) continue;

		let bucket = buckets.get(key);
		if (!bucket) {
			const cleanName = entry.name.replace(/\s*\(optional\)\s*/gi, "").trim() || entry.name.trim();
			bucket = {
				key,
				displayName: cleanName,
				numericSums: new Map(),
				unmergeableParts: [],
			};
			buckets.set(key, bucket);
		}

		const q = entry.parsedQuantity;
		// Keep entries with per-item parens (e.g. "2 Dosen (à 425 g)") or suffix as formatted parts if suffix differs
		if (!q.scalable || q.min === null || q.suffix || q.paren) {
			const scaled = scaleQuantity(q, entry.scaleFactor, locale);
			if (scaled && !bucket.unmergeableParts.includes(scaled)) {
				bucket.unmergeableParts.push(scaled);
			}
			continue;
		}

		const canon = canonicalizeUnit(q.unit);
		const scaledMin = q.min * entry.scaleFactor * canon.multiplier;
		const scaledMax = (q.max ?? q.min) * entry.scaleFactor * canon.multiplier;
		const existing = bucket.numericSums.get(canon.unitKey);
		if (existing) {
			existing.min += scaledMin;
			existing.max += scaledMax;
			if (q.max !== null) existing.hasRange = true;
			if (!existing.displayUnit && canon.displayUnit) {
				existing.displayUnit = canon.displayUnit;
			}
		} else {
			bucket.numericSums.set(canon.unitKey, {
				min: scaledMin,
				max: scaledMax,
				hasRange: q.max !== null,
				displayUnit: canon.displayUnit,
			});
		}
	}

	const results: MergedIngredientResult[] = [];
	for (const bucket of buckets.values()) {
		const qtyParts: string[] = [];

		for (const [unitKey, sum] of bucket.numericSums.entries()) {
			let displayUnit = sum.displayUnit;
			let minVal = sum.min;
			let maxVal = sum.max;

			if (unitKey === "g" && minVal >= 1000) {
				minVal /= 1000;
				maxVal /= 1000;
				displayUnit = "kg";
			} else if (unitKey === "ml" && minVal >= 1000) {
				minVal /= 1000;
				maxVal /= 1000;
				displayUnit = locale === "de" ? "Liter" : "l";
			}

			const minStr = formatScaledNumber(minVal, displayUnit, locale);
			let valStr = minStr;
			if (sum.hasRange) {
				const maxStr = formatScaledNumber(maxVal, displayUnit, locale);
				if (maxStr !== minStr) valStr = `${minStr}–${maxStr}`;
			}

			const finalUnit = formatUnitForCount(displayUnit, sum.hasRange ? maxVal : minVal);
			qtyParts.push(finalUnit ? `${valStr} ${finalUnit}` : valStr);
		}

		for (const extra of bucket.unmergeableParts) {
			if (extra) qtyParts.push(extra);
		}

		const quantityDisplay = qtyParts.join(" + ").trim();
		const fullLine = quantityDisplay
			? `${quantityDisplay} ${bucket.displayName}`.trim()
			: bucket.displayName;

		results.push({
			key: bucket.key,
			name: bucket.displayName,
			quantityDisplay,
			fullLine,
		});
	}

	return results;
}

export function buildIngredientItem(
	rawQuantity: string,
	name: string,
	group?: string
): IngredientItem {
	const cleanQty = rawQuantity.trim();
	const cleanName = name.trim();
	const optional = /\b(?:optional|evtl\.?|nach\s+wunsch)\b/i.test(
		`${cleanQty} ${cleanName}`
	);
	return {
		rawQuantity: cleanQty,
		parsedQuantity: parseQuantity(cleanQty),
		name: cleanName,
		group,
		optional,
	};
}

export function escapeMarkdownTableCell(text: string): string {
	return text.replace(/\|/g, "\\|").trim();
}
