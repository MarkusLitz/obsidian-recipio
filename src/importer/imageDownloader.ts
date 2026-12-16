import { App, TFile, normalizePath, requestUrl } from "obsidian";
import { RecipioSettings } from "../types";
import { isValidImageResponse } from "./imageValidation";

export function sanitizeFileName(name: string): string {
	return name
		.replace(/[\\/:*?"<>|]/g, " ")
		.replace(/\s+/g, " ")
		.replace(/^\.+|\.+$/g, "")
		.trim();
}

export async function ensureFolderExists(app: App, folderPath: string): Promise<void> {
	const norm = normalizePath(folderPath.trim());
	if (!norm || norm === "/" || norm === ".") return;

	const parts = norm.split("/").filter((p) => p.length > 0);
	let current = "";
	for (const part of parts) {
		current = current ? `${current}/${part}` : part;
		const existing = app.vault.getAbstractFileByPath(current);
		if (!existing) {
			await app.vault.createFolder(current);
		}
	}
}

export async function downloadRecipeImage(
	app: App,
	imageUrl: string,
	recipeTitle: string,
	settings: RecipioSettings
): Promise<TFile | null> {
	const trimmedUrl = imageUrl.trim();
	if (!/^https?:\/\/\S+/i.test(trimmedUrl)) return null;

	const safeTitle = sanitizeFileName(recipeTitle) || "Recipe";
	const recipeFolderNorm = normalizePath(settings.recipeFolder.trim() || "Recipes");
	const template = settings.imageFolderTemplate.trim() || "{recipeFolder}/Attachments/{title}";
	const targetFolder = normalizePath(
		template
			.replace(/\{recipeFolder\}/g, recipeFolderNorm)
			.replace(/\{title\}/g, safeTitle)
	);

	const res = await requestUrl({
		url: trimmedUrl,
		method: "GET",
		headers: {
			Accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8",
		},
	});
	if (res.status >= 400 || !res.arrayBuffer || res.arrayBuffer.byteLength === 0) {
		return null;
	}

	const contentType = res.headers["content-type"] ?? res.headers["Content-Type"];
	const validation = isValidImageResponse(res.arrayBuffer, contentType);
	if (!validation.valid || !validation.extension) {
		console.warn(
			`Recipio: URL did not return a valid image (${trimmedUrl}, content-type=${contentType ?? "unknown"})`
		);
		return null;
	}

	await ensureFolderExists(app, targetFolder);

	const ext = validation.extension;
	let fileName = `${safeTitle}-cover.${ext}`;
	let fullPath = normalizePath(`${targetFolder}/${fileName}`);
	let counter = 2;

	while (app.vault.getAbstractFileByPath(fullPath)) {
		fileName = `${safeTitle}-cover-${counter}.${ext}`;
		fullPath = normalizePath(`${targetFolder}/${fileName}`);
		counter++;
	}

	return await app.vault.createBinary(fullPath, res.arrayBuffer);
}
