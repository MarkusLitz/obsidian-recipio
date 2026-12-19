import {
	Component,
	ItemView,
	MarkdownRenderer,
	Platform,
	TFile,
	WorkspaceLeaf,
	setIcon,
} from "obsidian";
import { resolveLocale, t } from "../i18n";
import type RecipioPlugin from "../main";
import { scaleQuantity } from "../parser/quantity";
import {
	RecipeFilterState,
	RecipeRecord,
	RecipeVariant,
	ResolvedLocale,
	SortOption,
	ViewLayout,
} from "../types";
import { setRecipeFavorite, setRecipeRating } from "../vault/frontmatterWriter";
import { collectFilterTags, queryRecipes } from "../vault/recipeIndex";
import { RecipeEditorModal } from "../ui/RecipeEditorModal";
import { ShoppingListModal } from "../ui/ShoppingListModal";
import { shouldAutoFocusSearch, shouldFocusSearchOnKeydown } from "./shortcuts";

export const VIEW_TYPE_RECIPIO = "recipio-cookbook-view";

function hashString(input: string): number {
	let h = 0;
	for (let i = 0; i < input.length; i++) {
		h = (h * 31 + input.charCodeAt(i)) | 0;
	}
	return Math.abs(h);
}

function pickPlaceholderIcon(recipe: RecipeRecord): string {
	const haystack = `${recipe.title} ${recipe.tags.join(" ")}`.toLowerCase();
	if (/suppe|eintopf|brühe|ramen|dal|soup/.test(haystack)) return "soup";
	if (/waffel|kuchen|pudding|milchreis|grieß|nachtisch|dampfnudel|amerikaner|cake|dessert/.test(haystack)) {
		return "cake-slice";
	}
	if (/frühstück|porridge|kefir|breakfast/.test(haystack)) return "coffee";
	if (/salat|sommerrolle|gemüse|salad/.test(haystack)) return "salad";
	return "utensils";
}

function extractDomainLabel(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./i, "");
	} catch {
		return url;
	}
}

export class CookbookView extends ItemView {
	private plugin: RecipioPlugin;
	private mode: "overview" | "detail" = "overview";
	private activeRecipePath: string | null = null;
	private activeVariantIndex = 0;
	private scaledServings: number | null = null;
	private layout: ViewLayout;
	private filter: RecipeFilterState;
	private savedScrollTop = 0;

