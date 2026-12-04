import { App, Component, Modal, Notice, setIcon } from "obsidian";
import { t } from "@/translations/helper";
import { analyzeTime, categoryColor, categoryPath, formatDuration, matchesTimeCategory, newTimeId, TimeCategory, TimeEntry } from "./model";
import { createCategorySelect, fillCategorySelect, timeTypeLabel } from "./categories";
import { TimeTrackingStore } from "./store";
import { renderTimeRecordGroups, TimeRecordDisplay, timeRecordControls, timeRecordText } from "./record-display";

function action(parent: HTMLElement, label: string, icon: string, run: () => void): HTMLButtonElement {
	const button = parent.createEl("button", { attr: { type: "button", "aria-label": label } });
	setIcon(button.createSpan(), icon); button.createSpan({ text: label }); button.addEventListener("click", run); return button;
}

export class TimeCategoryEditModal extends Modal {
	constructor(app: App, private store: TimeTrackingStore, private original?: TimeCategory, private remove = false) { super(app); }
	onOpen(): void {
		const state = this.store.snapshot, expected = state.categories || [];
		this.modalEl.addClass("tg-time-entry-modal");
		this.setTitle(t(this.remove ? "Remove time category" : this.original ? "Edit time category" : "Add time category"));
		const form = this.contentEl.createEl("form", { cls: "tg-time-entry-form" });
		let name: HTMLInputElement | undefined, parent: HTMLSelectElement | undefined, destination: HTMLSelectElement | undefined, color: HTMLInputElement | undefined;
		let chosenColor = this.original?.color;
		if (this.remove) {
			const removed = expected.filter(item => item.id === this.original!.id || item.parentId === this.original!.id);
			const types = new Set(removed.map(item => categoryPath(item, expected)));
			const count = state.entries.filter(entry => types.has(entry.type)).length;
			form.createEl("p", { text: `${categoryPath(this.original!, expected)} · ${count} ${t("Recorded periods")}` });
			form.createEl("p", { text: t("Child categories are removed too. Records and the active timer are moved, never deleted") });
			destination = createCategorySelect(form.createEl("label", { text: t("Move records to") }), { ...state, categories: expected.filter(item => !removed.includes(item)) });
		} else {
			name = form.createEl("label", { text: t("Category name") }).createEl("input", { attr: { type: "text", required: "", maxlength: "100", "aria-label": t("Category name") } });
			name.value = this.original?.name || "";
			parent = form.createEl("label", { text: t("Parent category") }).createEl("select", { attr: { "aria-label": t("Parent category") } });
			parent.createEl("option", { attr: { value: "" }, text: t("Top-level category") });
			for (const item of expected.filter(item => item.parentId === null && item.id !== this.original?.id)) parent.createEl("option", { attr: { value: item.id }, text: item.name });
			parent.value = this.original?.parentId || "";
			if (this.original && expected.some(item => item.parentId === this.original!.id)) parent.disabled = true;
			const colorField = form.createEl("label", { text: t("Category color") });
			color = colorField.createEl("input", { attr: { type: "color", "aria-label": t("Category color") } });
			const previewColor = () => {
				const draft = { id: this.original?.id || "__preview__", name: name!.value, parentId: parent!.value || null, ...(chosenColor ? { color: chosenColor } : {}) };
				const catalog = [...expected.filter(item => item.id !== draft.id), draft];
				color!.value = categoryColor(categoryPath(draft, catalog), catalog);
			}; previewColor();
			color.addEventListener("input", () => { chosenColor = color!.value; });
			action(colorField, t("Use default color"), "rotate-ccw", () => { chosenColor = undefined; previewColor(); });
			parent.addEventListener("change", previewColor); name.addEventListener("input", previewColor);

		}
		const error = form.createDiv({ cls: "tg-time-error", attr: { role: "alert" } }); error.hide();
		const actions = form.createDiv({ cls: "tg-time-modal-actions" }); action(actions, t("Cancel"), "x", () => this.close());
		const save = actions.createEl("button", { text: t(this.remove ? "Remove category and move records" : "Save"), cls: this.remove ? "mod-warning" : "mod-cta", attr: { type: "submit" } });
		let busy = false;
		form.addEventListener("submit", async event => {
			event.preventDefault(); if (busy || !form.reportValidity()) return;
			busy = true; save.disabled = true;
			try {
				if (this.remove) await this.store.removeCategory(this.original!.id, destination!.value, expected);
				else await this.store.saveCategory({ id: this.original?.id || newTimeId(), name: name!.value.trim(), parentId: parent!.value || null, ...(chosenColor ? { color: chosenColor } : {}) }, expected);
				this.close();
			} catch (failure) { error.setText(t(failure instanceof Error ? failure.message : "Time entry was not saved")); error.show(); }
			finally { busy = false; save.disabled = false; }
		});
	}
	onClose(): void { this.contentEl.empty(); }
}

