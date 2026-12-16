import { App, TFile } from "obsidian";

export async function setRecipeFavorite(
	app: App,
	file: TFile,
	favorite: boolean
): Promise<void> {
	await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
		if (favorite) {
			fm.favorite = true;
		} else {
			delete fm.favorite;
		}
	});
}

export async function setRecipeRating(
	app: App,
	file: TFile,
	rating: number | null
): Promise<void> {
	await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
		if (rating !== null && Number.isFinite(rating) && rating >= 1 && rating <= 5) {
			fm.rating = Math.round(rating);
		} else {
			delete fm.rating;
		}
	});
}
