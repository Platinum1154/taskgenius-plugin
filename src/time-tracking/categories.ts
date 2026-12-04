import { t } from "@/translations/helper";
import { categoryPath, TimeTrackingState, UNCATEGORIZED_TIME, UNRECORDED_TIME } from "./model";

export function timeTypeLabel(type: string): string { return type === UNRECORDED_TIME ? t("Unrecorded time") : type || t("Uncategorized time"); }

/** The catalog is managed independently; recording never invents a category. */
export function fillCategorySelect(select: HTMLSelectElement, state: TimeTrackingState, value: string, all = false): void {
	select.empty();
	if (all) select.createEl("option", { attr: { value: "" }, text: t("All types") });
	select.createEl("option", { attr: { value: all ? UNCATEGORIZED_TIME : "" }, text: t("Uncategorized time") });
	const categories = state.categories || [];
	for (const root of categories.filter(item => item.parentId === null)) {
		select.createEl("option", { attr: { value: root.name }, text: root.name });
		for (const child of categories.filter(item => item.parentId === root.id)) {
			const path = categoryPath(child, categories);
			select.createEl("option", { attr: { value: path }, text: `↳ ${path}` });
		}
	}
	select.value = value;
	if (select.selectedIndex < 0) select.value = "";
}

export function createCategorySelect(parent: HTMLElement, state: TimeTrackingState, value = ""): HTMLSelectElement {
	const select = parent.createEl("select", { cls: "tg-time-type-input", attr: { "aria-label": t("Time category") } });
	fillCategorySelect(select, state, value); return select;
}
