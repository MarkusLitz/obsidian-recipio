import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import esbuild from "esbuild";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "recipio-test-"));
const obsidianStubFile = path.join(tmpDir, "obsidian-stub.ts");
const entryFile = path.join(tmpDir, "bundle-entry.ts");
const outFile = path.join(tmpDir, "bundle.mjs");

fs.writeFileSync(
	obsidianStubFile,
	`
let mockLanguage = "de";
export function __setMockLanguage(lang: string): void { mockLanguage = lang; }
export function getLanguage(): string { return mockLanguage; }
export const moment = { locale: () => mockLanguage };
`
);

const projectRoot = process.cwd();
fs.writeFileSync(
	entryFile,
	`
export * from ${JSON.stringify(path.join(projectRoot, "src/types.ts"))};
export * from ${JSON.stringify(path.join(projectRoot, "src/i18n.ts"))};
export * from ${JSON.stringify(path.join(projectRoot, "src/parser/quantity.ts"))};
export * from ${JSON.stringify(path.join(projectRoot, "src/parser/recipeParser.ts"))};
export * from ${JSON.stringify(path.join(projectRoot, "src/vault/query.ts"))};
export * from ${JSON.stringify(path.join(projectRoot, "src/importer/htmlRecipeParser.ts"))};
export * from ${JSON.stringify(path.join(projectRoot, "src/importer/imageValidation.ts"))};
export * from ${JSON.stringify(path.join(projectRoot, "src/importer/markdownGenerator.ts"))};
export * from ${JSON.stringify(path.join(projectRoot, "src/shopping/shoppingList.ts"))};
export * from ${JSON.stringify(path.join(projectRoot, "src/views/shortcuts.ts"))};
export { __setMockLanguage } from "obsidian";
`
);

await esbuild.build({
	entryPoints: [entryFile],
	bundle: true,
	format: "esm",
	platform: "node",
	target: "es2021",
	outfile: outFile,
	alias: {
		obsidian: obsidianStubFile,
	},
});

const lib = await import(outFile);

