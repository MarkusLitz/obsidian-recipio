import { App, Modal, Notice, TFile, normalizePath, setIcon } from "obsidian";
import { resolveLocale, t } from "../i18n";
import {
	downloadRecipeImage,
	ensureFolderExists,
	sanitizeFileName,
} from "../importer/imageDownloader";
import { generateRecipeMarkdown } from "../importer/markdownGenerator";
import { fetchRecipeFromUrl } from "../importer/webImporter";
import { splitIngredientLine } from "../parser/quantity";
import {
	ImportedIngredientDraft,
	ImportedRecipeDraft,
	RecipioSettings,
} from "../types";

export class RecipeEditorModal extends Modal {
	private mode: "import" | "create";
	private settings: RecipioSettings;
	private onCreated: (file: TFile) => void;
	private draft: ImportedRecipeDraft;
	private downloadImageChecked: boolean;

	// Form refs
	private urlInput!: HTMLInputElement;
	private fetchBtn!: HTMLButtonElement;
	private statusEl!: HTMLElement;
	private titleInput!: HTMLInputElement;
	private sourceInput!: HTMLInputElement;
	private servingsInput!: HTMLInputElement;
	private servingsUnitInput!: HTMLInputElement;
	private prepInput!: HTMLInputElement;
	private cookInput!: HTMLInputElement;
	private totalInput!: HTMLInputElement;
	private tagsInput!: HTMLInputElement;
	private imageUrlInput!: HTMLInputElement;
	private imagePreviewEl!: HTMLImageElement;
	private downloadCheckbox!: HTMLInputElement;
	private ingredientsArea!: HTMLTextAreaElement;
	private instructionsArea!: HTMLTextAreaElement;
	private saveBtn!: HTMLButtonElement;

	constructor(
		app: App,
		mode: "import" | "create",
		settings: RecipioSettings,
		onCreated: (file: TFile) => void
	) {
		super(app);
		this.mode = mode;
		this.settings = settings;
		this.onCreated = onCreated;
		this.downloadImageChecked = settings.downloadImages;

		const locale = resolveLocale(settings.language);
		this.draft = {
			title: "",
			sourceUrl: "",
			servings: settings.defaultServings || 4,
			servingsUnit: t(locale, "fieldServingsUnitDefault"),
			prepTimeMinutes: null,
			cookTimeMinutes: null,
			totalTimeMinutes: null,
			tags: settings.recipeTag ? [settings.recipeTag] : [],
			imageUrl: null,
			ingredients: [],
			instructions: "",
		};
	}