export class MoveTimeEntriesModal extends Modal {
	constructor(app: App, private store: TimeTrackingStore, private entries: TimeEntry[], private destination: string, private done: () => void) { super(app); }
	onOpen(): void {
		this.setTitle(t("Confirm batch move"));
		this.contentEl.createEl("p", { text: `${this.entries.length} ${t("Recorded periods")} → ${timeTypeLabel(this.destination)}` });
		this.contentEl.createEl("p", { text: t("Only the category changes. Times and descriptions stay unchanged") });
		const error = this.contentEl.createDiv({ cls: "tg-time-error", attr: { role: "alert" } }); error.hide();
		const actions = this.contentEl.createDiv({ cls: "tg-time-modal-actions" }); action(actions, t("Cancel"), "x", () => this.close());
		const save = action(actions, t("Move selected records"), "arrow-right", async () => {
			if (save.disabled) return; save.disabled = true;
			try { await this.store.reclassifyEntries(this.entries, this.destination); this.done(); this.close(); }
			catch (failure) { error.setText(t(failure instanceof Error ? failure.message : "Time entry was not saved")); error.show(); save.disabled = false; }
		}); save.addClass("mod-cta");
	}
	onClose(): void { this.contentEl.empty(); }
}

export class TimeCategoryManager extends Component {
	public containerEl: HTMLElement;
	private catalog: HTMLElement;
	private rows: HTMLElement;
	private source: HTMLSelectElement;
	private destination: HTMLSelectElement;
	private search: HTMLInputElement;
	private from: HTMLInputElement;
	private to: HTMLInputElement;
	private count: HTMLElement;
	private move: HTMLButtonElement;
	private selectAll: HTMLInputElement;
	private selected = new Set<string>();
	private matching: TimeEntry[] = [];
	private limit = 100;
	private signature = "";
	private display: TimeRecordDisplay;
	private catalogToggle: HTMLButtonElement;
	private errorEl: HTMLElement;
	constructor(private app: App, private store: TimeTrackingStore, parent: HTMLElement, private mode: "catalog" | "records" | "both" = "both") { super(); this.display = new TimeRecordDisplay(app, "batch"); this.containerEl = parent.createDiv({ cls: "tg-time-categories-panel", attr: { role: "tabpanel" } }); }
	onload(): void {
		this.errorEl = this.containerEl.createDiv({ cls: "tg-time-error", attr: { role: "alert" } }); this.errorEl.hide();
		this.containerEl.dataset.managerMode = this.mode;
		if (this.mode !== "records") {
		const header = this.containerEl.createDiv({ cls: "tg-time-catalog-heading" }); header.createEl("h3", { text: t("Time categories") });
		this.catalogToggle = action(header, t("Collapse category catalog"), "chevrons-up-down", () => { this.display.preferences.catalogClosed = !this.display.preferences.catalogClosed; this.display.save(); this.render(true); });
		const sort = header.createEl("select", { attr: { "aria-label": t("Sort time categories") } });
		for (const [value, label] of [["manual", "Original category order"], ["name", "Category name"], ["count", "Most records first"]]) sort.createEl("option", { attr: { value }, text: t(label) });
		sort.value = this.display.preferences.catalogSort;
		this.registerDomEvent(sort, "change", () => { this.display.preferences.catalogSort = sort.value as "manual" | "name" | "count"; this.display.save(); this.render(true); });
		action(header, t("Add time category"), "plus", () => new TimeCategoryEditModal(this.app, this.store).open());
		this.catalog = this.containerEl.createDiv({ cls: "tg-time-catalog" });
		}
		if (this.mode !== "catalog") {
		this.containerEl.createEl("h3", { text: t("Batch organize time records") });
		const filters = this.containerEl.createDiv({ cls: "tg-time-batch-filters" });
		this.source = filters.createEl("label", { text: t("Source category") }).createEl("select", { attr: { "aria-label": t("Source category") } });
		this.search = filters.createEl("label", { text: t("Search records") }).createEl("input", { attr: { type: "search", "aria-label": t("Search records") } });
		this.from = filters.createEl("label", { text: t("From date") }).createEl("input", { attr: { type: "date", "aria-label": t("From date") } });
		this.to = filters.createEl("label", { text: t("To date") }).createEl("input", { attr: { type: "date", "aria-label": t("To date") } });
		for (const input of [this.source, this.search, this.from, this.to]) this.registerDomEvent(input, input === this.search ? "input" : "change", () => { this.selected.clear(); this.limit = 100; this.renderRows(); });
		const toolbar = this.containerEl.createDiv({ cls: "tg-time-batch-toolbar" });
		const all = toolbar.createEl("label"); this.selectAll = all.createEl("input", { attr: { type: "checkbox", "aria-label": t("Select all matching records") } }); all.createSpan({ text: t("Select all matching records") });
		this.registerDomEvent(this.selectAll, "change", () => { this.selected = new Set(this.selectAll.checked ? this.matching.map(entry => entry.id) : []); this.renderRows(); });
		this.count = toolbar.createSpan({ attr: { "aria-live": "polite" } });
		const target = toolbar.createEl("label", { text: t("Move records to") }); this.destination = createCategorySelect(target, this.store.snapshot);
		this.move = action(toolbar, t("Move selected records"), "arrow-right", () => {
			const entries = this.matching.filter(entry => this.selected.has(entry.id));
			if (entries.length) new MoveTimeEntriesModal(this.app, this.store, entries, this.destination.value, () => { this.selected.clear(); this.renderRows(); }).open();
		});
		this.rows = this.containerEl.createDiv({ cls: "tg-time-batch-rows" });
		}
		this.register(this.store.subscribe(() => this.render())); this.render();
		void this.store.refresh().catch(() => {});
	}
	private render(force = false): void {
		this.errorEl.empty(); this.errorEl.toggle(!!this.store.error);
		if (this.store.error) { this.errorEl.createSpan({ text: t(this.store.error.message) }); action(this.errorEl, t("Retry"), "refresh-cw", () => { void this.store.refresh().catch(() => {}); }); }
		const state = this.store.snapshot, signature = JSON.stringify(state);
		if (!force && signature === this.signature) return; this.signature = signature;
		if (this.source) fillCategorySelect(this.source, state, this.source.value, true);
		if (this.destination) fillCategorySelect(this.destination, state, this.destination.value);
		if (this.catalog) {
		this.catalog.empty();
		const categories = state.categories || [];
		this.catalog.toggle(!this.display.preferences.catalogClosed);
		this.catalogToggle.setAttribute("aria-expanded", String(!this.display.preferences.catalogClosed));
		this.catalogToggle.setAttribute("aria-label", t(this.display.preferences.catalogClosed ? "Expand category catalog" : "Collapse category catalog"));
		this.catalogToggle.querySelector("span:last-child")!.setText(t(this.display.preferences.catalogClosed ? "Expand category catalog" : "Collapse category catalog"));
		if (!categories.length) this.catalog.createDiv({ cls: "tg-time-empty", text: t("Add categories here, then choose them when recording") });
		const count = (item: TimeCategory) => state.entries.filter(entry => matchesTimeCategory(entry.type, categoryPath(item, categories))).length;
		const sorted = (items: TimeCategory[]) => [...items].sort((a, b) => this.display.preferences.catalogSort === "name" ? a.name.localeCompare(b.name, undefined, { numeric: true }) : this.display.preferences.catalogSort === "count" ? count(b) - count(a) || a.name.localeCompare(b.name) : 0);
		for (const root of sorted(categories.filter(item => item.parentId === null))) {
		const children = sorted(categories.filter(item => item.parentId === root.id));
		for (const item of [root, ...(this.display.isCollapsed(`catalog:${root.id}`) ? [] : children)]) {
			const row = this.catalog.createDiv({ cls: `tg-time-category-row${item.parentId ? " is-child" : ""}` });
			if (item === root && children.length) {
				const fold = action(row, root.name, this.display.isCollapsed(`catalog:${root.id}`) ? "chevron-right" : "chevron-down", () => { this.display.toggle(`catalog:${root.id}`); this.render(true); });
				fold.addClass("tg-time-category-fold"); fold.setAttribute("aria-expanded", String(!this.display.isCollapsed(`catalog:${root.id}`)));
				fold.querySelector("span:last-child")!.remove();
			}
			const swatch = row.createSpan({ cls: "tg-time-color-swatch" }); swatch.style.backgroundColor = categoryColor(categoryPath(item, categories), categories);
			row.createSpan({ cls: "tg-time-category-name", text: item.parentId ? `↳ ${item.name}` : item.name });
			row.createSpan({ cls: "tg-time-category-count", text: `${count(item)} ${t("Recorded periods")}` });
			if (this.display.preferences.catalogSort === "manual") {
				const order = row.createDiv({ cls: "tg-time-category-order" }), peers = categories.filter(category => category.parentId === item.parentId), index = peers.findIndex(category => category.id === item.id);
				for (const [direction, title, icon, disabled] of [["up", "Move category up", "arrow-up", index === 0], ["down", "Move category down", "arrow-down", index === peers.length - 1]] as const) {
					const move = action(order, `${t(title)}: ${item.name}`, icon, async () => {
						move.disabled = true;
						try { await this.store.moveCategory(item.id, direction, categories); }
						catch (error) { new Notice(t(error instanceof Error ? error.message : "Time entry was not saved")); }
						finally { if (move.isConnected) move.disabled = disabled; }
					}); move.disabled = disabled; move.querySelector("span:last-child")!.remove();
				}
			}
			action(row, t("Edit time category"), "pencil", () => new TimeCategoryEditModal(this.app, this.store, item).open());
			action(row, t("Remove time category"), "trash-2", () => new TimeCategoryEditModal(this.app, this.store, item, true).open());
		}
		}
		}
		this.renderRows();
	}
	setSearchQuery(query: string): void {
		if (!this.search || this.search.value === query) return;
		this.search.value = query; this.selected.clear(); this.limit = 100; this.renderRows();
	}
	private renderRows(): void {
		if (!this.rows) return;
		const state = this.store.snapshot;
		const from = this.from.value ? new Date(`${this.from.value}T00:00:00`).getTime() : -Infinity;
		const end = this.to.value ? new Date(`${this.to.value}T00:00:00`) : null; end?.setDate(end.getDate() + 1);
		this.matching = from < (end?.getTime() ?? Infinity) ? analyzeTime(state.entries, from, end?.getTime() ?? Infinity, "", this.search.value).visible.map(row => row.entry).filter(entry => matchesTimeCategory(entry.type, this.source.value)) : [];
		const ids = new Set(this.matching.map(entry => entry.id)); this.selected = new Set([...this.selected].filter(id => ids.has(id)));
		this.count.setText(`${this.selected.size} / ${this.matching.length}`); this.move.disabled = !this.selected.size;
		this.selectAll.checked = !!this.matching.length && this.selected.size === this.matching.length; this.selectAll.indeterminate = !!this.selected.size && !this.selectAll.checked;
		this.rows.empty();
		timeRecordControls(this.rows, this.display, () => this.renderRows());
		if (!this.matching.length) this.rows.createDiv({ cls: "tg-time-empty", text: t("No time entries in this range") });
		const more = renderTimeRecordGroups(this.rows, this.matching.map(entry => ({ entry, duration: Date.parse(entry.end) - Date.parse(entry.start) })), this.display, this.limit, () => this.renderRows(), (parent, { entry }) => {
			const row = parent.createEl("label", { cls: "tg-time-batch-row" });
			const checkbox = row.createEl("input", { attr: { type: "checkbox", "aria-label": entry.description || timeTypeLabel(entry.type) } }); checkbox.checked = this.selected.has(entry.id);
			checkbox.addEventListener("change", () => { if (checkbox.checked) this.selected.add(entry.id); else this.selected.delete(entry.id); this.count.setText(`${this.selected.size} / ${this.matching.length}`); this.move.disabled = !this.selected.size; this.selectAll.checked = this.selected.size === this.matching.length; this.selectAll.indeterminate = !!this.selected.size && !this.selectAll.checked; });
			row.style.setProperty("--time-type-color", categoryColor(entry.type, state.categories));
			timeRecordText(row, entry, true);
			row.createEl("strong", { text: formatDuration(Date.parse(entry.end) - Date.parse(entry.start)) });
		});
		if (more) action(this.rows, t("Show more records"), "chevron-down", () => { this.limit += 100; this.renderRows(); });
	}
	onunload(): void { this.containerEl.remove(); }
}
