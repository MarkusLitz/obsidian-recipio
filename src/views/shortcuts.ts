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