	private unsubscribeIndex: (() => void) | null = null;
	private markdownComponent: Component | null = null;
	private searchDebounceTimer: number | null = null;
	private focusTimers: number[] = [];
	private scrollerEl: HTMLElement | null = null;
	private listBodyEl: HTMLElement | null = null;
	private countBadgeEl: HTMLElement | null = null;
	private searchInputEl: HTMLInputElement | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: RecipioPlugin) {
		super(leaf);
		this.plugin = plugin;
		this.layout = plugin.settings.defaultLayout;
		this.filter = {
			query: "",
			favoritesOnly: false,
			maxTimeMinutes: null,
			minRating: null,
			selectedTag: null,
			sort: plugin.settings.defaultSort,
		};
	}

	getViewType(): string {
		return VIEW_TYPE_RECIPIO;
	}

	getDisplayText(): string {
		const locale = resolveLocale(this.plugin.settings.language);
		if (this.mode === "detail" && this.activeRecipePath) {
			const rec = this.plugin.index.getByPath(this.activeRecipePath);
			if (rec) return rec.title;
		}
		return t(locale, "cookbookTitle");
	}

	getIcon(): string {
		return "utensils";
	}

	async onOpen(): Promise<void> {
		this.unsubscribeIndex = this.plugin.index.subscribe(() => {
			this.refresh();
		});
		this.registerDomEvent(
			this.contentEl.ownerDocument,
			"keydown",
			(ev: KeyboardEvent) => this.handleDocumentKeydown(ev),
			{ capture: true }
		);
		this.registerDomEvent(this.contentEl, "pointerdown", () => {
			this.clearFocusTimers();
		});
		this.registerEvent(
			this.app.workspace.on("active-leaf-change", (leaf) => {
				if (leaf === this.leaf && this.mode === "overview") {
					this.scheduleFocusSearch();
				}
			})
		);
		this.render();
		this.scheduleFocusSearch();
	}

	async onClose(): Promise<void> {
		if (this.unsubscribeIndex) {
			this.unsubscribeIndex();
			this.unsubscribeIndex = null;
		}
		if (this.searchDebounceTimer !== null) {
			window.clearTimeout(this.searchDebounceTimer);
			this.searchDebounceTimer = null;
		}
		this.clearFocusTimers();
		this.unloadMarkdownComponent();
		this.searchInputEl = null;
	}

	private clearFocusTimers(): void {
		for (const timerId of this.focusTimers) {
			window.clearTimeout(timerId);
		}
		this.focusTimers = [];
	}

	private isViewActive(): boolean {
		if (this.app.workspace.getActiveViewOfType(CookbookView) === this) {
			return true;
		}
		if (this.app.workspace.getMostRecentLeaf() === this.leaf) {
			return true;
		}
		return (
			this.leaf.view === this &&
			this.containerEl.closest(".workspace-leaf.mod-active") !== null
		);
	}

	focusSearch(options?: { select?: boolean; caret?: [number, number] | null }): void {
		if (!this.searchInputEl || !this.searchInputEl.isConnected) return;
		const doc = this.contentEl.ownerDocument;
		const allowed = shouldAutoFocusSearch({
			mode: this.mode,
			isMobile: Platform.isMobile,
			isActiveView: this.isViewActive(),
			hasOpenModal: doc.querySelector(".modal-container") !== null,
		});
		if (!allowed) return;

		this.searchInputEl.focus({ preventScroll: true });
		if (options?.caret) {
			this.searchInputEl.setSelectionRange(options.caret[0], options.caret[1]);
		} else if (options?.select) {
			this.searchInputEl.select();
		}
	}

	scheduleFocusSearch(options?: { select?: boolean; caret?: [number, number] | null }): void {
		this.clearFocusTimers();
		this.focusSearch(options);

		const delays = [40, 120, 260];
		for (const delay of delays) {
			const timerId = window.setTimeout(() => {
				this.focusTimers = this.focusTimers.filter((id) => id !== timerId);
				if (
					this.searchInputEl &&
					this.contentEl.ownerDocument.activeElement === this.searchInputEl
				) {
					return;
				}
				this.focusSearch(options);
			}, delay);
			this.focusTimers.push(timerId);
		}
	}

	private isEditableElement(target: EventTarget | null): boolean {
		if (!(target instanceof HTMLElement)) return false;
		const tag = target.tagName;
		if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
			return true;
		}
		return target.isContentEditable;
	}

	private handleDocumentKeydown(ev: KeyboardEvent): void {
		const doc = this.contentEl.ownerDocument;
		const target = ev.target;
		const isInsideOrBody =
			target instanceof Node
				? this.contentEl.contains(target) || target === doc.body
				: true;

		const shouldFocus = shouldFocusSearchOnKeydown({
			key: ev.key,
			ctrlKey: ev.ctrlKey,
			metaKey: ev.metaKey,
			altKey: ev.altKey,
			mode: this.mode,
			isActiveView: this.isViewActive(),
			hasOpenModal: doc.querySelector(".modal-container") !== null,
			isEditableTarget: this.isEditableElement(target),
			isTargetInsideViewOrBody: isInsideOrBody,
		});

		if (!shouldFocus || !this.searchInputEl || !this.searchInputEl.isConnected) {
			return;
		}

		ev.preventDefault();
		ev.stopPropagation();
		this.searchInputEl.focus();
		this.searchInputEl.select();
	}

	openRecipeDetail(filePath: string): void {
		this.clearFocusTimers();
		if (this.mode === "overview" && this.scrollerEl) {
			this.savedScrollTop = this.scrollerEl.scrollTop;
		}
		this.mode = "detail";
		this.activeRecipePath = filePath;
		this.activeVariantIndex = 0;
		const rec = this.plugin.index.getByPath(filePath);
		this.scaledServings = rec?.variants[0]?.servings ?? rec?.servings ?? null;
		this.render();
	}

	showOverview(): void {
		this.mode = "overview";
		this.activeRecipePath = null;
		this.render();
		this.scheduleFocusSearch();
	}

	refresh(): void {
		const doc = this.contentEl.ownerDocument;
		const wasSearchFocused =
			this.searchInputEl !== null && doc.activeElement === this.searchInputEl;
		const caret: [number, number] | null =
			wasSearchFocused && this.searchInputEl
				? [
						this.searchInputEl.selectionStart ?? this.filter.query.length,
						this.searchInputEl.selectionEnd ?? this.filter.query.length,
					]
				: null;

		if (this.mode === "overview" && this.scrollerEl) {
			this.savedScrollTop = this.scrollerEl.scrollTop;
		}
		this.render();

		if (wasSearchFocused) {
			this.focusSearch({ caret });
		} else if (
			this.mode === "overview" &&
			this.isViewActive() &&
			!this.isEditableElement(doc.activeElement)
		) {
			this.scheduleFocusSearch();
		}
	}

	private unloadMarkdownComponent(): void {
		if (this.markdownComponent) {
			this.markdownComponent.unload();
			this.markdownComponent = null;
		}
	}

	private resolveCoverImageSrc(recipe: RecipeRecord): string | null {
		if (!recipe.imageLink) return null;
		if (/^https?:\/\//i.test(recipe.imageLink)) {
			return recipe.imageLink;
		}
		const targetFile = this.app.metadataCache.getFirstLinkpathDest(
			recipe.imageLink,
			recipe.filePath
		);
		if (targetFile instanceof TFile) {
			return this.app.vault.getResourcePath(targetFile);
		}
		return null;
	}

	private render(): void {
		const { contentEl } = this;
		this.unloadMarkdownComponent();
		this.searchInputEl = null;
		contentEl.empty();
		contentEl.addClass("rcp-root");

		const locale = resolveLocale(this.plugin.settings.language);

		if (this.mode === "detail" && this.activeRecipePath) {
			const recipe = this.plugin.index.getByPath(this.activeRecipePath);
			if (recipe) {
				this.renderDetail(contentEl, recipe, locale);
				return;
			}
			// Recipe disappeared (deleted/moved out) -> fall back cleanly
			this.mode = "overview";
			this.activeRecipePath = null;
		}

		this.renderOverview(contentEl, locale);
	}

	private renderOverview(root: HTMLElement, locale: ResolvedLocale): void {
		const allRecipes = this.plugin.index.getAll();
		const filtered = queryRecipes(allRecipes, this.filter);

		const scroller = root.createDiv({ cls: "rcp-scroller" });
		this.scrollerEl = scroller;

		// Sticky Header
		const header = scroller.createDiv({ cls: "rcp-overview-header" });
		const titleRow = header.createDiv({ cls: "rcp-title-row" });

		const titleGroup = titleRow.createDiv({ cls: "rcp-title-group" });
		const iconBox = titleGroup.createSpan({ cls: "rcp-header-icon" });
		setIcon(iconBox, "utensils");
		titleGroup.createEl("h1", {
			cls: "rcp-page-title",
			text: t(locale, "cookbookTitle"),
		});
		this.countBadgeEl = titleGroup.createSpan({
			cls: "rcp-count-pill",
			text: this.formatRecipeCount(filtered.length, locale),
		});

		const actionsGroup = titleRow.createDiv({ cls: "rcp-header-actions" });

		if (this.plugin.settings.enableImporter) {
			const importBtn = actionsGroup.createEl("button", {
				cls: "rcp-btn rcp-btn-secondary",
			});
			const impIcon = importBtn.createSpan({ cls: "rcp-btn-icon" });
			setIcon(impIcon, "link");
			importBtn.createSpan({ text: t(locale, "btnImportUrl") });
			importBtn.addEventListener("click", () => {
				new RecipeEditorModal(this.app, "import", this.plugin.settings, (file) => {
					void this.plugin.openFileInCookbook(file);
				}).open();
			});

			const newBtn = actionsGroup.createEl("button", {
				cls: "mod-cta rcp-btn",
			});
			const newIcon = newBtn.createSpan({ cls: "rcp-btn-icon" });
			setIcon(newIcon, "plus");
			newBtn.createSpan({ text: t(locale, "btnNewRecipe") });
			newBtn.addEventListener("click", () => {
				new RecipeEditorModal(this.app, "create", this.plugin.settings, (file) => {
					void this.plugin.openFileInCookbook(file);
				}).open();
			});
		}

		// Search & Controls Bar
		const controlsRow = header.createDiv({ cls: "rcp-controls-row" });

		const searchWrap = controlsRow.createDiv({ cls: "rcp-search-wrap" });
		const searchIcon = searchWrap.createSpan({ cls: "rcp-search-icon" });
		setIcon(searchIcon, "search");
		const searchInput = searchWrap.createEl("input", {
			type: "text",
			cls: "rcp-search-input",
			placeholder: t(locale, "searchPlaceholder"),
		});
		searchInput.value = this.filter.query;
		this.searchInputEl = searchInput;

		const clearBtn = searchWrap.createEl("button", {
			cls: `rcp-search-clear ${this.filter.query ? "" : "is-hidden"}`,
			attr: { "aria-label": t(locale, "clearSearch") },
		});
		setIcon(clearBtn, "x");

		searchInput.addEventListener("input", () => {
			this.filter.query = searchInput.value;
			if (this.filter.query) {
				clearBtn.removeClass("is-hidden");
			} else {
				clearBtn.addClass("is-hidden");
			}
			if (this.searchDebounceTimer !== null) {
				window.clearTimeout(this.searchDebounceTimer);
			}
			this.searchDebounceTimer = window.setTimeout(() => {
				this.searchDebounceTimer = null;
				this.renderOverviewResults(locale);
			}, 110);
		});

		clearBtn.addEventListener("click", () => {
			this.filter.query = "";
			searchInput.value = "";
			clearBtn.addClass("is-hidden");
			this.renderOverviewResults(locale);
			searchInput.focus();
		});

		const rightControls = controlsRow.createDiv({ cls: "rcp-right-controls" });

		const sortSelect = rightControls.createEl("select", {
			cls: "dropdown rcp-select",
		});
		const sortOptions: Array<[SortOption, string]> = [
			["title-asc", t(locale, "sortTitleAsc")],
			["title-desc", t(locale, "sortTitleDesc")],
			["time-asc", t(locale, "sortTimeAsc")],
			["rating-desc", t(locale, "sortRatingDesc")],
			["modified-desc", t(locale, "sortModifiedDesc")],
		];
		for (const [val, label] of sortOptions) {
			sortSelect.createEl("option", { value: val, text: label });
		}
		sortSelect.value = this.filter.sort;
		sortSelect.addEventListener("change", () => {
			this.filter.sort = sortSelect.value as SortOption;
			this.renderOverviewResults(locale);
		});

		const layoutToggle = rightControls.createDiv({ cls: "rcp-segmented" });
		const gridBtn = layoutToggle.createEl("button", {
			cls: `rcp-seg-btn ${this.layout === "grid" ? "is-active" : ""}`,
			attr: { "aria-label": t(locale, "layoutGrid"), title: t(locale, "layoutGrid") },
		});
		setIcon(gridBtn, "layout-grid");
		gridBtn.addEventListener("click", () => {
			if (this.layout !== "grid") {
				this.layout = "grid";
				this.render();
			}
		});

		const listBtn = layoutToggle.createEl("button", {
			cls: `rcp-seg-btn ${this.layout === "list" ? "is-active" : ""}`,
			attr: { "aria-label": t(locale, "layoutList"), title: t(locale, "layoutList") },
		});
		setIcon(listBtn, "list");
		listBtn.addEventListener("click", () => {
			if (this.layout !== "list") {
				this.layout = "list";
				this.render();
			}
		});

		// Filter Chips Row
		const filterBar = header.createDiv({ cls: "rcp-filter-bar" });
		this.renderFilterChips(filterBar, allRecipes, locale);

		// Results container
		this.listBodyEl = scroller.createDiv({ cls: "rcp-results-body" });
		this.renderOverviewResults(locale);

		if (this.savedScrollTop > 0) {
			scroller.scrollTop = this.savedScrollTop;
		}
	}

	private renderFilterChips(
		container: HTMLElement,
		allRecipes: RecipeRecord[],
		locale: ResolvedLocale
	): void {
		const isDefaultFilters =
			!this.filter.favoritesOnly &&
			this.filter.maxTimeMinutes === null &&
			this.filter.minRating === null &&
			this.filter.selectedTag === null;

		const allChip = container.createEl("button", {
			cls: `rcp-chip ${isDefaultFilters ? "is-active" : ""}`,
			text: t(locale, "filterAll"),
		});
		allChip.addEventListener("click", () => {
			this.filter.favoritesOnly = false;
			this.filter.maxTimeMinutes = null;
			this.filter.minRating = null;
			this.filter.selectedTag = null;
			this.render();
		});

		const favChip = container.createEl("button", {
			cls: `rcp-chip ${this.filter.favoritesOnly ? "is-active" : ""}`,
		});
		const favIcon = favChip.createSpan({ cls: "rcp-chip-icon" });
		setIcon(favIcon, "heart");
		favChip.createSpan({ text: t(locale, "filterFavorites") });
		favChip.addEventListener("click", () => {
			this.filter.favoritesOnly = !this.filter.favoritesOnly;
			this.render();
		});

		const t30Chip = container.createEl("button", {
			cls: `rcp-chip ${this.filter.maxTimeMinutes === 30 ? "is-active" : ""}`,
			text: t(locale, "filterUnder30"),
		});
		t30Chip.addEventListener("click", () => {
			this.filter.maxTimeMinutes = this.filter.maxTimeMinutes === 30 ? null : 30;
			this.render();
		});

		const t60Chip = container.createEl("button", {
			cls: `rcp-chip ${this.filter.maxTimeMinutes === 60 ? "is-active" : ""}`,
			text: t(locale, "filterUnder60"),
		});
		t60Chip.addEventListener("click", () => {
			this.filter.maxTimeMinutes = this.filter.maxTimeMinutes === 60 ? null : 60;
			this.render();
		});

		// Rating dropdown chip
		const ratingSelect = container.createEl("select", {
			cls: `dropdown rcp-chip-select ${this.filter.minRating !== null ? "is-active" : ""}`,
		});
		ratingSelect.createEl("option", { value: "", text: t(locale, "filterRatingAll") });
		ratingSelect.createEl("option", { value: "3", text: t(locale, "filterRating3") });
		ratingSelect.createEl("option", { value: "4", text: t(locale, "filterRating4") });
		ratingSelect.createEl("option", { value: "5", text: t(locale, "filterRating5") });
		ratingSelect.value =
			this.filter.minRating !== null ? String(this.filter.minRating) : "";
		ratingSelect.addEventListener("change", () => {
			this.filter.minRating = ratingSelect.value
				? Number.parseInt(ratingSelect.value, 10)
				: null;
			this.render();
		});

		// Dynamic tags
		const tags = collectFilterTags(allRecipes, this.plugin.settings.recipeTag);
		for (const tagInfo of tags.slice(0, 12)) {
			const isActive =
				this.filter.selectedTag?.toLowerCase() === tagInfo.tag.toLowerCase();
			const chip = container.createEl("button", {
				cls: `rcp-chip ${isActive ? "is-active" : ""}`,
				text: `${tagInfo.tag} (${tagInfo.count})`,
			});
			chip.addEventListener("click", () => {
				this.filter.selectedTag = isActive ? null : tagInfo.tag;
				this.render();
			});
		}

		if (!isDefaultFilters || this.filter.query.trim().length > 0) {
			const resetBtn = container.createEl("button", {
				cls: "rcp-link-btn rcp-reset-filters",
				text: t(locale, "resetFilters"),
			});
			resetBtn.addEventListener("click", () => {
				this.filter.query = "";
				this.filter.favoritesOnly = false;
				this.filter.maxTimeMinutes = null;
				this.filter.minRating = null;
				this.filter.selectedTag = null;
				this.render();
			});
		}
	}

	private formatRecipeCount(count: number, locale: ResolvedLocale): string {
		return count === 1
			? t(locale, "recipeCountSingle")
			: t(locale, "recipeCountPlural", { count });
	}

	private renderOverviewResults(locale: ResolvedLocale): void {
		if (!this.listBodyEl) return;
		this.listBodyEl.empty();

		const allRecipes = this.plugin.index.getAll();
		const filtered = queryRecipes(allRecipes, this.filter);

		if (this.countBadgeEl) {
			this.countBadgeEl.textContent = this.formatRecipeCount(filtered.length, locale);
		}

		if (allRecipes.length === 0) {
			const empty = this.listBodyEl.createDiv({ cls: "rcp-empty-state" });
			const icon = empty.createDiv({ cls: "rcp-empty-icon" });
			setIcon(icon, "book-open");
			empty.createEl("h3", { text: t(locale, "emptyVaultTitle") });
			empty.createEl("p", {
				text: t(locale, "emptyVaultDesc", {
					folder: this.plugin.settings.recipeFolder || "/",
				}),
			});
			return;
		}

		if (filtered.length === 0) {
			const empty = this.listBodyEl.createDiv({ cls: "rcp-empty-state" });
			const icon = empty.createDiv({ cls: "rcp-empty-icon" });
			setIcon(icon, "search-x");
			empty.createEl("h3", { text: t(locale, "emptyFilterTitle") });
			empty.createEl("p", { text: t(locale, "emptyFilterDesc") });
			const btn = empty.createEl("button", {
				cls: "mod-cta rcp-btn",
				text: t(locale, "resetFilters"),
			});
			btn.addEventListener("click", () => {
				this.filter.query = "";
				this.filter.favoritesOnly = false;
				this.filter.maxTimeMinutes = null;
				this.filter.minRating = null;
				this.filter.selectedTag = null;
				this.render();
			});
			return;
		}

		if (this.layout === "list") {
			const listEl = this.listBodyEl.createDiv({ cls: "rcp-list" });
			for (const recipe of filtered) {
				this.renderListItem(listEl, recipe, locale);
			}
			return;
		}

		const gridEl = this.listBodyEl.createDiv({ cls: "rcp-grid" });
		for (const recipe of filtered) {
			this.renderGridCard(gridEl, recipe, locale);
		}
	}

	private handleCardOpen(recipe: RecipeRecord, ev: MouseEvent): void {
		const openNewLeaf = ev.metaKey || ev.ctrlKey || ev.button === 1;
		if (openNewLeaf || this.plugin.settings.cardClickAction === "markdown") {
			const file = this.app.vault.getAbstractFileByPath(recipe.filePath);
			if (file instanceof TFile) {
				void this.app.workspace.getLeaf(openNewLeaf).openFile(file);
			}
			return;
		}

		this.openRecipeDetail(recipe.filePath);
	}

	private async toggleFavorite(recipe: RecipeRecord, ev: Event): Promise<void> {
		ev.stopPropagation();
		const file = this.app.vault.getAbstractFileByPath(recipe.filePath);
		if (!(file instanceof TFile)) return;
		await setRecipeFavorite(this.app, file, !recipe.favorite);
	}

	private renderCoverVisual(
		parent: HTMLElement,
		recipe: RecipeRecord,
		cls: string
	): void {
		const imgSrc = this.resolveCoverImageSrc(recipe);
		if (imgSrc) {
			const img = parent.createEl("img", {
				cls: `${cls} rcp-cover-img`,
				attr: { src: imgSrc, alt: recipe.title, decoding: "async" },
			});
			img.addEventListener("error", () => {
				img.remove();
				this.renderPlaceholderBox(parent, recipe, cls);
			});
			return;
		}
		this.renderPlaceholderBox(parent, recipe, cls);
	}

	private renderPlaceholderBox(
		parent: HTMLElement,
		recipe: RecipeRecord,
		cls: string
	): void {
		const paletteIdx = hashString(recipe.title) % 6;
		const box = parent.createDiv({
			cls: `${cls} rcp-placeholder rcp-placeholder-${paletteIdx}`,
		});
		const icon = box.createSpan({ cls: "rcp-placeholder-icon" });
		setIcon(icon, pickPlaceholderIcon(recipe));
	}

	private renderGridCard(
		grid: HTMLElement,
		recipe: RecipeRecord,
		locale: ResolvedLocale
	): void {
		const card = grid.createDiv({ cls: "rcp-card" });
		card.tabIndex = 0;
		card.addEventListener("click", (ev) => this.handleCardOpen(recipe, ev));
		card.addEventListener("auxclick", (ev) => {
			if (ev.button === 1) {
				ev.preventDefault();
				this.handleCardOpen(recipe, ev);
			}
		});
		card.addEventListener("keydown", (ev) => {
			if (ev.key === "Enter" || ev.key === " ") {
				ev.preventDefault();
				this.openRecipeDetail(recipe.filePath);
			}
		});

		const media = card.createDiv({ cls: "rcp-card-media" });
		this.renderCoverVisual(media, recipe, "rcp-card-img");

		// Favorite button
		const favBtn = media.createEl("button", {
			cls: `rcp-fav-btn ${recipe.favorite ? "is-favorite" : ""}`,
			attr: {
				"aria-label": t(
					locale,
					recipe.favorite ? "favoriteToggleRemove" : "favoriteToggleAdd"
				),
				title: t(
					locale,
					recipe.favorite ? "favoriteToggleRemove" : "favoriteToggleAdd"
				),
			},
		});
		setIcon(favBtn, "heart");
		favBtn.addEventListener("click", (ev) => {
			void this.toggleFavorite(recipe, ev);
		});

		if (recipe.totalTimeMinutes !== null) {
			media.createSpan({
				cls: "rcp-media-badge rcp-time-badge",
				text: t(locale, "minutesShort", { min: recipe.totalTimeMinutes }),
			});
		}

		if (recipe.variants.length > 1) {
			media.createSpan({
				cls: "rcp-media-badge rcp-variant-badge",
				text: t(locale, "variantsBadge", { count: recipe.variants.length }),
			});
		}

		const body = card.createDiv({ cls: "rcp-card-body" });
		body.createEl("h3", { cls: "rcp-card-title", text: recipe.title });

		const metaRow = body.createDiv({ cls: "rcp-card-meta" });
		if (recipe.rating !== null) {
			const stars = metaRow.createSpan({ cls: "rcp-stars-inline" });
			stars.textContent = "★".repeat(recipe.rating) + "☆".repeat(5 - recipe.rating);
		}
		if (recipe.servings !== null) {
			metaRow.createSpan({
				cls: "rcp-card-servings",
				text: t(locale, "servingsShort", {
					count: recipe.servings,
					unit: recipe.servingsUnit,
				}),
			});
		}

		const displayTags = recipe.tags
			.filter(
				(tg) =>
					tg.toLowerCase() !== this.plugin.settings.recipeTag.toLowerCase()
			)
			.slice(0, 3);
		if (displayTags.length > 0) {
			const tagsRow = body.createDiv({ cls: "rcp-card-tags" });
			for (const tg of displayTags) {
				tagsRow.createSpan({ cls: "rcp-tag-pill", text: tg });
			}
		}
	}

	private renderListItem(
		list: HTMLElement,
		recipe: RecipeRecord,
		locale: ResolvedLocale
	): void {
		const row = list.createDiv({ cls: "rcp-list-row" });
		row.tabIndex = 0;
		row.addEventListener("click", (ev) => this.handleCardOpen(recipe, ev));
		row.addEventListener("keydown", (ev) => {
			if (ev.key === "Enter" || ev.key === " ") {
				ev.preventDefault();
				this.openRecipeDetail(recipe.filePath);
			}
		});

		const thumb = row.createDiv({ cls: "rcp-list-thumb" });
		this.renderCoverVisual(thumb, recipe, "rcp-list-thumb-img");

		const info = row.createDiv({ cls: "rcp-list-info" });
		info.createDiv({ cls: "rcp-list-title", text: recipe.title });

		const sub = info.createDiv({ cls: "rcp-list-sub" });
		if (recipe.totalTimeMinutes !== null) {
			sub.createSpan({
				text: t(locale, "minutesShort", { min: recipe.totalTimeMinutes }),
			});
		}
		if (recipe.servings !== null) {
			sub.createSpan({
				text: t(locale, "servingsShort", {
					count: recipe.servings,
					unit: recipe.servingsUnit,
				}),
			});
		}
		if (recipe.variants.length > 1) {
			sub.createSpan({
				text: t(locale, "variantsBadge", { count: recipe.variants.length }),
			});
		}

		const displayTags = recipe.tags
			.filter(
				(tg) =>
					tg.toLowerCase() !== this.plugin.settings.recipeTag.toLowerCase()
			)
			.slice(0, 3);
		for (const tg of displayTags) {
			sub.createSpan({ cls: "rcp-tag-pill", text: tg });
		}

		const right = row.createDiv({ cls: "rcp-list-actions" });
		if (recipe.rating !== null) {
			right.createSpan({
				cls: "rcp-stars-inline",
				text: "★".repeat(recipe.rating),
			});
		}

		const favBtn = right.createEl("button", {
			cls: `rcp-fav-btn rcp-fav-btn-inline ${recipe.favorite ? "is-favorite" : ""}`,
			attr: {
				"aria-label": t(
					locale,
					recipe.favorite ? "favoriteToggleRemove" : "favoriteToggleAdd"
				),
			},
		});
		setIcon(favBtn, "heart");
		favBtn.addEventListener("click", (ev) => {
			void this.toggleFavorite(recipe, ev);
		});
	}

	private renderDetail(
		root: HTMLElement,
		recipe: RecipeRecord,
		locale: ResolvedLocale
	): void {
		const scroller = root.createDiv({ cls: "rcp-scroller rcp-detail-scroller" });
		this.scrollerEl = scroller;

		const variantIdx = Math.min(
			this.activeVariantIndex,
			Math.max(0, recipe.variants.length - 1)
		);
		this.activeVariantIndex = variantIdx;
		const activeVariant: RecipeVariant | undefined = recipe.variants[variantIdx];

		if (
			this.scaledServings === null &&
			activeVariant &&
			activeVariant.servings !== null
		) {
			this.scaledServings = activeVariant.servings;
		}

		// Top Action Bar
		const topBar = scroller.createDiv({ cls: "rcp-detail-topbar" });

		const backBtn = topBar.createEl("button", { cls: "rcp-btn rcp-btn-ghost" });
		const backIcon = backBtn.createSpan({ cls: "rcp-btn-icon" });
		setIcon(backIcon, "arrow-left");
		backBtn.createSpan({ text: t(locale, "backToCookbook") });
		backBtn.addEventListener("click", () => this.showOverview());

		const rightActions = topBar.createDiv({ cls: "rcp-detail-actions" });

		// Interactive rating
		const ratingBar = rightActions.createDiv({ cls: "rcp-rating-bar" });
		for (let star = 1; star <= 5; star++) {
			const filled = recipe.rating !== null && star <= recipe.rating;
			const starBtn = ratingBar.createEl("button", {
				cls: `rcp-star-btn ${filled ? "is-filled" : ""}`,
				text: filled ? "★" : "☆",
				attr: {
					"aria-label":
						recipe.rating === star
							? t(locale, "ratingClearTooltip")
							: t(locale, "ratingStarTooltip", { n: star }),
					title:
						recipe.rating === star
							? t(locale, "ratingClearTooltip")
							: t(locale, "ratingStarTooltip", { n: star }),
				},
			});
			starBtn.addEventListener("click", () => {
				void this.handleSetRating(recipe, star);
			});
		}

		// Favorite toggle
		const favBtn = rightActions.createEl("button", {
			cls: `rcp-btn rcp-btn-icon-only ${recipe.favorite ? "is-favorite" : ""}`,
			attr: {
				"aria-label": t(
					locale,
					recipe.favorite ? "favoriteToggleRemove" : "favoriteToggleAdd"
				),
				title: t(
					locale,
					recipe.favorite ? "favoriteToggleRemove" : "favoriteToggleAdd"
				),
			},
		});
		setIcon(favBtn, "heart");
		favBtn.addEventListener("click", (ev) => {
			void this.toggleFavorite(recipe, ev);
		});

		// Optional Shopping List button
		if (this.plugin.settings.enableShoppingList && activeVariant && activeVariant.ingredients.length > 0) {
			const shopBtn = rightActions.createEl("button", {
				cls: "rcp-btn rcp-btn-secondary",
			});
			const shopIcon = shopBtn.createSpan({ cls: "rcp-btn-icon" });
			setIcon(shopIcon, "shopping-cart");
			shopBtn.createSpan({ text: t(locale, "addToShoppingList") });
			shopBtn.addEventListener("click", () => {
				new ShoppingListModal(
					this.app,
					recipe,
					activeVariant,
					this.scaledServings,
					this.plugin.settings,
					locale
				).open();
			});
		}

		// Open Markdown button
		const openMdBtn = rightActions.createEl("button", {
			cls: "rcp-btn rcp-btn-secondary",
		});
		const mdIcon = openMdBtn.createSpan({ cls: "rcp-btn-icon" });
		setIcon(mdIcon, "file-edit");
		openMdBtn.createSpan({ text: t(locale, "openAsMarkdown") });
		openMdBtn.addEventListener("click", () => {
			const file = this.app.vault.getAbstractFileByPath(recipe.filePath);
			if (file instanceof TFile) {
				void this.app.workspace.getLeaf(false).openFile(file);
			}
		});

		// Hero Section
		const hero = scroller.createDiv({ cls: "rcp-detail-hero" });
		const imgSrc = this.resolveCoverImageSrc(recipe);
		if (imgSrc) {
			const heroMedia = hero.createDiv({ cls: "rcp-detail-hero-media" });
			heroMedia.createEl("img", {
				cls: "rcp-detail-hero-img",
				attr: { src: imgSrc, alt: recipe.title },
			});
		}

		const heroInfo = hero.createDiv({ cls: "rcp-detail-hero-info" });
		heroInfo.createEl("h1", { cls: "rcp-detail-title", text: recipe.title });

		const pills = heroInfo.createDiv({ cls: "rcp-meta-pills" });
		const prep = activeVariant?.prepTimeMinutes ?? recipe.prepTimeMinutes;
		const cook = activeVariant?.cookTimeMinutes ?? recipe.cookTimeMinutes;
		const total = activeVariant?.totalTimeMinutes ?? recipe.totalTimeMinutes;

		if (prep !== null) {
			this.addMetaPill(
				pills,
				"clock",
				`${t(locale, "prepTimeLabel")}: ${t(locale, "minutesShort", { min: prep })}`
			);
		}
		if (cook !== null) {
			this.addMetaPill(
				pills,
				"flame",
				`${t(locale, "cookTimeLabel")}: ${t(locale, "minutesShort", { min: cook })}`
			);
		}
		if (total !== null) {
			this.addMetaPill(
				pills,
				"timer",
				`${t(locale, "totalTimeLabel")}: ${t(locale, "minutesShort", { min: total })}`
			);
		}
		if (recipe.source) {
			const sourceLink = pills.createEl("a", {
				cls: "rcp-meta-pill rcp-meta-link",
				href: recipe.source,
				attr: { target: "_blank", rel: "noopener noreferrer" },
			});
			const linkIcon = sourceLink.createSpan({ cls: "rcp-pill-icon" });
			setIcon(linkIcon, "external-link");
			sourceLink.createSpan({
				text: `${t(locale, "sourceLabel")}: ${extractDomainLabel(recipe.source)}`,
			});
		}

		if (recipe.tags.length > 0) {
			const tagRow = heroInfo.createDiv({ cls: "rcp-detail-tags" });
			for (const tg of recipe.tags) {
				const tagBtn = tagRow.createEl("button", {
					cls: "rcp-tag-pill rcp-tag-clickable",
					text: `#${tg}`,
				});
				tagBtn.addEventListener("click", () => {
					this.filter.selectedTag = tg;
					this.showOverview();
				});
			}
		}

		// Multi-variant switcher tabs
		if (recipe.variants.length > 1) {
			const tabBar = scroller.createDiv({ cls: "rcp-variant-tabs" });
			recipe.variants.forEach((variant, idx) => {
				const tabBtn = tabBar.createEl("button", {
					cls: `rcp-variant-tab ${idx === variantIdx ? "is-active" : ""}`,
					text: variant.title,
				});
				tabBtn.addEventListener("click", () => {
					this.activeVariantIndex = idx;
					this.scaledServings = variant.servings;
					this.render();
				});
			});
		}

		this.markdownComponent = new Component();
		this.markdownComponent.load();

		// Structured 2-column detail vs unstructured fallback
		if (!recipe.isStructured || !activeVariant) {
			const fallbackPanel = scroller.createDiv({ cls: "rcp-detail-unstructured" });
			fallbackPanel.createDiv({
				cls: "rcp-muted-note",
				text: t(locale, "unstructuredNotice"),
			});
			const mdHost = fallbackPanel.createDiv({
				cls: "rcp-markdown-body markdown-rendered",
			});
			void MarkdownRenderer.render(
				this.app,
				recipe.rawBodyWithoutFrontmatter,
				mdHost,
				recipe.filePath,
				this.markdownComponent
			);
			return;
		}

		const bodyGrid = scroller.createDiv({ cls: "rcp-detail-grid" });

		// Left sticky column: Ingredients + Portion Scaler
		const ingPanel = bodyGrid.createDiv({ cls: "rcp-ingredients-panel" });
		const ingHeader = ingPanel.createDiv({ cls: "rcp-panel-header" });
		ingHeader.createEl("h2", { text: t(locale, "ingredientsHeading") });

		const baseServings =
			activeVariant.servings && activeVariant.servings > 0
				? activeVariant.servings
				: null;
		const currentServings =
			baseServings !== null && this.scaledServings !== null && this.scaledServings > 0
				? this.scaledServings
				: baseServings;
		const scaleFactor =
			baseServings !== null && currentServings !== null
				? currentServings / baseServings
				: 1;

		if (baseServings !== null && currentServings !== null) {
			const scalerBox = ingPanel.createDiv({ cls: "rcp-scaler-box" });
			const stepper = scalerBox.createDiv({ cls: "rcp-stepper" });

			const step =
				baseServings >= 100 ? 50 : baseServings >= 20 ? 5 : baseServings % 1 !== 0 ? 0.5 : 1;

			const minusBtn = stepper.createEl("button", {
				cls: "rcp-stepper-btn",
				text: "−",
				attr: { "aria-label": t(locale, "decreaseServings") },
			});
			const valInput = stepper.createEl("input", {
				type: "number",
				cls: "rcp-stepper-input",
			});
			valInput.min = "0.5";
			valInput.step = String(step);
			valInput.value = String(currentServings);

			const plusBtn = stepper.createEl("button", {
				cls: "rcp-stepper-btn",
				text: "+",
				attr: { "aria-label": t(locale, "increaseServings") },
			});

			scalerBox.createSpan({
				cls: "rcp-stepper-unit",
				text: activeVariant.servingsUnit,
			});

			if (Math.abs(scaleFactor - 1) > 1e-4) {
				const resetBtn = scalerBox.createEl("button", {
					cls: "rcp-link-btn rcp-scaler-reset",
					text: `${t(locale, "resetServings")} (×${Number(scaleFactor.toFixed(2))})`,
				});
				resetBtn.addEventListener("click", () => {
					this.scaledServings = baseServings;
					this.render();
				});
			}

			minusBtn.addEventListener("click", () => {
				this.scaledServings = Math.max(0.5, Number((currentServings - step).toFixed(2)));
				this.render();
			});
			plusBtn.addEventListener("click", () => {
				this.scaledServings = Number((currentServings + step).toFixed(2));
				this.render();
			});
			valInput.addEventListener("change", () => {
				const parsed = Number.parseFloat(valInput.value.replace(",", "."));
				if (Number.isFinite(parsed) && parsed > 0) {
					this.scaledServings = parsed;
					this.render();
				} else {
					valInput.value = String(currentServings);
				}
			});
		} else if (activeVariant.servingsLabel) {
			ingPanel.createDiv({
				cls: "rcp-muted-note",
				text: activeVariant.servingsLabel,
			});
		}

		// Render grouped ingredients
		const ingListWrap = ingPanel.createDiv({ cls: "rcp-ingredients-list" });
		let currentGroup: string | undefined;
		const isScaled = Math.abs(scaleFactor - 1) > 1e-4;

		for (const item of activeVariant.ingredients) {
			if (item.group && item.group !== currentGroup) {
				currentGroup = item.group;
				ingListWrap.createEl("h3", {
					cls: "rcp-ing-group-title",
					text: currentGroup,
				});
			}

			const row = ingListWrap.createDiv({ cls: "rcp-ing-row" });
			const scaledQty = scaleQuantity(item.parsedQuantity, scaleFactor, locale);
			row.createSpan({
				cls: `rcp-ing-qty ${isScaled && item.parsedQuantity.scalable ? "is-scaled" : ""}`,
				text: scaledQty,
			});
			row.createSpan({
				cls: "rcp-ing-name",
				text: item.name,
			});
		}

		// Bottom Shopping List CTA inside ingredients panel for easy access on mobile
		if (this.plugin.settings.enableShoppingList && activeVariant.ingredients.length > 0) {
			const panelFooter = ingPanel.createDiv({ cls: "rcp-ing-footer" });
			const shopCta = panelFooter.createEl("button", {
				cls: "rcp-btn rcp-btn-secondary rcp-btn-full",
			});
			const sIcon = shopCta.createSpan({ cls: "rcp-btn-icon" });
			setIcon(sIcon, "shopping-cart");
			shopCta.createSpan({ text: t(locale, "addToShoppingList") });
			shopCta.addEventListener("click", () => {
				new ShoppingListModal(
					this.app,
					recipe,
					activeVariant,
					this.scaledServings,
					this.plugin.settings,
					locale
				).open();
			});
		}

		// Right column: Instructions via Obsidian MarkdownRenderer
		const instPanel = bodyGrid.createDiv({ cls: "rcp-instructions-panel" });
		instPanel.createEl("h2", { text: t(locale, "instructionsHeading") });
		const mdContainer = instPanel.createDiv({
			cls: "rcp-markdown-body markdown-rendered",
		});

		if (activeVariant.instructionsMarkdown) {
			void MarkdownRenderer.render(
				this.app,
				activeVariant.instructionsMarkdown,
				mdContainer,
				recipe.filePath,
				this.markdownComponent
			);
		}
	}

	private async handleSetRating(recipe: RecipeRecord, star: number): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(recipe.filePath);
		if (!(file instanceof TFile)) return;
		const nextRating = recipe.rating === star ? null : star;
		await setRecipeRating(this.app, file, nextRating);
	}

	private addMetaPill(parent: HTMLElement, iconName: string, text: string): void {
		const pill = parent.createSpan({ cls: "rcp-meta-pill" });
		const icon = pill.createSpan({ cls: "rcp-pill-icon" });
		setIcon(icon, iconName);
		pill.createSpan({ text });
	}
}
