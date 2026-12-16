import { App, Modal, Notice, TFile, normalizePath, setIcon } from "obsidian";
import { t } from "../i18n";
import { ensureFolderExists } from "../importer/imageDownloader";
import {
	buildShoppingDraftItems,
	insertItemsIntoShoppingList,
	parseShoppingListSections,
} from "../shopping/shoppingList";
import {
	AggregatedShoppingItem,
	RecipeRecord,
	RecipeVariant,
	RecipioSettings,
	ResolvedLocale,
	ShoppingListSection,
} from "../types";

export class ShoppingListModal extends Modal {
	private recipe: RecipeRecord;
	private variant: RecipeVariant;
	private settings: RecipioSettings;
	private locale: ResolvedLocale;
	private currentServings: number;
	private baseServings: number;
	private targetSection: string;
	private sections: ShoppingListSection[] = [];
	private existingOpenItems: string[] = [];
	private items: AggregatedShoppingItem[] = [];
	private manualSelections = new Map<string, boolean>();

	private servingsDisplayEl!: HTMLElement;
	private listContainerEl!: HTMLElement;
	private confirmBtnEl!: HTMLButtonElement;

	constructor(
		app: App,
		recipe: RecipeRecord,
		variant: RecipeVariant,
		initialServings: number | null,
		settings: RecipioSettings,
		locale: ResolvedLocale
	) {
		super(app);
		this.recipe = recipe;
		this.variant = variant;
		this.settings = settings;
		this.locale = locale;
		this.baseServings = variant.servings && variant.servings > 0 ? variant.servings : 1;
		this.currentServings =
			initialServings && initialServings > 0 ? initialServings : this.baseServings;
		this.targetSection = settings.defaultShoppingSection.trim();
	}

	onOpen(): void {
		void this.renderAsync();
	}

	private async renderAsync(): Promise<void> {
		const { contentEl, modalEl } = this;
		contentEl.empty();
		modalEl.addClass("rcp-modal", "rcp-shopping-modal");

		await this.loadExistingShoppingList();
		this.recomputeItems();

		const header = contentEl.createDiv({ cls: "rcp-modal-header" });
		const iconSpan = header.createSpan({ cls: "rcp-modal-icon" });
		setIcon(iconSpan, "shopping-cart");
		const titleWrap = header.createDiv();
		titleWrap.createEl("h2", { text: t(this.locale, "shoppingModalTitle") });
		titleWrap.createDiv({
			cls: "rcp-modal-subtitle",
			text:
				this.recipe.variants.length > 1
					? `${this.recipe.title} — ${this.variant.title}`
					: this.recipe.title,
		});

		// Controls row: portion adjuster + section picker
		const controls = contentEl.createDiv({ cls: "rcp-shop-controls" });

		if (this.variant.servings !== null) {
			const portionGroup = controls.createDiv({ cls: "rcp-shop-portions" });
			portionGroup.createSpan({
				cls: "rcp-field-label",
				text: `${t(this.locale, "portionsLabel")}:`,
			});

			const minusBtn = portionGroup.createEl("button", {
				cls: "rcp-stepper-btn",
				text: "−",
				attr: { "aria-label": t(this.locale, "decreaseServings") },
			});
			this.servingsDisplayEl = portionGroup.createSpan({
				cls: "rcp-stepper-val",
				text: String(this.currentServings),
			});
			const plusBtn = portionGroup.createEl("button", {
				cls: "rcp-stepper-btn",
				text: "+",
				attr: { "aria-label": t(this.locale, "increaseServings") },
			});
			portionGroup.createSpan({
				cls: "rcp-stepper-unit",
				text: this.variant.servingsUnit,
			});

			const step = this.baseServings >= 100 ? 50 : this.baseServings >= 20 ? 5 : 1;
			minusBtn.addEventListener("click", () => {
				this.currentServings = Math.max(0.5, this.currentServings - step);
				this.servingsDisplayEl.textContent = String(this.currentServings);
				this.recomputeItems();
				this.renderList();
			});
			plusBtn.addEventListener("click", () => {
				this.currentServings = this.currentServings + step;
				this.servingsDisplayEl.textContent = String(this.currentServings);
				this.recomputeItems();
				this.renderList();
			});
		}

		// Target section dropdown
		const sectionWrap = controls.createDiv({ cls: "rcp-shop-section-wrap" });
		sectionWrap.createEl("label", {
			cls: "rcp-field-label",
			text: t(this.locale, "shoppingSectionLabel"),
		});
		const selectEl = sectionWrap.createEl("select", { cls: "dropdown rcp-select" });
		selectEl.createEl("option", {
			value: "",
			text: t(this.locale, "shoppingSectionDefault"),
		});

		const seenHeadings = new Set<string>();
		for (const sec of this.sections) {
			if (!sec.heading) continue;
			seenHeadings.add(sec.heading.toLowerCase());
			selectEl.createEl("option", {
				value: sec.heading,
				text: `# ${sec.heading}`,
			});
		}
		if (
			this.targetSection &&
			!seenHeadings.has(this.targetSection.toLowerCase())
		) {
			selectEl.createEl("option", {
				value: this.targetSection,
				text: `# ${this.targetSection}`,
			});
		}
		selectEl.value = this.targetSection;
		selectEl.addEventListener("change", () => {
			this.targetSection = selectEl.value;
		});

		// Quick select toolbar
		const quickBar = contentEl.createDiv({ cls: "rcp-shop-quickbar" });
		const allBtn = quickBar.createEl("button", {
			cls: "rcp-link-btn",
			text: t(this.locale, "shoppingSelectAll"),
		});
		allBtn.addEventListener("click", () => {
			for (const item of this.items) {
				item.selected = true;
				this.manualSelections.set(item.key, true);
			}
			this.renderList();
		});

		const noneBtn = quickBar.createEl("button", {
			cls: "rcp-link-btn",
			text: t(this.locale, "shoppingSelectNone"),
		});
		noneBtn.addEventListener("click", () => {
			for (const item of this.items) {
				item.selected = false;
				this.manualSelections.set(item.key, false);
			}
			this.renderList();
		});

		this.listContainerEl = contentEl.createDiv({ cls: "rcp-shop-list" });

		// Footer
		const footer = contentEl.createDiv({ cls: "rcp-modal-footer" });
		const cancelBtn = footer.createEl("button", {
			cls: "rcp-btn",
			text: t(this.locale, "btnCancel"),
		});
		cancelBtn.addEventListener("click", () => this.close());

		this.confirmBtnEl = footer.createEl("button", {
			cls: "mod-cta rcp-btn",
		});
		this.confirmBtnEl.addEventListener("click", () => {
			void this.handleSubmit();
		});

		this.renderList();
	}

