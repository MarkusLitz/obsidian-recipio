import { t } from "../i18n";
import { escapeMarkdownTableCell } from "../parser/quantity";
import {
	ImportedRecipeDraft,
	OutputIngredientFormat,
	ResolvedLocale,
} from "../types";

export interface GenerateMarkdownOptions {
	format: OutputIngredientFormat;
	locale: ResolvedLocale;
	defaultTag: string;
	imageWikiName?: string | null;
}

function yamlScalar(val: string): string {
	if (/[:#[\]{}&*!|>'"%@`\n]/.test(val) || val.trim() !== val) {
		return JSON.stringify(val);
	}
	return val;
}

export function generateRecipeMarkdown(
	draft: ImportedRecipeDraft,
	options: GenerateMarkdownOptions
): string {
	const { format, locale, defaultTag, imageWikiName } = options;
	const lines: string[] = [];

	// YAML Frontmatter
	lines.push("---");
	if (draft.sourceUrl.trim()) {
		lines.push(`source: ${yamlScalar(draft.sourceUrl.trim())}`);
	}

	const tagSet = new Set<string>();
	if (defaultTag.trim()) {
		tagSet.add(defaultTag.trim().replace(/^#/, ""));
	}
	for (const rawTag of draft.tags) {
		const clean = rawTag.trim().replace(/^#/, "");
		if (clean) tagSet.add(clean);
	}
	if (tagSet.size > 0) {
		lines.push("tags:");
		for (const tag of tagSet) {
			lines.push(`  - ${yamlScalar(tag)}`);
		}
	}

	if (draft.servings !== null && draft.servings > 0) {
		lines.push(`servings: ${draft.servings}`);
	}
	if (draft.prepTimeMinutes !== null && draft.prepTimeMinutes > 0) {
		lines.push(`prep_time: ${draft.prepTimeMinutes}`);
	}
	if (draft.cookTimeMinutes !== null && draft.cookTimeMinutes > 0) {
		lines.push(`cook_time: ${draft.cookTimeMinutes}`);
	}
	if (draft.totalTimeMinutes !== null && draft.totalTimeMinutes > 0) {
		lines.push(`total_time: ${draft.totalTimeMinutes}`);
	}
	if (imageWikiName) {
		lines.push(`image: ${JSON.stringify(`[[${imageWikiName}]]`)}`);
	}
	lines.push("---");
	lines.push("");

	// Ingredients Section
	const unit = draft.servingsUnit.trim() || t(locale, "fieldServingsUnitDefault");
	if (draft.servings !== null && draft.servings > 0) {
		lines.push(
			`## ${t(locale, "genIngredientsFor", {
				servings: draft.servings,
				unit,
			})}`
		);
	} else {
		lines.push(`## ${t(locale, "genIngredientsWord")}`);
	}
	lines.push("");

	const hasGroups = draft.ingredients.some((i) => Boolean(i.group));
	if (hasGroups) {
		let currentGroup: string | undefined = undefined;
		let tableOpen = false;

		const openTableHeader = () => {
			if (format === "table" && !tableOpen) {
				lines.push(
					`| ${t(locale, "genTableColQty")} | ${t(locale, "genTableColName")} |`
				);
				lines.push("| --- | --- |");
				tableOpen = true;
			}
		};

		for (const item of draft.ingredients) {
			if (item.group && item.group !== currentGroup) {
				if (tableOpen) {
					lines.push("");
					tableOpen = false;
				} else if (currentGroup !== undefined) {
					lines.push("");
				}
				currentGroup = item.group;
				lines.push(`### ${currentGroup}`);
				lines.push("");
			}

			if (format === "table") {
				openTableHeader();
				const q = escapeMarkdownTableCell(item.quantity);
				const n = escapeMarkdownTableCell(item.name);
				lines.push(`| ${q} | ${n} |`);
			} else {
				const lineText = item.quantity ? `${item.quantity} ${item.name}` : item.name;
				lines.push(`- ${lineText}`);
			}
		}
	} else if (draft.ingredients.length > 0) {
		if (format === "table") {
			lines.push(
				`| ${t(locale, "genTableColQty")} | ${t(locale, "genTableColName")} |`
			);
			lines.push("| --- | --- |");
			for (const item of draft.ingredients) {
				const q = escapeMarkdownTableCell(item.quantity);
				const n = escapeMarkdownTableCell(item.name);
				lines.push(`| ${q} | ${n} |`);
			}
		} else {
			for (const item of draft.ingredients) {
				const lineText = item.quantity ? `${item.quantity} ${item.name}` : item.name;
				lines.push(`- ${lineText}`);
			}
		}
	}

	lines.push("");

	// Instructions Section
	lines.push(`## ${t(locale, "genInstructionsHeading")}`);
	lines.push("");
	lines.push("---");
	lines.push("");

	const timeParts: string[] = [];
	if (draft.prepTimeMinutes !== null && draft.prepTimeMinutes > 0) {
		timeParts.push(t(locale, "genPrepTime", { min: draft.prepTimeMinutes }));
	}
	if (draft.cookTimeMinutes !== null && draft.cookTimeMinutes > 0) {
		timeParts.push(t(locale, "genCookTime", { min: draft.cookTimeMinutes }));
	}
	const computedTotal =
		draft.totalTimeMinutes ??
		(draft.prepTimeMinutes !== null || draft.cookTimeMinutes !== null
			? (draft.prepTimeMinutes ?? 0) + (draft.cookTimeMinutes ?? 0)
			: null);
	if (computedTotal !== null && computedTotal > 0) {
		timeParts.push(t(locale, "genTotalTime", { min: computedTotal }));
	}

	if (timeParts.length > 0) {
		lines.push(timeParts.join(" | "));
		lines.push("");
	}

	if (draft.instructions.trim()) {
		lines.push(draft.instructions.trim());
		lines.push("");
	}

	if (imageWikiName) {
		lines.push(`![[${imageWikiName}]]`);
		lines.push("");
	}

	return lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}