	onOpen(): void {
		const { contentEl, modalEl } = this;
		contentEl.empty();
		modalEl.addClass("rcp-modal");

		const locale = resolveLocale(this.settings.language);

		const header = contentEl.createDiv({ cls: "rcp-modal-header" });
		const iconSpan = header.createSpan({ cls: "rcp-modal-icon" });
		setIcon(iconSpan, this.mode === "import" ? "link" : "plus-circle");
		header.createEl("h2", {
			text: t(
				locale,
				this.mode === "import" ? "modalImportTitle" : "modalCreateTitle"
			),
		});

		if (this.mode === "import") {
			const urlSection = contentEl.createDiv({ cls: "rcp-url-bar" });
			this.urlInput = urlSection.createEl("input", {
				type: "url",
				cls: "rcp-input rcp-url-input",
				placeholder: t(locale, "urlFieldPlaceholder"),
			});
			this.fetchBtn = urlSection.createEl("button", {
				cls: "mod-cta rcp-btn",
				text: t(locale, "btnFetchRecipe"),
			});
			this.fetchBtn.addEventListener("click", () => {
				void this.handleFetch();
			});
			this.urlInput.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter") {
					ev.preventDefault();
					void this.handleFetch();
				}
			});
		}

		this.statusEl = contentEl.createDiv({ cls: "rcp-modal-status is-hidden" });

		const form = contentEl.createDiv({ cls: "rcp-form" });

		// Title
		this.titleInput = this.addField(
			form,
			t(locale, "fieldTitle"),
			"text",
			this.draft.title,
			t(locale, "fieldTitlePlaceholder")
		);

		// Source URL
		this.sourceInput = this.addField(
			form,
			t(locale, "fieldSourceUrl"),
			"url",
			this.draft.sourceUrl,
			"https://..."
		);

		// Row: Servings, Unit, Prep, Cook, Total
		const metaGrid = form.createDiv({ cls: "rcp-form-grid" });
		this.servingsInput = this.addField(
			metaGrid,
			t(locale, "fieldServings"),
			"number",
			this.draft.servings !== null ? String(this.draft.servings) : ""
		);
		this.servingsInput.min = "0.5";
		this.servingsInput.step = "0.5";

		this.servingsUnitInput = this.addField(
			metaGrid,
			t(locale, "fieldServingsUnit"),
			"text",
			this.draft.servingsUnit
		);

		this.prepInput = this.addField(
			metaGrid,
			t(locale, "fieldPrepTime"),
			"number",
			""
		);
		this.prepInput.min = "0";

		this.cookInput = this.addField(
			metaGrid,
			t(locale, "fieldCookTime"),
			"number",
			""
		);
		this.cookInput.min = "0";

		this.totalInput = this.addField(
			metaGrid,
			t(locale, "fieldTotalTime"),
			"number",
			""
		);
		this.totalInput.min = "0";

		// Tags
		this.tagsInput = this.addField(
			form,
			t(locale, "fieldTags"),
			"text",
			this.draft.tags.join(", "),
			t(locale, "fieldTagsPlaceholder")
		);

		// Image URL + Preview + Download checkbox
		const imgGroup = form.createDiv({ cls: "rcp-field" });
		imgGroup.createEl("label", {
			cls: "rcp-field-label",
			text: t(locale, "fieldImageUrl"),
		});
		const imgRow = imgGroup.createDiv({ cls: "rcp-img-input-row" });
		this.imageUrlInput = imgRow.createEl("input", {
			type: "url",
			cls: "rcp-input",
			placeholder: "https://...",
		});
		this.imagePreviewEl = imgRow.createEl("img", {
			cls: "rcp-img-preview is-hidden",
			attr: { alt: "Cover preview" },
		});
		this.imageUrlInput.addEventListener("input", () => this.updateImagePreview());

		const dlRow = imgGroup.createEl("label", { cls: "rcp-checkbox-row" });
		this.downloadCheckbox = dlRow.createEl("input", { type: "checkbox" });
		this.downloadCheckbox.checked = this.downloadImageChecked;
		this.downloadCheckbox.addEventListener("change", () => {
			this.downloadImageChecked = this.downloadCheckbox.checked;
		});
		dlRow.createSpan({ text: t(locale, "fieldDownloadImage") });

		// Ingredients textarea
		const ingField = form.createDiv({ cls: "rcp-field" });
		ingField.createEl("label", {
			cls: "rcp-field-label",
			text: t(locale, "fieldIngredients"),
		});
		this.ingredientsArea = ingField.createEl("textarea", {
			cls: "rcp-textarea rcp-textarea-ingredients",
			placeholder: t(locale, "fieldIngredientsPlaceholder"),
		});
		this.ingredientsArea.rows = 7;

		// Instructions textarea
		const instField = form.createDiv({ cls: "rcp-field" });
		instField.createEl("label", {
			cls: "rcp-field-label",
			text: t(locale, "fieldInstructions"),
		});
		this.instructionsArea = instField.createEl("textarea", {
			cls: "rcp-textarea rcp-textarea-instructions",
			placeholder: t(locale, "fieldInstructionsPlaceholder"),
		});
		this.instructionsArea.rows = 7;

		// Footer buttons
		const footer = contentEl.createDiv({ cls: "rcp-modal-footer" });
		const cancelBtn = footer.createEl("button", {
			cls: "rcp-btn",
			text: t(locale, "btnCancel"),
		});
		cancelBtn.addEventListener("click", () => this.close());

		this.saveBtn = footer.createEl("button", {
			cls: "mod-cta rcp-btn",
			text: t(locale, "btnSaveRecipe"),
		});
		this.saveBtn.addEventListener("click", () => {
			void this.handleSave();
		});

		window.setTimeout(() => {
			if (this.mode === "import") {
				this.urlInput?.focus();
			} else {
				this.titleInput?.focus();
			}
		}, 30);
	}

	private addField(
		parent: HTMLElement,
		label: string,
		type: string,
		value: string,
		placeholder?: string
	): HTMLInputElement {
		const wrap = parent.createDiv({ cls: "rcp-field" });
		wrap.createEl("label", { cls: "rcp-field-label", text: label });
		const input = wrap.createEl("input", {
			type,
			cls: "rcp-input",
			placeholder: placeholder ?? "",
		});
		input.value = value;
		return input;
	}

	private showStatus(text: string, isError = false): void {
		this.statusEl.textContent = text;
		this.statusEl.removeClass("is-hidden", "is-error", "is-info");
		this.statusEl.addClass(isError ? "is-error" : "is-info");
	}

	private updateImagePreview(): void {
		const url = this.imageUrlInput.value.trim();
		if (/^https?:\/\/\S+/i.test(url)) {
			this.imagePreviewEl.src = url;
			this.imagePreviewEl.removeClass("is-hidden");
		} else {
			this.imagePreviewEl.removeAttribute("src");
			this.imagePreviewEl.addClass("is-hidden");
		}
	}

	private async handleFetch(): Promise<void> {
		const locale = resolveLocale(this.settings.language);
		const url = this.urlInput.value.trim();
		if (!/^https?:\/\/\S+/i.test(url)) {
			this.showStatus(t(locale, "invalidUrlError"), true);
			return;
		}

		this.fetchBtn.disabled = true;
		this.fetchBtn.textContent = t(locale, "fetchingRecipe");
		this.showStatus(t(locale, "fetchingRecipe"), false);

		try {
			const { draft, quality } = await fetchRecipeFromUrl(url);
			this.draft = draft;
			this.populateFieldsFromDraft();
			this.showStatus(
				t(
					locale,
					quality === "full" ? "fetchSuccessNotice" : "fetchPartialNotice"
				),
				false
			);
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			this.showStatus(t(locale, "fetchErrorPrefix", { error: msg }), true);
		} finally {
			this.fetchBtn.disabled = false;
			this.fetchBtn.textContent = t(locale, "btnFetchRecipe");
		}
	}

	private populateFieldsFromDraft(): void {
		const locale = resolveLocale(this.settings.language);
		this.titleInput.value = this.draft.title || "";
		this.sourceInput.value = this.draft.sourceUrl || "";
		this.servingsInput.value =
			this.draft.servings !== null ? String(this.draft.servings) : "";
		this.servingsUnitInput.value =
			this.draft.servingsUnit || t(locale, "fieldServingsUnitDefault");
		this.prepInput.value =
			this.draft.prepTimeMinutes !== null ? String(this.draft.prepTimeMinutes) : "";
		this.cookInput.value =
			this.draft.cookTimeMinutes !== null ? String(this.draft.cookTimeMinutes) : "";
		this.totalInput.value =
			this.draft.totalTimeMinutes !== null ? String(this.draft.totalTimeMinutes) : "";

		const tags = new Set<string>();
		if (this.settings.recipeTag) tags.add(this.settings.recipeTag);
		for (const tag of this.draft.tags) tags.add(tag);
		this.tagsInput.value = [...tags].join(", ");

		this.imageUrlInput.value = this.draft.imageUrl || "";
		this.updateImagePreview();

		const ingLines: string[] = [];
		let lastGroup: string | undefined;
		for (const item of this.draft.ingredients) {
			if (item.group && item.group !== lastGroup) {
				if (ingLines.length > 0) ingLines.push("");
				ingLines.push(`### ${item.group}`);
				lastGroup = item.group;
			}
			ingLines.push(item.quantity ? `${item.quantity} | ${item.name}` : item.name);
		}
		this.ingredientsArea.value = ingLines.join("\n");
		this.instructionsArea.value = this.draft.instructions || "";
	}

	private parseIngredientsTextarea(raw: string): ImportedIngredientDraft[] {
		const result: ImportedIngredientDraft[] = [];
		let currentGroup: string | undefined;

		for (const rawLine of raw.split(/\r?\n/)) {
			const line = rawLine.trim();
			if (!line) continue;
			const groupMatch = line.match(/^#{2,3}\s+(.+)$/);
			if (groupMatch) {
				currentGroup = groupMatch[1].trim();
				continue;
			}
			const parsed = splitIngredientLine(line);
			if (parsed.name || parsed.quantity) {
				result.push({
					quantity: parsed.quantity,
					name: parsed.name || parsed.quantity,
					group: currentGroup,
				});
			}
		}

		return result;
	}

	private async handleSave(): Promise<void> {
		const locale = resolveLocale(this.settings.language);
		const title = this.titleInput.value.trim();
		if (!title) {
			this.showStatus(t(locale, "titleRequiredError"), true);
			this.titleInput.focus();
			return;
		}

		const parseOptInt = (val: string): number | null => {
			const n = Number.parseFloat(val.replace(",", "."));
			return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
		};
		const parseOptFloat = (val: string): number | null => {
			const n = Number.parseFloat(val.replace(",", "."));
			return Number.isFinite(n) && n > 0 ? n : null;
		};

		const draft: ImportedRecipeDraft = {
			title,
			sourceUrl: this.sourceInput.value.trim(),
			servings: parseOptFloat(this.servingsInput.value),
			servingsUnit:
				this.servingsUnitInput.value.trim() || t(locale, "fieldServingsUnitDefault"),
			prepTimeMinutes: parseOptInt(this.prepInput.value),
			cookTimeMinutes: parseOptInt(this.cookInput.value),
			totalTimeMinutes: parseOptInt(this.totalInput.value),
			tags: this.tagsInput.value
				.split(",")
				.map((s) => s.trim().replace(/^#/, ""))
				.filter((s) => s.length > 0),
			imageUrl: this.imageUrlInput.value.trim() || null,
			ingredients: this.parseIngredientsTextarea(this.ingredientsArea.value),
			instructions: this.instructionsArea.value.trim(),
		};

		this.saveBtn.disabled = true;

		try {
			const folder = normalizePath(this.settings.recipeFolder.trim() || "Recipes");
			await ensureFolderExists(this.app, folder);

			let imageWikiName: string | null = null;
			if (this.downloadImageChecked && draft.imageUrl) {
				try {
					const imgFile = await downloadRecipeImage(
						this.app,
						draft.imageUrl,
						draft.title,
						this.settings
					);
					if (imgFile) {
						imageWikiName = imgFile.name;
					}
				} catch (imgErr) {
					console.warn("Recipio: Image download failed, continuing without image", imgErr);
				}
			}

			const md = generateRecipeMarkdown(draft, {
				format: this.settings.ingredientFormat,
				locale,
				defaultTag: this.settings.recipeTag,
				imageWikiName,
			});

			const safeBase = sanitizeFileName(draft.title) || "New Recipe";
			let filePath = normalizePath(`${folder}/${safeBase}.md`);
			let counter = 2;
			while (this.app.vault.getAbstractFileByPath(filePath)) {
				filePath = normalizePath(`${folder}/${safeBase} (${counter}).md`);
				counter++;
			}

			const created = await this.app.vault.create(filePath, md);
			new Notice(t(locale, "recipeSavedNotice", { title: draft.title }));
			this.close();
			this.onCreated(created);
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			this.showStatus(t(locale, "recipeSaveError", { error: msg }), true);
		} finally {
			this.saveBtn.disabled = false;
		}
	}
}