	private async loadExistingShoppingList(): Promise<void> {
		const path = normalizePath(this.settings.shoppingListPath.trim() || "Shopping.md");
		const file = this.app.vault.getAbstractFileByPath(path);
		if (file instanceof TFile) {
			const content = await this.app.vault.cachedRead(file);
			const parsed = parseShoppingListSections(content);
			this.sections = parsed.sections;
			this.existingOpenItems = parsed.existingOpenItems;
		} else {
			this.sections = [];
			this.existingOpenItems = [];
		}
	}

	private recomputeItems(): void {
		const scaleFactor =
			this.variant.servings && this.variant.servings > 0
				? this.currentServings / this.baseServings
				: 1;

		const fresh = buildShoppingDraftItems(
			this.variant.ingredients,
			scaleFactor,
			this.settings,
			this.existingOpenItems,
			this.locale
		);

		for (const item of fresh) {
			const override = this.manualSelections.get(item.key);
			if (override !== undefined) {
				item.selected = override;
			}
		}

		this.items = fresh;
	}

	private renderList(): void {
		this.listContainerEl.empty();

		if (this.items.length === 0) {
			this.listContainerEl.createDiv({
				cls: "rcp-muted-note",
				text: t(this.locale, "shoppingEmptyIngredients"),
			});
			this.updateConfirmButton();
			return;
		}

		for (const item of this.items) {
			const row = this.listContainerEl.createEl("label", {
				cls: "rcp-shop-item",
			});

			const cb = row.createEl("input", { type: "checkbox" });
			cb.checked = item.selected;
			cb.addEventListener("change", () => {
				item.selected = cb.checked;
				this.manualSelections.set(item.key, cb.checked);
				this.updateConfirmButton();
			});

			const textSpan = row.createSpan({ cls: "rcp-shop-item-text" });
			if (item.quantityDisplay) {
				textSpan.createSpan({
					cls: "rcp-shop-item-qty",
					text: `${item.quantityDisplay} `,
				});
			}
			textSpan.createSpan({ text: item.name });

			if (item.isPantryStaple) {
				row.createSpan({
					cls: "rcp-badge rcp-badge-muted",
					text: t(this.locale, "shoppingBadgePantry"),
				});
			}
			if (item.alreadyOnList) {
				row.createSpan({
					cls: "rcp-badge rcp-badge-warn",
					text: t(this.locale, "shoppingBadgeOnList"),
				});
			}
		}

		this.updateConfirmButton();
	}

	private updateConfirmButton(): void {
		const count = this.items.filter((i) => i.selected).length;
		this.confirmBtnEl.textContent = t(this.locale, "shoppingConfirmBtn", {
			count,
		});
		this.confirmBtnEl.disabled = count === 0;
	}

	private async handleSubmit(): Promise<void> {
		const selectedLines = this.items
			.filter((i) => i.selected)
			.map((i) => i.fullLine);

		if (selectedLines.length === 0) {
			new Notice(t(this.locale, "shoppingNothingSelected"));
			return;
		}

		const targetPath = normalizePath(
			this.settings.shoppingListPath.trim() || "Shopping.md"
		);

		this.confirmBtnEl.disabled = true;

		try {
			const existing = this.app.vault.getAbstractFileByPath(targetPath);
			if (existing instanceof TFile) {
				await this.app.vault.process(existing, (content) =>
					insertItemsIntoShoppingList(content, selectedLines, this.targetSection)
				);
			} else {
				const slashIdx = targetPath.lastIndexOf("/");
				if (slashIdx > 0) {
					await ensureFolderExists(this.app, targetPath.slice(0, slashIdx));
				}
				const initialContent = insertItemsIntoShoppingList(
					"",
					selectedLines,
					this.targetSection
				);
				await this.app.vault.create(targetPath, initialContent);
			}

			new Notice(
				t(this.locale, "shoppingAddedNotice", {
					count: selectedLines.length,
					path: targetPath,
				})
			);
			this.close();
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			new Notice(t(this.locale, "shoppingWriteError", { error: msg }));
			this.confirmBtnEl.disabled = false;
		}
	}
}
