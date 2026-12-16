import { App, PluginSettingTab, Setting } from "obsidian";
import { resolveLocale, t } from "./i18n";
import type RecipioPlugin from "./main";
import {
	CardClickAction,
	DiscoveryMode,
	OutputIngredientFormat,
	RecipioSettings,
	SortOption,
	UILanguage,
	ViewLayout,
} from "./types";

export const DEFAULT_SETTINGS: RecipioSettings = {
	language: "auto",
	discoveryMode: "folder",
	recipeFolder: "Recipes",
	recipeTag: "Recipes",
	defaultLayout: "grid",
	defaultSort: "title-asc",
	cardClickAction: "detail",

	enableImporter: true,
	downloadImages: true,
	imageFolderTemplate: "{recipeFolder}/Attachments/{title}",
	ingredientFormat: "table",
	defaultServings: 4,

	enableShoppingList: true,
	shoppingListPath: "Shopping.md",
	defaultShoppingSection: "",
	pantryStaples: [
		"Salz",
		"Pfeffer",
		"Schwarzer Pfeffer",
		"Wasser",
		"Salt",
		"Pepper",
		"Water",
	],
	deduplicateExistingItems: true,
};

export class RecipioSettingTab extends PluginSettingTab {
	private plugin: RecipioPlugin;

