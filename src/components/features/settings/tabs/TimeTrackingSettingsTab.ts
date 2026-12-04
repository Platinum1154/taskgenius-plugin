import { Notice, Setting } from "obsidian";
import type { TaskProgressBarSettingTab } from "@/setting";
import { t } from "@/translations/helper";
import { TimeCategoryManager } from "@/time-tracking/TimeCategoryManager";
import { DEFAULT_TIME_FILE } from "@/time-tracking/model";

export function renderTimeTrackingSettingTab(tab: TaskProgressBarSettingTab, container: HTMLElement): TimeCategoryManager[] {
	const nav = container.createDiv({ cls: "tg-time-settings-tabs", attr: { role: "tablist", "aria-label": t("Time tracking") } });
	const general = container.createDiv(), catalog = container.createDiv(), records = container.createDiv();
	for (const [panel, label] of [[general, "General"], [catalog, "Time categories"], [records, "Batch organize time records"]] as const) {
		panel.setAttribute("role", "tabpanel");
		const button = nav.createEl("button", { text: t(label), attr: { type: "button", role: "tab", "aria-selected": String(panel === general) } });
		button.addEventListener("click", () => { for (const child of [general, catalog, records]) child.toggle(child === panel); for (const tabButton of Array.from(nav.children)) tabButton.setAttribute("aria-selected", String(tabButton === button)); });
	}
	catalog.toggle(false); records.toggle(false);
	const panels = [new TimeCategoryManager(tab.app, tab.plugin.timeTrackingStore, catalog, "catalog"), new TimeCategoryManager(tab.app, tab.plugin.timeTrackingStore, records, "records")];
	for (const panel of panels) panel.load();
	new Setting(general).setName(t("Time tracking")).setDesc(t("Record periods, types and descriptions without linking them to tasks")).setHeading();
	let path = tab.plugin.settings.timeTracking?.dataFile || DEFAULT_TIME_FILE;
	new Setting(general)
		.setName(t("Time records file"))
		.setDesc(t("Changing this path moves the existing Markdown note and keeps all records"))
		.addText(text => text.setValue(path).setPlaceholder(DEFAULT_TIME_FILE).onChange(value => { path = value; }))
		.addButton(button => button.setButtonText(t("Save")).setCta().onClick(async () => {
			button.setDisabled(true);
			try { await tab.plugin.timeTrackingStore.relocate(path, () => tab.plugin.saveSettings()); new Notice(t("Time records location saved")); }
			catch (error) { new Notice(t(error instanceof Error ? error.message as Parameters<typeof t>[0] : "Time entry was not saved")); }
			finally { button.setDisabled(false); }
		}));
	new Setting(general)
		.setName(t("Open time tracking"))
		.setDesc(t("Start a timer, add a past period or review how your time was spent"))
		.addButton(button => button.setButtonText(t("Open")).onClick(async () => {
			await tab.plugin.openTimeTracking();
			(tab.app as typeof tab.app & { setting?: { close(): void } }).setting?.close();
		}));
	return panels;
}