test.after(() => {
	fs.rmSync(tmpDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// 1. Quantity Engine & Scaling
// ---------------------------------------------------------------------------
test("parseQuantity & scaleQuantity handle real vault edge cases", () => {
	// Unicode fraction
	const qHalf = lib.parseQuantity("½ TL");
	assert.equal(qHalf.scalable, true);
	assert.equal(qHalf.min, 0.5);
	assert.equal(lib.scaleQuantity(qHalf, 2, "de"), "1 TL");
	assert.equal(lib.scaleQuantity(qHalf, 0.5, "de"), "¼ TL");

	// Mixed unicode fraction
	const qMixed = lib.parseQuantity("1 ¼ Liter");
	assert.equal(qMixed.scalable, true);
	assert.equal(qMixed.min, 1.25);
	assert.equal(lib.scaleQuantity(qMixed, 2, "de"), "2,5 Liter");

	// German thousands dot
	const qThousand = lib.parseQuantity("1.000 g");
	assert.equal(qThousand.scalable, true);
	assert.equal(qThousand.min, 1000);
	assert.equal(lib.scaleQuantity(qThousand, 0.5, "de"), "500 g");
	assert.equal(lib.scaleQuantity(qThousand, 2, "de"), "2.000 g");

	// Comma decimal
	const qComma = lib.parseQuantity("2,5 Liter");
	assert.equal(qComma.min, 2.5);
	assert.equal(lib.scaleQuantity(qComma, 2, "de"), "5 Liter");

	// Range + ca.
	const qRange = lib.parseQuantity("4–5");
	assert.equal(qRange.min, 4);
	assert.equal(qRange.max, 5);
	assert.equal(lib.scaleQuantity(qRange, 2, "de"), "8–10");

	const qCa = lib.parseQuantity("ca. 200 ml");
	assert.equal(qCa.prefix, "ca.");
	assert.equal(qCa.min, 200);
	assert.equal(lib.scaleQuantity(qCa, 1.5, "de"), "ca. 300 ml");

	// Per-item parenthetical MUST NOT double inner weight!
	const qPerItem = lib.parseQuantity("2 Dosen (à 425 g)");
	assert.equal(qPerItem.min, 2);
	assert.equal(qPerItem.paren?.perItem, true);
	assert.equal(lib.scaleQuantity(qPerItem, 2, "de"), "4 Dosen (à 425 g)");

	// Total/alternative parenthetical SHOULD scale both values
	const qAltParen = lib.parseQuantity("1 Dose (400 g)");
	assert.equal(qAltParen.paren?.perItem, false);
	assert.equal(lib.scaleQuantity(qAltParen, 2, "de"), "2 Dosen (800 g)");

	const qCups = lib.parseQuantity("450 g (ca. 3 Tassen)");
	assert.equal(lib.scaleQuantity(qCups, 2, "de"), "900 g (ca. 6 Tassen)");

	const qQuarterCup = lib.parseQuantity("60 ml (1/4 Tasse)");
	assert.equal(lib.scaleQuantity(qQuarterCup, 2, "de"), "120 ml (½ Tasse)");

	// Dotted culinary unit
	const qGeh = lib.parseQuantity("1 geh. EL");
	assert.equal(qGeh.min, 1);
	assert.equal(lib.scaleQuantity(qGeh, 2, "de"), "2 geh. EL");

	// Non-scalable
	for (const nonScalable of ["n. B.", "evtl.", "etwas", ""]) {
		const q = lib.parseQuantity(nonScalable);
		assert.equal(q.scalable, false);
		assert.equal(lib.scaleQuantity(q, 3, "de"), nonScalable);
	}
});

test("splitIngredientLine & mergeIngredients handle units cleanly", () => {
	assert.deepEqual(lib.splitIngredientLine("- 200 g Mehl"), {
		quantity: "200 g",
		name: "Mehl",
	});
	assert.deepEqual(lib.splitIngredientLine("1/2 cup olive oil"), {
		quantity: "1/2 cup",
		name: "olive oil",
	});
	assert.deepEqual(lib.splitIngredientLine("1 Dose (400 g) Tomaten"), {
		quantity: "1 Dose (400 g)",
		name: "Tomaten",
	});

	const merged = lib.mergeIngredients(
		[
			{ parsedQuantity: lib.parseQuantity("250 g"), name: "Mehl", scaleFactor: 1 },
			{ parsedQuantity: lib.parseQuantity("1 kg"), name: "Mehl", scaleFactor: 1 },
			{ parsedQuantity: lib.parseQuantity("500 ml"), name: "Milch", scaleFactor: 1 },
			{ parsedQuantity: lib.parseQuantity("1 Liter"), name: "Milch", scaleFactor: 1 },
			{ parsedQuantity: lib.parseQuantity("200 g"), name: "Tomaten", scaleFactor: 1 },
			{ parsedQuantity: lib.parseQuantity("1 Dose"), name: "Tomaten", scaleFactor: 1 },
		],
		"de"
	);

	const mehl = merged.find((m) => m.key === "mehl");
	assert.equal(mehl?.quantityDisplay, "1,25 kg");

	const milch = merged.find((m) => m.key === "milch");
	assert.equal(milch?.quantityDisplay, "1,5 Liter");

	const tomaten = merged.find((m) => m.key === "tomaten");
	assert.equal(tomaten?.quantityDisplay, "200 g + 1 Dose");
});

// ---------------------------------------------------------------------------
// 2. Recipe Parser
// ---------------------------------------------------------------------------
test("parseRecipeMarkdown handles table, subgroups, multi-variants, bullet lists, overrides, and exclusion", () => {
	const sample = `---
tags:
  - Rezepte
  - Suppen
rating: 5
favorite: true
---

## Zutaten für 4 Portionen

### Für die Suppe

| Menge | Zutat |
| --- | --- |
| 500 g | Kartoffeln, gewürfelt |
| 1 TL | Salz |

## Zubereitung

---

Arbeitszeit ca. 15 Minuten | Koch-/Backzeit ca. 25 Minuten | Gesamtzeit ca. 40 Minuten

Alles kochen.

![[suppe.jpg]]
`;
	const rec = lib.parseRecipeMarkdown("Rezepte/Suppe.md", "Suppe", sample);
	assert.ok(rec);
	assert.equal(rec.isStructured, true);
	assert.equal(rec.favorite, true);
	assert.equal(rec.rating, 5);
	assert.equal(rec.servings, 4);
	assert.equal(rec.prepTimeMinutes, 15);
	assert.equal(rec.cookTimeMinutes, 25);
	assert.equal(rec.totalTimeMinutes, 40);
	assert.equal(rec.imageLink, "suppe.jpg");
	assert.equal(rec.variants.length, 1);
	assert.equal(rec.variants[0].ingredients.length, 2);
	assert.equal(rec.variants[0].ingredients[0].group, "Für die Suppe");
	assert.ok(!rec.variants[0].instructionsMarkdown.includes("![[suppe.jpg]]"));

	// Bullet-list English recipe
	const bulletSample = `---
tags: [Rezepte, Dinner]
---
## Ingredients for 2 servings
- 250 g Pasta
- 2 tbsp Olive oil

## Instructions
Boil pasta and toss with oil.
`;
	const bulletRec = lib.parseRecipeMarkdown("Rezepte/Pasta.md", "Pasta", bulletSample);
	assert.ok(bulletRec);
	assert.equal(bulletRec.isStructured, true);
	assert.equal(bulletRec.servings, 2);
	assert.equal(bulletRec.variants[0].ingredients.length, 2);
	assert.equal(bulletRec.variants[0].ingredients[0].rawQuantity, "250 g");

	// Exclusion via recipe: false
	const excluded = lib.parseRecipeMarkdown(
		"Rezepte/Gartabelle.md",
		"Gartabelle",
		"---\nrecipe: false\n---\nText"
	);
	assert.equal(excluded, null);
});

// ---------------------------------------------------------------------------
// 3. Multi-variant Notes, Callouts & Unstructured Reference Fallback
// ---------------------------------------------------------------------------
test("parseRecipeMarkdown handles 3-variant notes with callouts, images, and unstructured tables", () => {
	const multiVariant = `---
tags:
  - Recipes
  - Breakfast
---

## Zutaten für 15 Waffeln (mit Butter)

| Menge | Zutat |
| --- | --- |
| 200 g | Butter |
| 350 g | Mehl |

## Zubereitung

---

Arbeitszeit ca. 15 Minuten | Backzeit ca. 20 Minuten | Gesamtzeit ca. 35 Minuten

Teig rühren und ausbacken.

---

## Zutaten für 10 Waffeln (Klassisch)

| Menge | Zutat |
| --- | --- |
| 250 g | Mehl |
| 250 ml | Milch |

## Zubereitung

---

Arbeitszeit ca. 10 Minuten | Backzeit ca. 15 Minuten | Gesamtzeit ca. 25 Minuten

Im Waffeleisen goldgelb backen.

> [!TIP]
> Warm mit Puderzucker servieren.

---

## Zutaten für 30 Waffeln (Große Portion)

| Menge | Zutat |
| --- | --- |
| 1.000 g | Mehl |
| 1 Liter | Milch |

## Zubereitung

---

Arbeitszeit ca. 20 Minuten | Backzeit ca. 40 Minuten | Gesamtzeit ca. 1 Stunde

Portionsweise backen.

![[waffles-cover.jpg]]
`;

	const rec = lib.parseRecipeMarkdown("Recipes/Waffles.md", "Waffles", multiVariant);
	assert.ok(rec);
	assert.equal(rec.isStructured, true);
	assert.equal(rec.variants.length, 3);
	assert.equal(rec.variants[0].servings, 15);
	assert.equal(rec.variants[1].servings, 10);
	assert.equal(rec.variants[2].servings, 30);
	assert.equal(rec.variants[2].ingredients[0].parsedQuantity.min, 1000);
	assert.ok(rec.variants[1].instructionsMarkdown.includes("> [!TIP]"));
	assert.equal(rec.imageLink, "waffles-cover.jpg");

	const chartNote = `---
tags:
  - Recipes
---

## Vegetables

| Item | Cook Time | Setting |
| --- | --- | --- |
| Broccoli | 4 min | 1 |
| Potatoes | 7 min | 1 |
`;
	const chartRec = lib.parseRecipeMarkdown(
		"Recipes/Cooking Chart.md",
		"Cooking Chart",
		chartNote
	);
	assert.ok(chartRec);
	assert.equal(chartRec.isStructured, false);
});

test("Optional local vault smoke test when RECIPIO_VAULT_RECIPES_DIR is set", () => {
	const vaultRecipesDir = process.env.RECIPIO_VAULT_RECIPES_DIR;
	if (!vaultRecipesDir || !fs.existsSync(vaultRecipesDir)) {
		return;
	}

	const files = fs
		.readdirSync(vaultRecipesDir)
		.filter((f) => f.endsWith(".md"))
		.sort();
	assert.ok(files.length > 0);

	for (const fileName of files) {
		const content = fs.readFileSync(path.join(vaultRecipesDir, fileName), "utf8");
		const basename = fileName.replace(/\.md$/, "");
		const rec = lib.parseRecipeMarkdown(`Recipes/${fileName}`, basename, content);
		assert.ok(rec, `Expected non-null record for ${fileName}`);
	}
});

// ---------------------------------------------------------------------------
// 4. Web Importer & Markdown Generator Round-Trip
// ---------------------------------------------------------------------------
test("extractRecipeFromHtml supports JSON-LD @graph, Microdata, OpenGraph & round-trips through generator", () => {
	const jsonLdHtml = `<!doctype html>
<html>
<head>
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebPage", "name": "Blog" },
    {
      "@type": "Recipe",
      "name": "K&auml;sesuppe mit Lauch&#x21;",
      "recipeYield": ["4 Portionen"],
      "prepTime": "PT15M",
      "cookTime": "PT25M",
      "totalTime": "PT40M",
      "recipeCategory": "Suppen",
      "image": [{ "@type": "ImageObject", "url": "https://example.com/suppe.jpg" }],
      "recipeIngredient": ["500 g Lauch", "200 g Schmelzkäse"],
      "recipeInstructions": [
        {
          "@type": "HowToSection",
          "name": "Vorbereitung",
          "itemListElement": [
            { "@type": "HowToStep", "text": "Lauch in Ringe schneiden." }
          ]
        }
      ]
    }
  ]
}
</script>
</head>
</html>`;

	const ldRes = lib.extractRecipeFromHtml(jsonLdHtml, "https://example.com/kaesesuppe");
	assert.equal(ldRes.quality, "full");
	assert.equal(ldRes.draft.title, "Käsesuppe mit Lauch!");
	assert.equal(ldRes.draft.servings, 4);
	assert.equal(ldRes.draft.prepTimeMinutes, 15);
	assert.equal(ldRes.draft.cookTimeMinutes, 25);
	assert.equal(ldRes.draft.totalTimeMinutes, 40);
	assert.equal(ldRes.draft.imageUrl, "https://example.com/suppe.jpg");
	assert.equal(ldRes.draft.ingredients.length, 2);
	assert.ok(ldRes.draft.instructions.includes("### Vorbereitung"));

	// Round-trip table & list formats
	for (const format of ["table", "list"]) {
		const md = lib.generateRecipeMarkdown(ldRes.draft, {
			format,
			locale: "de",
			defaultTag: "Rezepte",
			imageWikiName: "kaesesuppe-cover.jpg",
		});
		const reparsed = lib.parseRecipeMarkdown(
			"Rezepte/Käsesuppe.md",
			"Käsesuppe",
			md
		);
		assert.ok(reparsed);
		assert.equal(reparsed.isStructured, true);
		assert.equal(reparsed.servings, 4);
		assert.equal(reparsed.prepTimeMinutes, 15);
		assert.equal(reparsed.cookTimeMinutes, 25);
		assert.equal(reparsed.totalTimeMinutes, 40);
		assert.equal(reparsed.source, "https://example.com/kaesesuppe");
		assert.equal(reparsed.imageLink, "kaesesuppe-cover.jpg");
		assert.equal(reparsed.variants[0].ingredients.length, 2);
	}

	// Microdata fallback
	const microHtml = `<div itemscope itemtype="http://schema.org/Recipe">
		<h1 itemprop="name">Pfannkuchen</h1>
		<span itemprop="recipeYield">2 Portionen</span>
		<span itemprop="recipeIngredient">200 g Mehl</span>
		<div itemprop="recipeInstructions">Alles verrühren.</div>
	</div>`;
	const microRes = lib.extractRecipeFromHtml(microHtml, "https://example.com/micro");
	assert.equal(microRes.quality, "full");
	assert.equal(microRes.draft.title, "Pfannkuchen");
	assert.equal(microRes.draft.ingredients[0].name, "Mehl");

	// OpenGraph fallback
	const ogHtml = `<html><head><meta property="og:title" content="Mein Geheimrezept" /><meta property="og:image" content="https://example.com/pic.png" /></head></html>`;
	const ogRes = lib.extractRecipeFromHtml(ogHtml, "https://example.com/og");
	assert.equal(ogRes.quality, "partial");
	assert.equal(ogRes.draft.title, "Mein Geheimrezept");
	assert.equal(ogRes.draft.imageUrl, "https://example.com/pic.png");

	// Chefkoch-style JSON-LD @graph @id reference resolution
	const chefkochHtml = `<!doctype html>
<html>
<head>
<meta property="og:image" content="https://img.chefkoch-cdn.de/fallback.jpg" />
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "ImageObject",
      "@id": "https://www.chefkoch.de/rezepte/123/test.html#primaryimage",
      "url": "https://img.chefkoch-cdn.de/rezepte/123/test.jpg",
      "contentUrl": "https://img.chefkoch-cdn.de/rezepte/123/test.jpg",
      "width": 960,
      "height": 540
    },
    {
      "@type": "Recipe",
      "name": "Chefkoch Test",
      "image": { "@id": "https://www.chefkoch.de/rezepte/123/test.html#primaryimage" },
      "recipeIngredient": ["100 g Reis"],
      "recipeInstructions": "Kochen."
    }
  ]
}
</script>
</head>
</html>`;
	const ckRes = lib.extractRecipeFromHtml(
		chefkochHtml,
		"https://www.chefkoch.de/rezepte/123/test.html"
	);
	assert.equal(ckRes.draft.imageUrl, "https://img.chefkoch-cdn.de/rezepte/123/test.jpg");

	// Unresolved @id reference must NEVER return the .html#primaryimage URL, falls back to og:image
	const unresolvedIdHtml = `<!doctype html>
<html>
<head>
<meta property="og:image" content="https://img.chefkoch-cdn.de/fallback.jpg" />
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Recipe",
  "name": "Unresolved Image Ref",
  "image": { "@id": "https://www.chefkoch.de/rezepte/123/test.html#primaryimage" },
  "recipeIngredient": ["100 g Reis"]
}
</script>
</head>
</html>`;
	const unresolvedRes = lib.extractRecipeFromHtml(
		unresolvedIdHtml,
		"https://www.chefkoch.de/rezepte/123/test.html"
	);
	assert.equal(unresolvedRes.draft.imageUrl, "https://img.chefkoch-cdn.de/fallback.jpg");
});

test("isValidImageResponse validates magic bytes and rejects HTML payloads", () => {
	const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
	assert.deepEqual(lib.isValidImageResponse(jpeg, "image/jpeg"), {
		valid: true,
		extension: "jpg",
	});

	const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
	assert.deepEqual(lib.isValidImageResponse(png, "image/png"), {
		valid: true,
		extension: "png",
	});

	const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0, 0, 0, 0, 0]);
	assert.deepEqual(lib.isValidImageResponse(gif), {
		valid: true,
		extension: "gif",
	});

	const webp = new Uint8Array([
		0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
	]);
	assert.deepEqual(lib.isValidImageResponse(webp, "image/webp"), {
		valid: true,
		extension: "webp",
	});

	const htmlBytes = new TextEncoder().encode("<!DOCTYPE html><html><body>Hi</body></html>");
	assert.deepEqual(lib.isValidImageResponse(htmlBytes, "image/jpeg"), {
		valid: false,
		extension: null,
	});
	assert.deepEqual(lib.isValidImageResponse(htmlBytes, "text/html; charset=utf-8"), {
		valid: false,
		extension: null,
	});
});

// ---------------------------------------------------------------------------
// 5. Shopping List Engine
// ---------------------------------------------------------------------------
test("shoppingList handles sections, pantry staples, deduplication, and lossless insertion", () => {
	const shoppingMd = `---
tasks: []
---

- [ ] Pasta
- [ ] Eier
- [x] Milk

# Supermarket
- [ ] Bread
- [ ] Dish soap

# Farmers Market
- [ ] Apples
`;

	const parsed = lib.parseShoppingListSections(shoppingMd);
	assert.equal(parsed.sections.length, 3);
	assert.equal(parsed.sections[0].heading, "");
	assert.equal(parsed.sections[1].heading, "Supermarket");
	assert.equal(parsed.sections[2].heading, "Farmers Market");

	// Open items includes Eier, excludes checked Milk
	assert.equal(lib.matchesExistingShoppingItem("Eier", parsed.existingOpenItems), true);
	assert.equal(lib.matchesExistingShoppingItem("Milk", parsed.existingOpenItems), false);

	// Pantry staple detection
	const staples = ["Salz", "Pfeffer", "Schwarzer Pfeffer", "Wasser"];
	assert.equal(lib.isPantryStaple("Salz und schwarzer Pfeffer", staples), true);
	assert.equal(lib.isPantryStaple("Kartoffeln", staples), false);

	// Lossless insertion into default top section
	const afterTop = lib.insertItemsIntoShoppingList(
		shoppingMd,
		["400 g Tomaten", "2 Zwiebeln"],
		""
	);
	assert.ok(afterTop.startsWith("---\ntasks: []\n---\n"));
	assert.ok(
		afterTop.includes("- [x] Milk\n- [ ] 400 g Tomaten\n- [ ] 2 Zwiebeln\n\n# Supermarket")
	);

	// Lossless insertion into # Supermarket
	const afterMarket = lib.insertItemsIntoShoppingList(
		shoppingMd,
		["250 g Butter"],
		"Supermarket"
	);
	assert.ok(
		afterMarket.includes("- [ ] Dish soap\n- [ ] 250 g Butter\n\n# Farmers Market")
	);
});

// ---------------------------------------------------------------------------
// 6. Querying, Tag Collection & i18n
// ---------------------------------------------------------------------------
test("queryRecipes, collectFilterTags & i18n behave accurately", () => {
	const r1 = lib.parseRecipeMarkdown(
		"Rezepte/Kartoffelsuppe.md",
		"Kartoffelsuppe",
		`---\ntags: [Rezepte, Suppen]\nfavorite: true\nrating: 5\n---\n## Zutaten für 4 Portionen\n| Menge | Zutat |\n| --- | --- |\n| 500 g | Kartoffeln |\n## Zubereitung\nGesamtzeit ca. 25 Minuten\nKochen.`
	);
	const r2 = lib.parseRecipeMarkdown(
		"Rezepte/Gulasch.md",
		"Gulasch",
		`---\ntags: [Rezepte]\nrating: 3\n---\n## Zutaten für 4 Portionen\n| Menge | Zutat |\n| --- | --- |\n| 600 g | Pilze |\n## Zubereitung\nGesamtzeit ca. 65 Minuten\nSchmoren.`
	);

	const all = [r1, r2];

	// Ingredient search
	const byIng = lib.queryRecipes(all, {
		query: "kartoffeln",
		favoritesOnly: false,
		maxTimeMinutes: null,
		minRating: null,
		selectedTag: null,
		sort: "title-asc",
	});
	assert.deepEqual(
		byIng.map((r) => r.basename),
		["Kartoffelsuppe"]
	);

	// Time + Favorites filter
	const quickFav = lib.queryRecipes(all, {
		query: "",
		favoritesOnly: true,
		maxTimeMinutes: 30,
		minRating: 4,
		selectedTag: "Suppen",
		sort: "rating-desc",
	});
	assert.deepEqual(
		quickFav.map((r) => r.basename),
		["Kartoffelsuppe"]
	);

	// collectFilterTags hides generic umbrella tag when >= 85% carry it
	const tags = lib.collectFilterTags(all, "Rezepte");
	assert.deepEqual(tags, [{ tag: "Suppen", count: 1 }]);

	// i18n auto resolution
	lib.__setMockLanguage("de");
	assert.equal(lib.resolveLocale("auto"), "de");
	lib.__setMockLanguage("en");
	assert.equal(lib.resolveLocale("auto"), "en");
	assert.equal(lib.resolveLocale("de"), "de");
	assert.equal(lib.t("en", "cookbookTitle"), "Cookbook");
});

// ---------------------------------------------------------------------------
// 7. Overview "/" Search Focus Shortcut
// ---------------------------------------------------------------------------
test("shouldFocusSearchOnKeydown intercepts '/' only in overview without hijacking inputs or modals", () => {
	const base = {
		key: "/",
		ctrlKey: false,
		metaKey: false,
		altKey: false,
		mode: "overview",
		isActiveView: true,
		hasOpenModal: false,
		isEditableTarget: false,
		isTargetInsideViewOrBody: true,
	};

	assert.equal(lib.shouldFocusSearchOnKeydown(base), true);
	// Detail view must not capture
	assert.equal(lib.shouldFocusSearchOnKeydown({ ...base, mode: "detail" }), false);
	// Inactive split pane must not capture
	assert.equal(lib.shouldFocusSearchOnKeydown({ ...base, isActiveView: false }), false);
	// Typing "/" inside an input/textarea/search box must not hijack
	assert.equal(lib.shouldFocusSearchOnKeydown({ ...base, isEditableTarget: true }), false);
	// Open modal must not capture
	assert.equal(lib.shouldFocusSearchOnKeydown({ ...base, hasOpenModal: true }), false);
	// Focus inside sidebar outside view must not capture
	assert.equal(
		lib.shouldFocusSearchOnKeydown({ ...base, isTargetInsideViewOrBody: false }),
		false
	);
	// Modifier combos and other keys must not capture
	assert.equal(lib.shouldFocusSearchOnKeydown({ ...base, ctrlKey: true }), false);
	assert.equal(lib.shouldFocusSearchOnKeydown({ ...base, metaKey: true }), false);
	assert.equal(lib.shouldFocusSearchOnKeydown({ ...base, key: "f" }), false);
});

test("shouldAutoFocusSearch focuses overview search only on active desktop view without modal", () => {
	const base = {
		mode: "overview",
		isMobile: false,
		isActiveView: true,
		hasOpenModal: false,
	};

	assert.equal(lib.shouldAutoFocusSearch(base), true);
	assert.equal(lib.shouldAutoFocusSearch({ ...base, mode: "detail" }), false);
	assert.equal(lib.shouldAutoFocusSearch({ ...base, isMobile: true }), false);
	assert.equal(lib.shouldAutoFocusSearch({ ...base, isActiveView: false }), false);
	assert.equal(lib.shouldAutoFocusSearch({ ...base, hasOpenModal: true }), false);
});