	constructor(app: App, plugin: RecipioPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		const locale = resolveLocale(this.plugin.settings.language);
		const s = this.plugin.settings;

		new Setting(containerEl)
			.setName(t(locale, "settingsGeneralHeading"))
			.setHeading();

		new Setting(containerEl)
			.setName(t(locale, "settingLanguageName"))
			.setDesc(t(locale, "settingLanguageDesc"))
			.addDropdown((dd) =>
				dd
					.addOption("auto", t(locale, "languageAuto"))
					.addOption("de", t(locale, "languageDe"))
					.addOption("en", t(locale, "languageEn"))
					.setValue(s.language)
					.onChange(async (val) => {
						s.language = val as UILanguage;
						await this.plugin.onSettingsChanged(false);
						this.display();
					})
			);

		new Setting(containerEl)
			.setName(t(locale, "settingDiscoveryName"))
			.setDesc(t(locale, "settingDiscoveryDesc"))
			.addDropdown((dd) =>
				dd
					.addOption("folder", t(locale, "discoveryFolder"))
					.addOption("tag", t(locale, "discoveryTag"))
					.addOption("both", t(locale, "discoveryBoth"))
					.setValue(s.discoveryMode)
					.onChange(async (val) => {
						s.discoveryMode = val as DiscoveryMode;
						await this.plugin.onSettingsChanged(true);
					})
			);

		new Setting(containerEl)
			.setName(t(locale, "settingFolderName"))
			.setDesc(t(locale, "settingFolderDesc"))
			.addText((text) =>
				text
					.setPlaceholder("Recipes")
					.setValue(s.recipeFolder)
					.onChange(async (val) => {
						s.recipeFolder = val.trim();
						await this.plugin.onSettingsChanged(true);
					})
			);

		new Setting(containerEl)
			.setName(t(locale, "settingTagName"))
			.setDesc(t(locale, "settingTagDesc"))
			.addText((text) =>
				text
					.setPlaceholder("Recipes")
					.setValue(s.recipeTag)
					.onChange(async (val) => {
						s.recipeTag = val.trim().replace(/^#/, "");
						await this.plugin.onSettingsChanged(true);
					})
			);

		new Setting(containerEl)
			.setName(t(locale, "settingLayoutName"))
			.setDesc(t(locale, "settingLayoutDesc"))
			.addDropdown((dd) =>
				dd
					.addOption("grid", t(locale, "layoutGrid"))
					.addOption("list", t(locale, "layoutList"))
					.setValue(s.defaultLayout)
					.onChange(async (val) => {
						s.defaultLayout = val as ViewLayout;
						await this.plugin.onSettingsChanged(false);
					})
			);

		new Setting(containerEl)
			.setName(t(locale, "settingSortName"))
			.setDesc(t(locale, "settingSortDesc"))
			.addDropdown((dd) =>
				dd
					.addOption("title-asc", t(locale, "sortTitleAsc"))
					.addOption("title-desc", t(locale, "sortTitleDesc"))
					.addOption("time-asc", t(locale, "sortTimeAsc"))
					.addOption("rating-desc", t(locale, "sortRatingDesc"))
					.addOption("modified-desc", t(locale, "sortModifiedDesc"))
					.setValue(s.defaultSort)
					.onChange(async (val) => {
						s.defaultSort = val as SortOption;
						await this.plugin.onSettingsChanged(false);
					})
			);

		new Setting(containerEl)
			.setName(t(locale, "settingCardClickName"))
			.setDesc(t(locale, "settingCardClickDesc"))
			.addDropdown((dd) =>
				dd
					.addOption("detail", t(locale, "cardClickDetail"))
					.addOption("markdown", t(locale, "cardClickMarkdown"))
					.setValue(s.cardClickAction)
					.onChange(async (val) => {
						s.cardClickAction = val as CardClickAction;
						await this.plugin.onSettingsChanged(false);
					})
			);

		// Optional Module: Importer & Creator
		new Setting(containerEl)
			.setName(t(locale, "settingsImporterHeading"))
			.setHeading();

		new Setting(containerEl)
			.setName(t(locale, "settingEnableImporterName"))
			.setDesc(t(locale, "settingEnableImporterDesc"))
			.addToggle((toggle) =>
				toggle.setValue(s.enableImporter).onChange(async (val) => {
					s.enableImporter = val;
					await this.plugin.onSettingsChanged(false);
					this.display();
				})
			);

		if (s.enableImporter) {
			new Setting(containerEl)
				.setName(t(locale, "settingDownloadImagesName"))
				.setDesc(t(locale, "settingDownloadImagesDesc"))
				.addToggle((toggle) =>
					toggle.setValue(s.downloadImages).onChange(async (val) => {
						s.downloadImages = val;
						await this.plugin.onSettingsChanged(false);
					})
				);

			new Setting(containerEl)
				.setName(t(locale, "settingImageTemplateName"))
				.setDesc(t(locale, "settingImageTemplateDesc"))
				.addText((text) =>
					text
						.setPlaceholder("{recipeFolder}/Attachments/{title}")
						.setValue(s.imageFolderTemplate)
						.onChange(async (val) => {
							s.imageFolderTemplate =
								val.trim() || "{recipeFolder}/Attachments/{title}";
							await this.plugin.onSettingsChanged(false);
						})
				);

			new Setting(containerEl)
				.setName(t(locale, "settingIngredientFormatName"))
				.setDesc(t(locale, "settingIngredientFormatDesc"))
				.addDropdown((dd) =>
					dd
						.addOption("table", t(locale, "formatTable"))
						.addOption("list", t(locale, "formatList"))
						.setValue(s.ingredientFormat)
						.onChange(async (val) => {
							s.ingredientFormat = val as OutputIngredientFormat;
							await this.plugin.onSettingsChanged(false);
						})
				);

			new Setting(containerEl)
				.setName(t(locale, "settingDefaultServingsName"))
				.setDesc(t(locale, "settingDefaultServingsDesc"))
				.addText((text) =>
					text
						.setPlaceholder("4")
						.setValue(String(s.defaultServings))
						.onChange(async (val) => {
							const num = Number.parseInt(val, 10);
							if (Number.isFinite(num) && num > 0) {
								s.defaultServings = num;
								await this.plugin.onSettingsChanged(false);
							}
						})
				);
		}

		// Optional Module: Shopping List
		new Setting(containerEl)
			.setName(t(locale, "settingsShoppingHeading"))
			.setHeading();

		new Setting(containerEl)
			.setName(t(locale, "settingEnableShoppingName"))
			.setDesc(t(locale, "settingEnableShoppingDesc"))
			.addToggle((toggle) =>
				toggle.setValue(s.enableShoppingList).onChange(async (val) => {
					s.enableShoppingList = val;
					await this.plugin.onSettingsChanged(false);
					this.display();
				})
			);

		if (s.enableShoppingList) {
			new Setting(containerEl)
				.setName(t(locale, "settingShoppingPathName"))
				.setDesc(t(locale, "settingShoppingPathDesc"))
				.addText((text) =>
					text
						.setPlaceholder("Shopping.md")
						.setValue(s.shoppingListPath)
						.onChange(async (val) => {
							s.shoppingListPath = val.trim() || "Shopping.md";
							await this.plugin.onSettingsChanged(false);
						})
				);

			new Setting(containerEl)
				.setName(t(locale, "settingShoppingSectionName"))
				.setDesc(t(locale, "settingShoppingSectionDesc"))
				.addText((text) =>
					text
						.setPlaceholder(t(locale, "shoppingSectionDefault"))
						.setValue(s.defaultShoppingSection)
						.onChange(async (val) => {
							s.defaultShoppingSection = val.trim().replace(/^#+\s*/, "");
							await this.plugin.onSettingsChanged(false);
						})
				);

			new Setting(containerEl)
				.setName(t(locale, "settingPantryName"))
				.setDesc(t(locale, "settingPantryDesc"))
				.addTextArea((area) => {
					area.setValue(s.pantryStaples.join(", ")).onChange(async (val) => {
						s.pantryStaples = val
							.split(",")
							.map((entry) => entry.trim())
							.filter((entry) => entry.length > 0);
						await this.plugin.onSettingsChanged(false);
					});
					area.inputEl.rows = 3;
					area.inputEl.cols = 32;
				});

			new Setting(containerEl)
				.setName(t(locale, "settingDeduplicateName"))
				.setDesc(t(locale, "settingDeduplicateDesc"))
				.addToggle((toggle) =>
					toggle.setValue(s.deduplicateExistingItems).onChange(async (val) => {
						s.deduplicateExistingItems = val;
						await this.plugin.onSettingsChanged(false);
					})
				);
		}
	}
}
