export interface SlashShortcutContext {
	key: string;
	ctrlKey: boolean;
	metaKey: boolean;
	altKey: boolean;
	mode: "overview" | "detail";
	isActiveView: boolean;
	hasOpenModal: boolean;
	isEditableTarget: boolean;
	isTargetInsideViewOrBody: boolean;
}

export interface AutoFocusContext {
	mode: "overview" | "detail";
	isMobile: boolean;
	isActiveView: boolean;
	hasOpenModal: boolean;
}

/**
 * Returns true when pressing "/" should intercept the event and focus the overview search input.
 * Allows Shift (needed on layouts like German QWERTZ where "/" is Shift+7).
 */
export function shouldFocusSearchOnKeydown(ctx: SlashShortcutContext): boolean {
	if (ctx.key !== "/") return false;
	if (ctx.ctrlKey || ctx.metaKey || ctx.altKey) return false;
	if (ctx.mode !== "overview") return false;
	if (!ctx.isActiveView) return false;
	if (ctx.hasOpenModal) return false;
	if (ctx.isEditableTarget) return false;
	return ctx.isTargetInsideViewOrBody;
}

/**
 * Returns true when the overview search input should receive focus automatically.
 * Skips mobile devices to avoid popping up the soft keyboard unexpectedly.
 */
export function shouldAutoFocusSearch(ctx: AutoFocusContext): boolean {
	if (ctx.mode !== "overview") return false;
	if (ctx.isMobile) return false;
	if (!ctx.isActiveView) return false;
	if (ctx.hasOpenModal) return false;
	return true;
}
