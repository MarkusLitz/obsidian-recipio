import { Plugin, TFile, WorkspaceLeaf } from "obsidian";
import { resolveLocale, t } from "./i18n";
import { DEFAULT_SETTINGS, RecipioSettingTab } from "./settings";
import { RecipioSettings } from "./types";
import { RecipeEditorModal } from "./ui/RecipeEditorModal";
import { ShoppingListModal } from "./ui/ShoppingListModal";
import { RecipeIndex } from "./vault/recipeIndex";
import { CookbookView, VIEW_TYPE_RECIPIO } from "./views/CookbookView";

export default class RecipioPlugin extends Plugin {
	settings: RecipioSettings = { ...DEFAULT_SETTINGS };
	index!: RecipeIndex;

	async onload(): Promise<void> {
		await this.loadSettings();
		this.index = new RecipeIndex(this.app, this.settings);

		this.registerView(
			VIEW_TYPE_RECIPIO,
			(leaf: WorkspaceLeaf) => new CookbookView(leaf, this)
		);

		const locale = resolveLocale(this.settings.language);
		this.addRibbonIcon("utensils", t(locale, "ribbonTooltip"), () => {
			void this.activateCookbookView();
		});

		this.addSettingTab(new RecipioSettingTab(this.app, this));
		this.registerCommands();
		this.registerVaultListeners();

		this.app.workspace.onLayoutReady(() => {
			void this.index.rebuildAll();
		});
	}

	onunload(): void {
		this.index?.dispose();
	}

	async loadSettings(): Promise<void> {
		const loaded = (await this.loadData()) as Partial<RecipioSettings> | null;
		this.settings = {
			...DEFAULT_SETTINGS,
			...(loaded ?? {}),
			pantryStaples: Array.isArray(loaded?.pantryStaples)
				? loaded.pantryStaples
				: [...DEFAULT_SETTINGS.pantryStaples],
		};
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	async onSettingsChanged(rebuildIndex: boolean): Promise<void> {
		await this.saveSettings();
		this.index.updateSettings(this.settings);
		if (rebuildIndex) {
			await this.index.rebuildAll();
		}
		this.refreshOpenCookbookViews();
	}

	refreshOpenCookbookViews(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_RECIPIO)) {
			if (leaf.view instanceof CookbookView) {
				leaf.view.refresh();
			}
		}
	}

	async activateCookbookView(): Promise<CookbookView> {
		const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_RECIPIO);
		let leaf: WorkspaceLeaf;
		if (existing.length > 0) {
			leaf = existing[0];
		} else {
			leaf = this.app.workspace.getLeaf(true);
			await leaf.setViewState({
				type: VIEW_TYPE_RECIPIO,
				active: true,
			});
		}
		this.app.workspace.setActiveLeaf(leaf, { focus: true });
		await this.app.workspace.revealLeaf(leaf);
		const view = leaf.view as CookbookView;
		view.scheduleFocusSearch();
		return view;
	}

	async openFileInCookbook(file: TFile): Promise<void> {
		await this.index.refreshFile(file);
		const view = await this.activateCookbookView();
		view.openRecipeDetail(file.path);
	}

	private registerCommands(): void {
		const locale = resolveLocale(this.settings.language);

		this.addCommand({
			id: "open-cookbook",
			name: t(locale, "cmdOpenCookbook"),
			callback: () => {
				void this.activateCookbookView();
			},
		});

		this.addCommand({
			id: "open-active-recipe",
			name: t(locale, "cmdOpenActiveRecipe"),
			checkCallback: (checking) => {
				const active = this.app.workspace.getActiveFile();
				if (!active) return false;
				const rec = this.index.getByPath(active.path);
				if (!rec) return false;
				if (!checking) {
					void this.openFileInCookbook(active);
				}
				return true;
			},
		});

		this.addCommand({
			id: "import-recipe-url",
			name: t(locale, "cmdImportUrl"),
			checkCallback: (checking) => {
				if (!this.settings.enableImporter) return false;
				if (!checking) {
					new RecipeEditorModal(this.app, "import", this.settings, (file) => {
						void this.openFileInCookbook(file);
					}).open();
				}
				return true;
			},
		});

		this.addCommand({
			id: "create-recipe",
			name: t(locale, "cmdCreateRecipe"),
			checkCallback: (checking) => {
				if (!this.settings.enableImporter) return false;
				if (!checking) {
					new RecipeEditorModal(this.app, "create", this.settings, (file) => {
						void this.openFileInCookbook(file);
					}).open();
				}
				return true;
			},
		});

		this.addCommand({
			id: "add-active-to-shopping-list",
			name: t(locale, "cmdAddToShoppingList"),
			checkCallback: (checking) => {
				if (!this.settings.enableShoppingList) return false;
				const active = this.app.workspace.getActiveFile();
				if (!active) return false;
				const rec = this.index.getByPath(active.path);
				const primary = rec?.variants[0];
				if (!rec || !primary || primary.ingredients.length === 0) return false;
				if (!checking) {
					const activeLocale = resolveLocale(this.settings.language);
					new ShoppingListModal(
						this.app,
						rec,
						primary,
						primary.servings,
						this.settings,
						activeLocale
					).open();
				}
				return true;
			},
		});
	}

	private registerVaultListeners(): void {
		this.registerEvent(
			this.app.vault.on("create", (file) => {
				if (file instanceof TFile) {
					void this.index.refreshFile(file);
				}
			})
		);

		this.registerEvent(
			this.app.vault.on("modify", (file) => {
				if (file instanceof TFile) {
					void this.index.refreshFile(file);
				}
			})
		);

		this.registerEvent(
			this.app.vault.on("delete", (file) => {
				if (file instanceof TFile) {
					this.index.removePath(file.path);
				}
			})
		);

		this.registerEvent(
			this.app.vault.on("rename", (file, oldPath) => {
				this.index.removePath(oldPath);
				if (file instanceof TFile) {
					void this.index.refreshFile(file);
				}
			})
		);

		this.registerEvent(
			this.app.metadataCache.on("changed", (file) => {
				if (file instanceof TFile) {
					void this.index.refreshFile(file);
				}
			})
		);

		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file) => {
				if (!(file instanceof TFile)) return;
				if (!this.index.isCandidateFile(file)) return;
				const activeLocale = resolveLocale(this.settings.language);
				menu.addItem((item) => {
					item
						.setTitle(t(activeLocale, "fileMenuOpenInRecipio"))
						.setIcon("utensils")
						.onClick(() => {
							void this.openFileInCookbook(file);
						});
				});
			})
		);
	}
}
