export type UILanguage = "auto" | "de" | "en";
export type ResolvedLocale = "de" | "en";
export type DiscoveryMode = "folder" | "tag" | "both";
export type ViewLayout = "grid" | "list";
export type SortOption =
	| "title-asc"
	| "title-desc"
	| "time-asc"
	| "rating-desc"
	| "modified-desc";
export type CardClickAction = "detail" | "markdown";
export type OutputIngredientFormat = "table" | "list";

export interface RecipioSettings {
	language: UILanguage;
	discoveryMode: DiscoveryMode;
	recipeFolder: string;
	recipeTag: string;
	defaultLayout: ViewLayout;
	defaultSort: SortOption;
	cardClickAction: CardClickAction;

	// Optional module: Importer & Recipe Creation
	enableImporter: boolean;
	downloadImages: boolean;
	imageFolderTemplate: string;
	ingredientFormat: OutputIngredientFormat;
	defaultServings: number;

	// Optional module: Shopping List
	enableShoppingList: boolean;
	shoppingListPath: string;
	defaultShoppingSection: string;
	pantryStaples: string[];
	deduplicateExistingItems: boolean;
}

export interface SecondaryQuantityParen {
	raw: string;
	prefix: string;
	min: number | null;
	max: number | null;
	unit: string;
	suffix: string;
	perItem: boolean;
}

export interface ParsedQuantity {
	raw: string;
	scalable: boolean;
	prefix: string;
	min: number | null;
	max: number | null;
	unit: string;
	suffix: string;
	paren?: SecondaryQuantityParen;
}

export interface IngredientItem {
	rawQuantity: string;
	parsedQuantity: ParsedQuantity;
	name: string;
	group?: string;
	optional: boolean;
}

export interface RecipeVariant {
	id: string;
	title: string;
	servings: number | null;
	servingsMax: number | null;
	servingsUnit: string;
	servingsLabel: string;
	ingredients: IngredientItem[];
	prepTimeMinutes: number | null;
	cookTimeMinutes: number | null;
	totalTimeMinutes: number | null;
	instructionsMarkdown: string;
}

export interface RecipeRecord {
	filePath: string;
	basename: string;
	title: string;
	ctime: number;
	mtime: number;
	tags: string[];
	source: string | null;
	imageLink: string | null;
	rating: number | null;
	favorite: boolean;
	category: string | null;
	cuisine: string | null;
	prepTimeMinutes: number | null;
	cookTimeMinutes: number | null;
	totalTimeMinutes: number | null;
	servings: number | null;
	servingsUnit: string;
	variants: RecipeVariant[];
	rawBodyWithoutFrontmatter: string;
	isStructured: boolean;
	searchableText: string;
}

export interface RecipeFilterState {
	query: string;
	favoritesOnly: boolean;
	maxTimeMinutes: number | null;
	minRating: number | null;
	selectedTag: string | null;
	sort: SortOption;
}

export interface ImportedIngredientDraft {
	quantity: string;
	name: string;
	group?: string;
}

export interface ImportedRecipeDraft {
	title: string;
	sourceUrl: string;
	servings: number | null;
	servingsUnit: string;
	prepTimeMinutes: number | null;
	cookTimeMinutes: number | null;
	totalTimeMinutes: number | null;
	tags: string[];
	imageUrl: string | null;
	ingredients: ImportedIngredientDraft[];
	instructions: string;
}

export interface ShoppingListSection {
	heading: string;
	label: string;
	startLine: number;
	endLine: number;
}

export interface AggregatedShoppingItem {
	key: string;
	name: string;
	quantityDisplay: string;
	fullLine: string;
	isPantryStaple: boolean;
	alreadyOnList: boolean;
	selected: boolean;
}
