import { App, Notice, setIcon } from "obsidian";
import { t } from "@/translations/helper";
import { formatDuration, localDay, TimeEntry } from "./model";
import { timeTypeLabel } from "./categories";

export type RecordSort = "newest" | "oldest" | "longest" | "shortest" | "category";
export type RecordGrouping = "none" | "date" | "category";
export type DisplayRow = { entry: TimeEntry; duration: number };
export interface TimeDisplayPreferences {
	sort: RecordSort;
	groupBy: RecordGrouping;
	collapsed: string[];
	catalogSort: "manual" | "name" | "count";
	catalogClosed: boolean;
}

export class TimeRecordDisplay {
	readonly preferences: TimeDisplayPreferences;
	private key: string;
	constructor(private app: App, scope: "analysis" | "batch" | "details") {
		this.key = `task-genius-time-display:${scope}`;
		let saved: Partial<TimeDisplayPreferences> = {};
		try { const value = app.loadLocalStorage?.(this.key); if (value && typeof value === "object") saved = value; } catch { /* Default display remains usable. */ }
		this.preferences = {
			sort: ["newest", "oldest", "longest", "shortest", "category"].includes(saved.sort || "") ? saved.sort! : "newest",
			groupBy: ["none", "date", "category"].includes(saved.groupBy || "") ? saved.groupBy! : scope !== "batch" ? "date" : "none",
			collapsed: Array.isArray(saved.collapsed) ? saved.collapsed.filter((key): key is string => typeof key === "string") : [],
			catalogSort: ["manual", "name", "count"].includes(saved.catalogSort || "") ? saved.catalogSort! : "manual",
			catalogClosed: saved.catalogClosed === true,
		};
	}
	save(): void {
		try { this.app.saveLocalStorage?.(this.key, { ...this.preferences, collapsed: [...this.preferences.collapsed] }); }
		catch { new Notice(t("Time display preferences could not be saved")); }
	}
	isCollapsed(key: string): boolean { return this.preferences.collapsed.includes(key); }
	toggle(key: string): void {
		this.preferences.collapsed = this.isCollapsed(key) ? this.preferences.collapsed.filter(value => value !== key) : [...this.preferences.collapsed, key]; this.save();
	}
}

export function sortTimeRecords(rows: DisplayRow[], sort: RecordSort): DisplayRow[] {
	return [...rows].sort((a, b) => {
		const newest = Date.parse(b.entry.start) - Date.parse(a.entry.start);
		const primary = sort === "oldest" ? -newest : sort === "longest" ? b.duration - a.duration : sort === "shortest" ? a.duration - b.duration
			: sort === "category" ? timeTypeLabel(a.entry.type).localeCompare(timeTypeLabel(b.entry.type), undefined, { numeric: true }) : newest;
		return primary || newest || a.entry.id.localeCompare(b.entry.id);
	});
}

export function timeRecordGroups(rows: DisplayRow[], grouping: RecordGrouping): Array<{ key: string; title: string; rows: DisplayRow[] }> {
	const groups = new Map<string, { key: string; title: string; rows: DisplayRow[] }>();
	for (const row of rows) {
		const value = grouping === "category" ? row.entry.type : grouping === "date" ? localDay(Date.parse(row.entry.start)) : "";
		const key = `${grouping}:${value}`;
		if (!groups.has(key)) groups.set(key, { key, title: grouping === "category" ? timeTypeLabel(value) : value, rows: [] });
		groups.get(key)!.rows.push(row);
	}
	return [...groups.values()];
}

export function timeRecordControls(parent: HTMLElement, display: TimeRecordDisplay, change: () => void): void {
	const controls = parent.createDiv({ cls: "tg-time-record-controls" });
	for (const [key, label, options] of [
		["sort", "Sort time records", [["newest", "Newest first"], ["oldest", "Oldest first"], ["longest", "Longest first"], ["shortest", "Shortest first"], ["category", "Category name"]]],
		["groupBy", "Group time records", [["none", "No grouping"], ["date", "Group by date"], ["category", "Group by category"]]],
	] as const) {
		const select = controls.createEl("label", { text: t(label) }).createEl("select", { attr: { "aria-label": t(label) } });
		for (const [value, title] of options) select.createEl("option", { attr: { value }, text: t(title) });
		select.value = display.preferences[key];
		select.addEventListener("change", () => { (display.preferences[key] as string) = select.value; display.save(); change(); });
	}
	const fold = controls.createEl("button", { text: t("Collapse category groups"), attr: { type: "button" } });
	const expand = controls.createEl("button", { text: t("Expand category groups"), attr: { type: "button" } });
	fold.disabled = expand.disabled = display.preferences.groupBy === "none";
	fold.addEventListener("click", () => {
		const keys = Array.from(parent.querySelectorAll<HTMLElement>("[data-time-record-group]")).map(el => el.dataset.timeRecordGroup!);
		display.preferences.collapsed = [...new Set([...display.preferences.collapsed, ...keys])]; display.save(); change();
	});
	expand.addEventListener("click", () => {
		const prefix = display.preferences.groupBy + ":"; display.preferences.collapsed = display.preferences.collapsed.filter(key => !key.startsWith(prefix)); display.save(); change();
	});
}

/** Group totals cover every matching record, including collapsed/paginated
 * rows. Folding changes presentation only, never selection or stored data. */
export function renderTimeRecordGroups(parent: HTMLElement, rows: DisplayRow[], display: TimeRecordDisplay, limit: number, change: () => void, renderRow: (parent: HTMLElement, row: DisplayRow) => void): boolean {
	let rendered = 0, more = false;
	for (const group of timeRecordGroups(sortTimeRecords(rows, display.preferences.sort), display.preferences.groupBy)) {
		const section = parent.createDiv({ cls: "tg-time-record-group" }); section.dataset.timeRecordGroup = group.key;
		const collapsed = display.preferences.groupBy !== "none" && display.isCollapsed(group.key);
		if (display.preferences.groupBy !== "none") {
			const toggle = section.createEl("button", { cls: "tg-time-record-group-heading", attr: { type: "button", "aria-expanded": String(!collapsed) } });
			setIcon(toggle.createSpan(), collapsed ? "chevron-right" : "chevron-down"); toggle.createSpan({ cls: "tg-time-group-name", text: group.title });
			toggle.createSpan({ cls: "tg-time-group-total", text: `${group.rows.length} · ${formatDuration(group.rows.reduce((total, row) => total + row.duration, 0))}` });
			toggle.addEventListener("click", () => {
				display.toggle(group.key); change();
				Array.from(parent.querySelectorAll<HTMLElement>("[data-time-record-group]")).find(el => el.dataset.timeRecordGroup === group.key)?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
			});
		}
		if (collapsed) continue;
		for (const row of group.rows) { if (rendered >= limit) { more = true; break; } renderRow(section, row); rendered++; }
	}
	return more;
}

export function timeRecordText(parent: HTMLElement, entry: TimeEntry, period = false): HTMLElement {
	const text = parent.createDiv({ cls: "tg-time-entry-text" });
	text.createDiv({ cls: "tg-time-entry-type", text: timeTypeLabel(entry.type) });
	text.createDiv({ cls: "tg-time-entry-description", text: entry.description || t("No description") });
	if (period) text.createEl("small", { cls: "tg-time-record-dates", text: `${new Date(entry.start).toLocaleString()} – ${new Date(entry.end).toLocaleString()}` });
	return text;
}
