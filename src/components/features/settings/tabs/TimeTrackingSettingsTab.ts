import { Notice, Setting } from "obsidian";
import type { TaskProgressBarSettingTab } from "@/setting";
import { t } from "@/translations/helper";
import { DEFAULT_TIME_FILE } from "@/time-tracking/model";

export function renderTimeTrackingSettingTab(tab: TaskProgressBarSettingTab, container: HTMLElement): void {
	new Setting(container).setName(t("Time tracking")).setDesc(t("Record periods, types and descriptions without linking them to tasks")).setHeading();
	let path = tab.plugin.settings.timeTracking?.dataFile || DEFAULT_TIME_FILE;
	new Setting(container)
		.setName(t("Time records file"))
		.setDesc(t("Changing this path moves the existing Markdown note and keeps all records"))
		.addText(text => text.setValue(path).setPlaceholder(DEFAULT_TIME_FILE).onChange(value => { path = value; }))
		.addButton(button => button.setButtonText(t("Save")).setCta().onClick(async () => {
			button.setDisabled(true);
			try { await tab.plugin.timeTrackingStore.relocate(path, () => tab.plugin.saveSettings()); new Notice(t("Time records location saved")); }
			catch (error) { new Notice(t(error instanceof Error ? error.message as Parameters<typeof t>[0] : "Time entry was not saved")); }
			finally { button.setDisabled(false); }
		}));
	for (const [id, label] of [["time-categories", "Time categories"], ["time-records", "Batch organize time records"]]) {
		new Setting(container).setName(t(label)).addButton(button => button.setButtonText(t("Open")).onClick(() => tab.switchToTab(id)));
	}
	new Setting(container)
		.setName(t("Open time tracking"))
		.setDesc(t("Start a timer, add a past period or review how your time was spent"))
		.addButton(button => button.setButtonText(t("Open")).onClick(async () => {
			await tab.plugin.openTimeTracking();
			(tab.app as typeof tab.app & { setting?: { close(): void } }).setting?.close();
		}));
}
