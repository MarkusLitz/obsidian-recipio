# Recipio for Obsidian

**Recipio** turns your Markdown recipes into a fast, visual, and mobile-friendly cookbook right inside [Obsidian](https://obsidian.md) — **100% Markdown-first**, zero database lock-in, and fully backwards-compatible with existing recipe notes.

![Recipio for Obsidian — Cookbook Overview](docs/cookbook-overview.png)

## Features

- **Cookbook Overview & Live Search:** Browse your recipes in a responsive card grid or compact list view. Search instantly across titles, tags, ingredients, and instructions, and filter by favorites, total time (`≤ 30 min`, `≤ 60 min`), star rating, or dynamic tags.
- **Beautiful Recipe Detail View:** Cover image hero, prep/cook/total time badges, clickable source domain, interactive 1–5 star ratings and favorites (saved non-destructively to YAML frontmatter only when used), and native Obsidian Markdown rendering including callouts.
- **Live Portion Scaling (`− / +`):** Adjust servings directly in the recipe view without modifying your Markdown file. Accurately scales Unicode & ASCII fractions (`½`, `1 ¼`), ranges (`4–5`), metric weights (`g`/`kg`, `ml`/`l`), and per-item parentheticals (`2 cans (à 425 g)` stays `4 cans (à 425 g)`).
- **Multi-Variant Recipe Notes:** Notes containing multiple `## Ingredients for …` sections automatically render as switchable variant tabs with independent scaling and shopping list export.
- **Optional Web URL Importer & Recipe Creator:** 100% local `schema.org/Recipe` (JSON-LD, Microdata, OpenGraph) importer with local cover image download, editable preview modal, and a manual "New recipe" form. Can be toggled off in settings.
- **Optional Shopping List Integration:** Aggregates and merges scaled ingredients (`g` + `kg`, `ml` + `l`), pre-deselects configurable pantry staples and open items already present on your shopping list note, and inserts `- [ ]` tasks cleanly into any `# Section`. Can be toggled off in settings.
- **Desktop & Mobile (`isDesktopOnly: false`):** Responsive touch-friendly layout with automatic English/German localization (`auto`, `en`, `de`).

## Screenshots

### Recipe Detail View & Live Portion Scaling

![Recipio — Recipe Detail View with Live Portion Scaling and Multi-Variant Tabs](docs/recipe-detail.png)

### Optional Modules: Local URL Importer & Smart Shopping List

| URL Importer & Recipe Editor | Shopping List Integration |
| --- | --- |
| ![Recipio — Local Schema.org URL Importer Modal](docs/url-importer.png) | ![Recipio — Smart Shopping List Modal](docs/shopping-list.png) |

## Supported Markdown Format

Recipio works out of the box with both Markdown tables and bullet lists — no forced migration required:

```markdown
---
source: https://example.com/recipes/shakshuka
tags:
  - Recipes
  - Vegetarian
---

## Ingredients for 3 servings

| Amount | Ingredient |
| --- | --- |
| 4–5 | Eggs |
| 1 can (400 g) | Crushed tomatoes |
| 100 g | Feta cheese |

## Instructions

---

Prep time ~10 min | Cook time ~20 min | Total time ~30 min

Sauté vegetables, simmer tomatoes, crack eggs into wells, and top with feta.
```

- Set `recipe: false` in YAML frontmatter to exclude reference notes (e.g., cooking charts) from the cookbook.
- Bullet-list ingredient sections (`- 200 g Flour`) are also supported seamlessly.

## Optional Modules & Settings

- **General & Cookbook:** Configure discovery mode (`By folder`, `By tag`, or `Folder or tag`), recipe folder, recipe tag, default layout, default sort order, and card click behavior (`Detail view` or `Open Markdown directly`).
- **Recipe Import & Creation (`enableImporter`):** Toggle the importer/creator UI and commands, configure local cover image downloads, attachment folder template (`{recipeFolder}/Attachments/{title}`), and Markdown table vs. bullet-list output.
- **Shopping List (`enableShoppingList`):** Toggle shopping list integration, set the target Markdown file (e.g., `Shopping.md` or `Einkaufen.md`), default `# Section`, pantry staples, and open-item deduplication.

## Installation

### BRAT (Beta / Pre-listing)
1. Install the **BRAT** plugin in Obsidian.
2. Add beta plugin: `https://github.com/MarkusLitz/obsidian-recipio`.
3. Enable **Recipio** in **Settings → Community plugins**.

### Manual Installation
1. Download `main.js`, `manifest.json`, and `styles.css` (or clone this repository and run `npm install && npm run build`).
2. Place `main.js`, `manifest.json`, and `styles.css` into `<your-vault>/.obsidian/plugins/recipio/`.
3. Reload Obsidian and enable **Recipio** under **Community plugins**.

## Privacy & Security

- **100% local:** No telemetry, no external backend servers, and no API keys required.
- **Network requests only on explicit user action:** The plugin only performs `GET` requests via Obsidian's `requestUrl` when you explicitly click **Fetch** in the URL importer or save an imported cover image locally.
- **Zero runtime dependencies:** Self-contained bundle built for Obsidian Desktop and Mobile.

## Development

```bash
npm install
npm run build
npm test
```
