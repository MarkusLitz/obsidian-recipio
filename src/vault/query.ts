import { RecipeFilterState, RecipeRecord } from "../types";

export function queryRecipes(
	recipes: RecipeRecord[],
	filter: RecipeFilterState
): RecipeRecord[] {
	const tokens = filter.query
		.trim()
		.toLowerCase()
		.split(/\s+/)
		.filter((tok) => tok.length > 0);

	const selectedTagLower = filter.selectedTag
		? filter.selectedTag.trim().toLowerCase()
		: null;

	const filtered = recipes.filter((r) => {
		if (filter.favoritesOnly && !r.favorite) return false;

		if (filter.maxTimeMinutes !== null) {
			const effectiveTime =
				r.totalTimeMinutes ?? r.cookTimeMinutes ?? r.prepTimeMinutes;
			if (effectiveTime === null || effectiveTime > filter.maxTimeMinutes) {
				return false;
			}
		}

		if (filter.minRating !== null) {
			if (r.rating === null || r.rating < filter.minRating) return false;
		}

		if (selectedTagLower) {
			const allLabels = [
				...r.tags.map((t) => t.toLowerCase()),
				...(r.category ? [r.category.toLowerCase()] : []),
				...(r.cuisine ? [r.cuisine.toLowerCase()] : []),
			];
			if (!allLabels.includes(selectedTagLower)) return false;
		}

		if (tokens.length > 0) {
			for (const tok of tokens) {
				if (!r.searchableText.includes(tok)) return false;
			}
		}

		return true;
	});

	const sorted = [...filtered];
	sorted.sort((a, b) => {
		switch (filter.sort) {
			case "title-desc":
				return b.title.localeCompare(a.title, undefined, { sensitivity: "base" });
			case "time-asc": {
				const ta = a.totalTimeMinutes ?? a.cookTimeMinutes ?? a.prepTimeMinutes;
				const tb = b.totalTimeMinutes ?? b.cookTimeMinutes ?? b.prepTimeMinutes;
				if (ta === null && tb === null) {
					return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
				}
				if (ta === null) return 1;
				if (tb === null) return -1;
				if (ta !== tb) return ta - tb;
				return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
			}
			case "rating-desc": {
				const ra = a.rating ?? -1;
				const rb = b.rating ?? -1;
				if (ra !== rb) return rb - ra;
				if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
				return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
			}
			case "modified-desc":
				if (a.mtime !== b.mtime) return b.mtime - a.mtime;
				return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
			case "title-asc":
			default:
				return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
		}
	});

	return sorted;
}

export function collectFilterTags(
	recipes: RecipeRecord[],
	excludedTag: string
): Array<{ tag: string; count: number }> {
	const counts = new Map<string, { display: string; count: number }>();
	const excludedLower = excludedTag.trim().replace(/^#/, "").toLowerCase();

	for (const recipe of recipes) {
		const seenForRecipe = new Set<string>();
		const labels = [
			...recipe.tags,
			...(recipe.category ? [recipe.category] : []),
			...(recipe.cuisine ? [recipe.cuisine] : []),
		];

		for (const label of labels) {
			const clean = label.trim().replace(/^#/, "");
			if (!clean) continue;
			const lower = clean.toLowerCase();
			if (seenForRecipe.has(lower)) continue;
			seenForRecipe.add(lower);

			const existing = counts.get(lower);
			if (existing) {
				existing.count += 1;
			} else {
				counts.set(lower, { display: clean, count: 1 });
			}
		}
	}

	// Hide generic umbrella recipeTag if > 85% of recipes carry it so real sub-tags stand out
	const total = recipes.length;
	if (excludedLower && total > 0) {
		const umbrella = counts.get(excludedLower);
		if (umbrella && umbrella.count / total >= 0.85) {
			counts.delete(excludedLower);
		}
	}

	return [...counts.values()]
		.sort((a, b) => {
			if (b.count !== a.count) return b.count - a.count;
			return a.display.localeCompare(b.display, undefined, { sensitivity: "base" });
		})
		.map((entry) => ({ tag: entry.display, count: entry.count }));
}
