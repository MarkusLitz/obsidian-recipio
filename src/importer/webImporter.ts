import { requestUrl } from "obsidian";
import { ImportedRecipeDraft } from "../types";
import { extractRecipeFromHtml } from "./htmlRecipeParser";

export { decodeHtmlEntities, extractRecipeFromHtml } from "./htmlRecipeParser";

export async function fetchRecipeFromUrl(
	url: string
): Promise<{ draft: ImportedRecipeDraft; quality: "full" | "partial" }> {
	const trimmed = url.trim();
	if (!/^https?:\/\/\S+/i.test(trimmed)) {
		throw new Error("Invalid URL");
	}

	const response = await requestUrl({
		url: trimmed,
		method: "GET",
		headers: {
			Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
			"Accept-Language": "de-DE,de;q=0.9,en;q=0.8",
		},
	});

	if (response.status >= 400) {
		throw new Error(`HTTP ${response.status}`);
	}

	return extractRecipeFromHtml(response.text, trimmed);
}
