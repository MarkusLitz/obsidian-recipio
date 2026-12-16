import { mergeIngredients, normalizeIngredientKey } from "../parser/quantity";
import {
	AggregatedShoppingItem,
	IngredientItem,
	RecipioSettings,
	ResolvedLocale,
	ShoppingListSection,
} from "../types";

export function parseShoppingListSections(markdown: string): {
	sections: ShoppingListSection[];
	existingOpenItems: string[];
} {
	const lines = markdown.split(/\r?\n/);
	let contentStartLine = 0;

	// Skip YAML frontmatter if present
	if (lines[0]?.trim() === "---") {
		for (let i = 1; i < lines.length; i++) {
			if (lines[i].trim() === "---") {
				contentStartLine = i + 1;
				break;
			}
		}
	}

	const sections: ShoppingListSection[] = [];
	const existingOpenItems: string[] = [];

	let currentSection: ShoppingListSection = {
		heading: "",
		label: "",
		startLine: contentStartLine,
		endLine: lines.length - 1,
	};
	sections.push(currentSection);

	for (let i = contentStartLine; i < lines.length; i++) {
		const line = lines[i];
		const h1 = line.match(/^#\s+(.+?)\s*$/);
		if (h1) {
			currentSection.endLine = i - 1;
			currentSection = {
				heading: h1[1].trim(),
				label: h1[1].trim(),
				startLine: i + 1,
				endLine: lines.length - 1,
			};
			sections.push(currentSection);
			continue;
		}

		// Collect ONLY unchecked open tasks; ignore checked - [x]
		const openTask = line.match(/^\s*-\s*\[\s\]\s+(.+)$/);
		if (openTask) {
			existingOpenItems.push(openTask[1].trim());
		}
	}

	return { sections, existingOpenItems };
}

function escapeRegExp(val: string): string {
	return val.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function isPantryStaple(ingredientName: string, staples: string[]): boolean {
	const normName = normalizeIngredientKey(ingredientName);
	const rawLower = ingredientName.toLowerCase();
	if (!normName && !rawLower) return false;

	for (const staple of staples) {
		const clean = staple.trim().toLowerCase();
		if (!clean) continue;
		const wordRe = new RegExp(
			`(?:^|\\s|,|\\/|und|and)${escapeRegExp(clean)}(?:$|\\s|,|\\/)`,
			"i"
		);
		if (wordRe.test(normName) || wordRe.test(rawLower)) {
			return true;
		}
	}
	return false;
}

export function matchesExistingShoppingItem(
	ingredientName: string,
	existingOpenItems: string[]
): boolean {
	const targetKey = normalizeIngredientKey(ingredientName);
	if (!targetKey || targetKey.length < 2) return false;

	const targetWordRe = new RegExp(
		`(?:^|\\s|,|\\()${escapeRegExp(targetKey)}(?:$|\\s|,|\\))`,
		"i"
	);

	for (const openLine of existingOpenItems) {
		const openLower = openLine.toLowerCase();
		const openKey = normalizeIngredientKey(openLine);
		if (openKey === targetKey) return true;
		if (targetWordRe.test(openLower)) return true;

		// Also check if open item appears cleanly inside ingredient name (e.g. "Eier" vs "Eier (M)")
		if (openKey.length >= 3) {
			const openRe = new RegExp(
				`(?:^|\\s|,|\\()${escapeRegExp(openKey)}(?:$|\\s|,|\\))`,
				"i"
			);
			if (openRe.test(targetKey)) return true;
		}
	}

	return false;
}

export function buildShoppingDraftItems(
	ingredients: IngredientItem[],
	scaleFactor: number,
	settings: RecipioSettings,
	existingOpenItems: string[],
	locale: ResolvedLocale
): AggregatedShoppingItem[] {
	const merged = mergeIngredients(
		ingredients.map((item) => ({
			parsedQuantity: item.parsedQuantity,
			name: item.name,
			scaleFactor,
		})),
		locale
	);

	return merged.map((entry) => {
		const staple = isPantryStaple(entry.name, settings.pantryStaples);
		const onList = matchesExistingShoppingItem(entry.name, existingOpenItems);
		const selected =
			!staple && !(settings.deduplicateExistingItems && onList);

		return {
			key: entry.key,
			name: entry.name,
			quantityDisplay: entry.quantityDisplay,
			fullLine: entry.fullLine,
			isPantryStaple: staple,
			alreadyOnList: onList,
			selected,
		};
	});
}

export function insertItemsIntoShoppingList(
	markdown: string,
	linesToInsert: string[],
	targetSectionHeading: string
): string {
	const taskLines = linesToInsert
		.map((l) => l.trim())
		.filter((l) => l.length > 0)
		.map((l) => `- [ ] ${l}`);

	if (taskLines.length === 0) return markdown;

	if (!markdown.trim()) {
		if (!targetSectionHeading.trim()) {
			return taskLines.join("\n") + "\n";
		}
		return `# ${targetSectionHeading.trim()}\n${taskLines.join("\n")}\n`;
	}

	const lines = markdown.split(/\r?\n/);
	const { sections } = parseShoppingListSections(markdown);
	const targetNorm = targetSectionHeading.trim().toLowerCase();

	const targetSection = targetNorm
		? sections.find((s) => s.heading.trim().toLowerCase() === targetNorm)
		: sections[0];

	if (!targetSection) {
		const out = [...lines];
		if (out.length > 0 && out[out.length - 1].trim() !== "") {
			out.push("");
		}
		out.push(`# ${targetSectionHeading.trim()}`);
		out.push(...taskLines);
		return out.join("\n").replace(/\n+$/, "") + "\n";
	}

	// Find last non-empty line within targetSection
	let insertAfter = targetSection.startLine - 1;
	for (let i = targetSection.startLine; i <= targetSection.endLine; i++) {
		if (lines[i]?.trim() !== "") {
			insertAfter = i;
		}
	}

	const before = lines.slice(0, insertAfter + 1);
	const after = lines.slice(insertAfter + 1);

	const result: string[] = [...before, ...taskLines];

	// Ensure at least one blank line before a following H1 section if `after` starts directly with `#` or had blank lines
	if (after.length > 0) {
		if (after[0].trim() !== "") {
			result.push("");
		}
		result.push(...after);
	}

	return result.join("\n").replace(/\n+$/, "") + "\n";
}
