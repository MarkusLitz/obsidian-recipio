import { App, TFile, getAllTags, normalizePath } from "obsidian";
import { parseRecipeMarkdown } from "../parser/recipeParser";
import { RecipioSettings, RecipeRecord } from "../types";

export { collectFilterTags, queryRecipes } from "./query";

export type IndexChangeListener = () => void;

function recipeFingerprint(r: RecipeRecord): string {
	return [
		r.filePath,
		r.title,
		r.mtime,
		r.favorite ? "1" : "0",
		r.rating ?? "",
		r.imageLink ?? "",
		r.tags.join(","),
		r.servings ?? "",
		r.totalTimeMinutes ?? "",
		r.variants.length,
		r.isStructured ? "1" : "0",
		r.rawBodyWithoutFrontmatter.length,
	].join("|");
}

function mapsEqual(
	a: Map<string, RecipeRecord>,
	b: Map<string, RecipeRecord>
): boolean {
	if (a.size !== b.size) return false;
	for (const [k, recA] of a.entries()) {
		const recB = b.get(k);
		if (!recB || recipeFingerprint(recA) !== recipeFingerprint(recB)) {
			return false;
		}
	}
	return true;
}

export class RecipeIndex {
	private app: App;
	private settings: RecipioSettings;
	private records = new Map<string, RecipeRecord>();
	private listeners = new Set<IndexChangeListener>();
	private notifyTimer: number | null = null;

	constructor(app: App, settings: RecipioSettings) {
		this.app = app;
		this.settings = settings;
	}

	updateSettings(settings: RecipioSettings): void {
		this.settings = settings;
	}

	subscribe(listener: IndexChangeListener): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	private scheduleNotify(): void {
		if (this.notifyTimer !== null) {
			window.clearTimeout(this.notifyTimer);
		}
		this.notifyTimer = window.setTimeout(() => {
			this.notifyTimer = null;
			for (const listener of this.listeners) {
				listener();
			}
		}, 200);
	}

	dispose(): void {
		if (this.notifyTimer !== null) {
			window.clearTimeout(this.notifyTimer);
			this.notifyTimer = null;
		}
		this.listeners.clear();
	}

	getAll(): RecipeRecord[] {
		return [...this.records.values()];
	}

	getByPath(filePath: string): RecipeRecord | undefined {
		return this.records.get(filePath);
	}

	isCandidateFile(file: TFile): boolean {
		if (file.extension.toLowerCase() !== "md") return false;
		const lowerPath = file.path.toLowerCase();
		if (lowerPath.includes("/attachments/") || lowerPath.startsWith("attachments/")) {
			return false;
		}

		const mode = this.settings.discoveryMode;
		const folderNorm = normalizePath(this.settings.recipeFolder.trim());
		const inFolder =
			folderNorm.length === 0 ||
			folderNorm === "/" ||
			file.path === `${folderNorm}/${file.name}` ||
			file.path.startsWith(`${folderNorm}/`);

		if (mode === "folder") return inFolder;

		const targetTag = this.settings.recipeTag.trim().replace(/^#/, "").toLowerCase();
		const cache = this.app.metadataCache.getFileCache(file);
		const fileTags = cache ? getAllTags(cache) ?? [] : [];
		const hasTag =
			targetTag.length > 0 &&
			fileTags.some((tag) => tag.replace(/^#/, "").toLowerCase() === targetTag);

		if (mode === "tag") return hasTag;
		return inFolder || hasTag;
	}

	async rebuildAll(): Promise<void> {
		const next = new Map<string, RecipeRecord>();
		const files = this.app.vault.getMarkdownFiles();

		for (const file of files) {
			if (!this.isCandidateFile(file)) continue;
			const record = await this.parseFile(file);
			if (record) {
				next.set(file.path, record);
			}
		}

		const hadRecords = this.records.size > 0;
		const changed = !hadRecords || !mapsEqual(this.records, next);
		this.records = next;
		if (changed) {
			this.scheduleNotify();
		}
	}

	async refreshFile(file: TFile): Promise<void> {
		if (!this.isCandidateFile(file)) {
			if (this.records.delete(file.path)) {
				this.scheduleNotify();
			}
			return;
		}

		const prev = this.records.get(file.path);
		const record = await this.parseFile(file);
		if (record) {
			if (prev && recipeFingerprint(prev) === recipeFingerprint(record)) {
				this.records.set(file.path, record);
				return;
			}
			this.records.set(file.path, record);
		} else {
			if (!prev) return;
			this.records.delete(file.path);
		}
		this.scheduleNotify();
	}

	removePath(filePath: string): void {
		if (this.records.delete(filePath)) {
			this.scheduleNotify();
		}
	}

	private async parseFile(file: TFile): Promise<RecipeRecord | null> {
		try {
			const content = await this.app.vault.cachedRead(file);
			const cache = this.app.metadataCache.getFileCache(file);
			const fm = cache?.frontmatter as Record<string, unknown> | undefined;
			return parseRecipeMarkdown(file.path, file.basename, content, fm, {
				ctime: file.stat.ctime,
				mtime: file.stat.mtime,
			});
		} catch (err) {
			console.error(`Recipio: Failed to parse recipe ${file.path}`, err);
			return null;
		}
	}
}
