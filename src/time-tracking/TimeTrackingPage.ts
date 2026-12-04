import { TimeCalendar } from "./TimeCalendar";
import { App, Component, Modal, Menu, Notice, setIcon } from "obsidian";
import { t } from "@/translations/helper";
import { analyzeTime, formatDuration, localDateTime, localDay, matchesTimeCategory, newTimeId, TimeEntry, TimeRange, timeRange, timeEntriesCsv, typeColor, unrecordedIntervals, UNRECORDED_TIME } from "./model";
import { TimeTrackingStore } from "./store";
import { createCategorySelect, fillCategorySelect, timeTypeLabel } from "./categories";
import { TimeCategoryManager } from "./TimeCategoryManager";
import { renderTimeRecordGroups, TimeRecordDisplay, timeRecordControls, timeRecordText } from "./record-display";
import "./time-tracking.css";

function button(parent: HTMLElement, label: string, icon: string, action: () => void, cls = ""): HTMLButtonElement {
	const button = parent.createEl("button", { cls, attr: { type: "button", "aria-label": label } });
	setIcon(button.createSpan(), icon); button.createSpan({ text: label });
	button.addEventListener("click", action);
	return button;
}

export class TimeEntryModal extends Modal {
	private saving = false;
	constructor(app: App, private store: TimeTrackingStore, private original?: TimeEntry, private defaults?: Partial<Pick<TimeEntry, "start" | "end" | "type" | "description">>) { super(app); }
	onOpen(): void {
		this.modalEl.addClass("tg-time-entry-modal");
		this.setTitle(t(this.original ? "Edit time entry" : "Add time entry"));
		const form = this.contentEl.createEl("form", { cls: "tg-time-entry-form" });
		const dates = form.createDiv({ cls: "tg-time-entry-dates" });
		const startLabel = dates.createEl("label", { text: t("Start time") });
		const start = startLabel.createEl("input", { attr: { type: "datetime-local", required: "", "aria-label": t("Start time") } });
		start.value = localDateTime(this.original?.start || this.defaults?.start || Date.now() - 30 * 60000);
		const endLabel = dates.createEl("label", { text: t("End time") });
		const end = endLabel.createEl("input", { attr: { type: "datetime-local", required: "", "aria-label": t("End time") } });
		end.value = localDateTime(this.original?.end || this.defaults?.end || Date.now());
		const typeLabel = form.createEl("label", { text: t("Time category") });
		const type = createCategorySelect(typeLabel, this.store.snapshot, this.original?.type || this.defaults?.type || "");
		const descLabel = form.createEl("label", { text: t("Detailed description") });
		const description = descLabel.createEl("textarea", { attr: { rows: "3", "aria-label": t("Detailed description") } });
		description.value = this.original?.description || this.defaults?.description || "";
		const duration = form.createDiv({ cls: "tg-time-entry-preview", attr: { "aria-live": "polite" } });
		const warning = form.createDiv({ cls: "tg-time-entry-warning", attr: { role: "status" } });
		const error = form.createDiv({ cls: "tg-time-error", attr: { role: "alert" } }); error.hide();
		let startEdited = false, endEdited = false;
		const preview = () => {
			const a = new Date(start.value).getTime(), b = new Date(end.value).getTime();
			duration.setText(Number.isFinite(a) && b > a ? `${t("Duration")}: ${formatDuration(b - a)}` : t("End time must be after start time"));
			const overlaps = this.store.snapshot.entries.some(entry => entry.id !== this.original?.id && Date.parse(entry.start) < b && Date.parse(entry.end) > a);
			warning.setText(overlaps ? t("This period overlaps another entry") : "");
		};
		start.addEventListener("input", () => { startEdited = true; preview(); });
		end.addEventListener("input", () => { endEdited = true; preview(); });
		preview();
		const actions = form.createDiv({ cls: "tg-time-modal-actions" });
		button(actions, t("Cancel"), "x", () => this.close());
		const save = actions.createEl("button", { cls: "mod-cta", text: t("Save"), attr: { type: "submit" } });
		form.addEventListener("submit", async event => {
			event.preventDefault(); if (this.saving) return;
			try {
				if (!form.reportValidity()) return;
				this.saving = true; save.disabled = true;
				// Opening and saving a note-only edit must preserve its original seconds.
				await this.store.saveEntry({ id: this.original?.id || newTimeId(), start: this.original && !startEdited ? this.original.start : new Date(start.value).toISOString(), end: this.original && !endEdited ? this.original.end : new Date(end.value).toISOString(), type: type.value.trim(), description: description.value.trim() }, this.original, true);
				this.close();
			} catch (failure) { error.setText(t(failure instanceof Error ? failure.message : "Time entry was not saved")); error.show(); }
			finally { this.saving = false; save.disabled = false; }
		});
	}
	onClose(): void { this.contentEl.empty(); }
}

class DeleteTimeEntryModal extends Modal {
	constructor(app: App, private store: TimeTrackingStore, private entry: TimeEntry) { super(app); }
	onOpen(): void {
		this.setTitle(t("Delete time entry?"));
		this.contentEl.createEl("p", { text: this.entry.description || this.entry.type });
		const actions = this.contentEl.createDiv({ cls: "tg-time-modal-actions" });
		button(actions, t("Cancel"), "x", () => this.close());
		const remove = button(actions, t("Delete"), "trash-2", async () => {
			remove.disabled = true;
			try { await this.store.deleteEntry(this.entry); this.close(); }
			catch (failure) { new Notice(t(failure instanceof Error ? failure.message : "Time entry was not saved")); remove.disabled = false; }
		}, "mod-warning");
	}
	onClose(): void { this.contentEl.empty(); }
}

export class TimeTrackingPage extends Component {
	public containerEl: HTMLElement;
	private typeEl: HTMLSelectElement;
	private descriptionEl: HTMLInputElement;
	private clockEl: HTMLElement;
	private timerHint: HTMLElement;
	private startButton: HTMLButtonElement;
	private pauseButton: HTMLButtonElement;
	private stopButton: HTMLButtonElement;
	private errorEl: HTMLElement;
	private reportEl: HTMLElement;
	private recordsEl: HTMLElement;
	private range: TimeRange = "week";
	private from = localDay(Date.now());
	private to = localDay(Date.now());
	private category = "";
	private globalQuery = "";
	private filterType: HTMLSelectElement;
	private busy = false;
	private activeSignature = "";
	private entriesSignature = "";
	private disposed = false;
	private reportDay = localDay(Date.now());
	private visibleLimit = 100;
	private calendar: TimeCalendar;
	private tab: "calendar" | "analysis" | "categories" = "calendar";
	private categoryManager: TimeCategoryManager;
	private analysisPanel: HTMLElement;
	private tabButtons = new Map<string, HTMLButtonElement>();
	private rangeSelect: HTMLSelectElement;
	private fromInput: HTMLInputElement;
	private toInput: HTMLInputElement;
	private reportMinute = -1;
	private display: TimeRecordDisplay;

	constructor(private app: App, private store: TimeTrackingStore, parent: HTMLElement) {
		super(); this.display = new TimeRecordDisplay(app, "analysis"); this.containerEl = parent.createDiv({ cls: "tg-time-page" });
	}
	onload(): void {
		const timer = this.containerEl.createEl("form", { cls: "tg-time-timer" });
		const fields = timer.createDiv({ cls: "tg-time-timer-fields" });
		this.descriptionEl = fields.createEl("input", { cls: "tg-time-description", attr: { type: "text", placeholder: t("What are you spending time on?"), "aria-label": t("Detailed description") } });
		this.typeEl = createCategorySelect(fields, this.store.snapshot);
		const controls = timer.createDiv({ cls: "tg-time-timer-controls" });
		this.clockEl = controls.createDiv({ cls: "tg-time-clock", text: "00:00:00", attr: { role: "timer", "aria-label": t("Elapsed time") } });
		this.startButton = button(controls, t("Start recording"), "play", () => void this.startOrResume(), "tg-time-start mod-cta");
		this.pauseButton = button(controls, t("Pause"), "pause", () => void this.finish("pause"));
		this.stopButton = button(controls, t("Stop and save"), "square", () => void this.finish("stop"), "tg-time-stop");
		timer.addEventListener("submit", event => { event.preventDefault(); void this.startOrResume(); });
		for (const input of [this.typeEl, this.descriptionEl]) this.registerDomEvent(input, "change", () => {
			const active = this.store.snapshot.active;
			if (active) void this.store.updateActive(active.id, this.fields()).catch(error => new Notice(t(error.message)));
		});
		this.timerHint = this.containerEl.createDiv({ cls: "tg-time-hint" });
		this.errorEl = this.containerEl.createDiv({ cls: "tg-time-error", attr: { role: "alert" } });
		const filters = this.containerEl.createDiv({ cls: "tg-time-filters tg-time-modebar" });
		const tabs = filters.createDiv({ cls: "tg-time-view-tabs", attr: { role: "tablist", "aria-label": t("Time tracking") } });
		for (const [id, label] of [["calendar", "Time calendar"], ["analysis", "Time analysis"], ["categories", "Time categories"]] as const) {
			const tab = button(tabs, t(label), id === "calendar" ? "calendar-days" : id === "categories" ? "folder-tree" : "chart-no-axes-combined", () => this.activateTab(id));
			tab.querySelector("span:last-child")!.setText(t(id === "calendar" ? "Calendar" : id === "analysis" ? "Analysis" : "Time category manager"));
			tab.setAttribute("role", "tab"); this.tabButtons.set(id, tab);
		}
		const analysisControls = filters.createDiv({ cls: "tg-time-analysis-controls" });
		const range = analysisControls.createEl("select", { attr: { "aria-label": t("Date range") } });
		for (const [value, label] of [["today", "Today"], ["week", "This week"], ["month", "This month"], ["all", "All time"], ["custom", "Custom date range"]]) range.createEl("option", { attr: { value }, text: t(label) });
		range.value = this.range; this.rangeSelect = range;
		const custom = analysisControls.createDiv({ cls: "tg-time-custom-range" }); custom.hide();
		const from = this.fromInput = custom.createEl("input", { attr: { type: "date", "aria-label": t("From date") } }); from.value = this.from;
		const to = this.toInput = custom.createEl("input", { attr: { type: "date", "aria-label": t("To date") } }); to.value = this.to;
		this.registerDomEvent(range, "change", () => { this.range = range.value as TimeRange; custom.toggle(this.range === "custom"); this.renderReport(); });
		for (const input of [from, to]) this.registerDomEvent(input, "change", () => { this.from = from.value; this.to = to.value; this.renderReport(); });
		this.filterType = filters.createEl("select", { cls: "tg-time-category-filter", attr: { "aria-label": t("Filter by type") } });
		this.registerDomEvent(this.filterType, "change", () => { this.category = this.filterType.value; this.syncCalendar(); this.renderReport(); });
		button(filters, t("Add time entry"), "plus", () => new TimeEntryModal(this.app, this.store).open());
		const more = button(filters, t("Time entry actions"), "ellipsis", () => {
			const menu = new Menu();
			menu.addItem(item => item.setTitle(t("Export CSV")).setIcon("download").onClick(() => { void this.exportCsv(); }));
			menu.addItem(item => item.setTitle(t("Open data note")).setIcon("file-text").onClick(() => { void this.app.workspace.openLinkText(this.store.path, "", false); }));
			const bounds = more.getBoundingClientRect(); menu.showAtPosition({ x: bounds.left, y: bounds.bottom });
		});
		this.calendar = new TimeCalendar(this.containerEl, {
			onCreate: (start, end) => new TimeEntryModal(this.app, this.store, undefined, { start: start.toISOString(), end: end.toISOString(), type: this.category || this.typeEl.value, description: "" }).open(),
			onEdit: entry => new TimeEntryModal(this.app, this.store, entry).open(),
			onChange: (entry, original) => this.run(() => this.store.saveEntry(entry, original)),
			onContinue: entry => { void this.run(() => this.store.start(entry.type, entry.description, Date.now(), true)); },
			onDelete: entry => new DeleteTimeEntryModal(this.app, this.store, entry).open(),
			onEditRunning: () => this.descriptionEl.focus(),
		});
		this.addChild(this.calendar);
		this.analysisPanel = this.containerEl.createDiv({ cls: "tg-time-analysis-panel", attr: { role: "tabpanel" } });
		this.reportEl = this.analysisPanel.createDiv({ cls: "tg-time-report" });
		this.recordsEl = this.analysisPanel.createDiv({ cls: "tg-time-records" });
		this.categoryManager = this.addChild(new TimeCategoryManager(this.app, this.store, this.containerEl));
		this.activateTab("calendar");
		this.register(this.store.subscribe(() => this.render()));
		this.registerInterval(window.setInterval(() => {
			this.updateClock();
			if (this.reportMinute !== Math.floor(Date.now() / 60000)) { this.reportMinute = Math.floor(Date.now() / 60000); if (this.tab === "analysis") this.renderReport(false); }
			if (this.reportDay !== localDay(Date.now())) { this.reportDay = localDay(Date.now()); this.renderReport(); }
		}, 1000));
		this.render(); void this.store.refresh().catch(() => {});
	}
	setSearchQuery(query: string): void { if (this.globalQuery === query) return; this.globalQuery = query; this.categoryManager?.setSearchQuery(query); if (this.reportEl) { this.syncCalendar(); this.renderReport(); } }
	private activateTab(tab: "calendar" | "analysis" | "categories"): void {
		if (tab === "analysis" && this.tab === "calendar") {
			const [from, to] = this.calendar.getRange();
			this.range = "custom"; this.from = localDay(from); this.to = localDay(to - 1);
			this.rangeSelect.value = this.range; this.fromInput.value = this.from; this.toInput.value = this.to;
			this.containerEl.querySelector<HTMLElement>(".tg-time-custom-range")!.show();
		}
		this.tab = tab; this.containerEl.dataset.timeTab = tab;
		this.calendar.containerEl.toggle(tab === "calendar"); this.analysisPanel.toggle(tab === "analysis");
		this.categoryManager.containerEl.toggle(tab === "categories");
		this.containerEl.querySelectorAll<HTMLElement>(".tg-time-modebar > :not(.tg-time-view-tabs)").forEach(element => element.toggle(tab !== "categories"));
		for (const [id, button] of this.tabButtons) { button.toggleClass("is-active", id === tab); button.setAttribute("aria-selected", String(id === tab)); }
		if (tab === "analysis") this.renderReport();
	}
	private syncCalendar(): void {
		if (!this.calendar) return;
		const state = this.store.snapshot, query = this.globalQuery.trim().toLocaleLowerCase();
		const matches = (entry: { type: string; description: string }) => matchesTimeCategory(entry.type, this.category) && (!query || `${entry.type} ${entry.description}`.toLocaleLowerCase().includes(query));
		this.calendar.setEntries(state.entries.filter(matches), state.active && matches(state.active) ? state.active : null, state.entries, state.active, !query && (!this.category || this.category === UNRECORDED_TIME));
	}
	private selectedRange(): [number, number] { return this.tab !== "analysis" ? this.calendar.getRange() : timeRange(this.range, Date.now(), this.from, this.to); }
	private fields() { return { type: this.typeEl.value, description: this.descriptionEl.value }; }
	private async run(action: () => Promise<void>): Promise<void> {
		if (this.busy) return;
		this.busy = true; this.renderButtons();
		try { await action(); } catch (failure) { new Notice(t(failure instanceof Error ? failure.message : "Time entry was not saved")); }
		finally { this.busy = false; if (!this.disposed) this.renderButtons(); }
	}
	private startOrResume(): Promise<void> {
		return this.run(async () => {
			const active = this.store.snapshot.active;
			if (active?.status === "running") return;
			if (active) { await this.store.updateActive(active.id, this.fields()); await this.store.resume(active.id); }
			else await this.store.start(this.typeEl.value, this.descriptionEl.value, Date.now(), true);
		});
	}
	private finish(action: "pause" | "stop"): Promise<void> {
		return this.run(async () => { const active = this.store.snapshot.active; if (active) await this.store.finish(active.id, action, Date.now(), this.fields()); });
	}
	private renderButtons(): void {
		const active = this.store.snapshot.active;
		this.startButton.toggle(active?.status !== "running");
		this.startButton.querySelector("span:last-child")!.setText(t(active ? "Resume recording" : "Start recording"));
		this.pauseButton.toggle(active?.status === "running"); this.stopButton.toggle(!!active);
		for (const button of [this.startButton, this.pauseButton, this.stopButton]) button.disabled = this.busy || !!this.store.error;
		this.containerEl.toggleClass("is-recording", active?.status === "running");
	}
	private updateClock(): void {
		const active = this.store.active;
		const value = active?.start ? Math.max(0, Date.now() - Date.parse(active.start)) : 0;
		this.clockEl.setText(formatDuration(value, true));
		this.calendar?.updateNow();
	}
	private render(): void {
		if (this.disposed) return;
		const state = this.store.snapshot, active = state.active;
		// Refresh the catalog before restoring a timer whose category was renamed.
		const typedCategory = this.typeEl.value;
		fillCategorySelect(this.typeEl, state, typedCategory);
		const signature = JSON.stringify(active);
		if (signature !== this.activeSignature) {
			const previous = this.activeSignature ? JSON.parse(this.activeSignature) : null;
			if (active) {
				// Keep unfinished local edits when another window updates the same timer.
				if (!previous || active.id !== previous.id || typedCategory === previous.type || !state.types.includes(typedCategory)) this.typeEl.value = active.type;
				if (!previous || active.id !== previous.id || this.descriptionEl.value === previous.description) this.descriptionEl.value = active.description;
			}
			this.activeSignature = signature;
		}
		fillCategorySelect(this.filterType, state, this.category, true);
		this.filterType.createEl("option", { attr: { value: UNRECORDED_TIME }, text: t("Unrecorded time") });
		const previousCategory = this.category;
		if (this.category && !Array.from(this.filterType.options).some(option => option.value === this.category)) this.category = "";
		this.filterType.value = this.category;
		this.errorEl.empty();
		if (this.store.error) {
			this.errorEl.createSpan({ text: t(this.store.error.message) });
			button(this.errorEl, t("Retry"), "refresh-cw", () => { void this.store.refresh().catch(() => {}); });
			this.errorEl.show();
		} else this.errorEl.hide();
		this.timerHint.toggle(active?.status === "paused");
		this.timerHint.setText(t(active?.status === "paused" ? "Paused. The saved period excludes your break" : "Pause saves this period. Resume starts a new period"));
		this.syncCalendar();
		this.updateClock(); this.renderButtons();
		const entriesSignature = JSON.stringify([state.entries, active?.status, active?.start]);
		if (this.entriesSignature !== entriesSignature || previousCategory !== this.category) {
			this.entriesSignature = entriesSignature;
			this.renderReport(false);
		}
	}
	private analysis() {
		const [from, to] = this.selectedRange();
		const state = this.store.snapshot;
		const report = analyzeTime(state.entries.filter(entry => matchesTimeCategory(entry.type, this.category)), from, to, "", this.globalQuery);
		const gaps = !this.globalQuery && (!this.category || this.category === UNRECORDED_TIME) ? unrecordedIntervals(state.entries, state.active, from, to) : [];
		return { ...report, gaps, unrecorded: gaps.reduce((sum, [a, b]) => sum + b - a, 0) };
	}
	private renderReport(resetLimit = true): void {
		if (this.tab !== "analysis") return;
		if (resetLimit) this.visibleLimit = 100;
		this.reportEl.empty(); this.recordsEl.empty();
		let report: ReturnType<TimeTrackingPage["analysis"]>;
		try { report = this.analysis(); }
		catch { this.reportEl.createDiv({ cls: "tg-time-empty", text: t("Choose a valid date range") }); return; }
		const summary = this.reportEl.createDiv({ cls: "tg-time-summary" });
		for (const [label, value] of [[t("Recorded time"), formatDuration(report.total)], [t("Recorded periods"), String(report.visible.length)], [t("Days recorded"), String(report.byDay.length)]]) {
			const card = summary.createDiv(); card.createSpan({ text: label }); card.createEl("strong", { text: value });
		}
		if (!this.category || this.category === UNRECORDED_TIME) { const card = summary.createDiv(); card.createSpan({ text: t("Unrecorded time") }); card.createEl("strong", { text: formatDuration(report.unrecorded) }); }
		const charts = this.reportEl.createDiv({ cls: "tg-time-charts" });
		const types = charts.createDiv({ cls: "tg-time-chart" }); types.createEl("h3", { text: t("Time by type") });
		if (!report.byType.length && !report.unrecorded) types.createDiv({ cls: "tg-time-empty", text: t("No time entries in this range") });
		const typeTotals: Array<[string, number]> = [...report.byType, ...(report.unrecorded ? [[UNRECORDED_TIME, report.unrecorded] as [string, number]] : [])];
		for (const [type, duration] of typeTotals) {
			const row = types.createDiv({ cls: "tg-time-type-summary" });
			const label = row.createDiv(); label.createSpan({ text: type === UNRECORDED_TIME ? t("Unrecorded time") : timeTypeLabel(type) }); label.createSpan({ text: `${formatDuration(duration)} · ${Math.round(duration / (report.total + report.unrecorded) * 100)}%` });
			const track = row.createDiv({ cls: "tg-time-bar-track" }); const bar = track.createDiv({ cls: "tg-time-bar" });
			bar.style.width = `${duration / (report.total + report.unrecorded) * 100}%`; bar.style.backgroundColor = type === UNRECORDED_TIME ? "var(--text-faint)" : typeColor(type);
		}
		const days = charts.createDiv({ cls: "tg-time-chart" }); days.createEl("h3", { text: t("Daily time") });
		const histogram = days.createDiv({ cls: "tg-time-histogram" });
		const max = Math.max(1, ...report.byDay.map(([, duration]) => duration));
		for (const [date, duration] of report.byDay) {
			const col = histogram.createDiv({ cls: "tg-time-day" }); col.title = `${date} · ${formatDuration(duration)}`;
			col.createSpan({ cls: "tg-time-day-total", text: formatDuration(duration) });
			const track = col.createDiv({ cls: "tg-time-day-track" }); const bar = track.createDiv({ cls: "tg-time-day-bar" }); bar.style.height = `${duration / max * 100}%`;
			col.createSpan({ text: date.slice(5) });
		}
		const heading = this.recordsEl.createDiv({ cls: "tg-time-records-title" }); heading.createEl("h3", { text: t(this.category === UNRECORDED_TIME ? "Unrecorded time" : "Time entries") });
		if (this.category !== UNRECORDED_TIME) heading.createSpan({ text: t("Analysis includes saved periods only") });
		if (this.category === UNRECORDED_TIME) {
			this.recordsEl.createEl("p", { cls: "tg-time-hint", text: t("Unrecorded time excludes future time and running timers. It is not saved as a record") });
			for (const [start, end] of report.gaps.slice(0, this.visibleLimit)) {
				const row = this.recordsEl.createDiv({ cls: "tg-time-entry" }); row.createDiv({ cls: "tg-time-entry-text", text: `${new Date(start).toLocaleString()} – ${new Date(end).toLocaleString()}` });
				row.createEl("strong", { text: formatDuration(end - start) }); button(row, t("Add time entry"), "plus", () => new TimeEntryModal(this.app, this.store, undefined, { start: new Date(start).toISOString(), end: new Date(end).toISOString() }).open());
			}
			if (report.gaps.length > this.visibleLimit) button(this.recordsEl, t("Show more records"), "chevron-down", () => { this.visibleLimit += 100; this.renderReport(false); });
			return;
		}
		timeRecordControls(this.recordsEl, this.display, () => this.renderReport(false));
		if (!report.visible.length) { this.recordsEl.createDiv({ cls: "tg-time-empty", text: t("No time entries in this range") }); return; }
		const more = renderTimeRecordGroups(this.recordsEl, report.visible, this.display, this.visibleLimit, () => this.renderReport(false), (parent, { entry, duration }) => {
			const row = parent.createDiv({ cls: "tg-time-entry" }); row.style.setProperty("--time-type-color", typeColor(entry.type));
			timeRecordText(row, entry);
			const period = row.createDiv({ cls: "tg-time-entry-period" });
			const start = new Date(entry.start), end = new Date(entry.end);
			period.createSpan({ text: `${this.display.preferences.groupBy !== "date" ? localDay(start) + " " : ""}${start.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} – ${localDay(start) !== localDay(end) ? `${localDay(end)} ` : ""}${end.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` });
			period.createEl("strong", { text: formatDuration(duration, duration < 60000), attr: { title: t("Duration within selected range") } });
			const actions = row.createDiv({ cls: "tg-time-entry-actions" });
			button(actions, t("Continue recording"), "play", () => void this.run(() => this.store.start(entry.type, entry.description, Date.now(), true)));
			button(actions, t("Edit"), "pencil", () => new TimeEntryModal(this.app, this.store, entry).open());
			button(actions, t("Delete"), "trash-2", () => new DeleteTimeEntryModal(this.app, this.store, entry).open());
		});
		if (more) button(this.recordsEl, t("Show more records"), "chevron-down", () => { this.visibleLimit += 100; this.renderReport(false); });
	}
	private async exportCsv(): Promise<void> {
		try {
			const [from, to] = this.selectedRange();
			const report = this.analysis();
			const entries = this.category === UNRECORDED_TIME
				? report.gaps.map(([a, b]) => ({ id: `gap-${a}`, start: new Date(a).toISOString(), end: new Date(b).toISOString(), type: t("Unrecorded time"), description: "" }))
				: report.visible.map(({ entry }) => ({ ...entry, start: new Date(Math.max(Date.parse(entry.start), from)).toISOString(), end: new Date(Math.min(Date.parse(entry.end), to)).toISOString() }));
			if (!entries.length) { new Notice(t("No time entries in this range")); return; }
			const parent = this.store.path.split("/").slice(0, -1).join("/");
			const folder = `${parent ? `${parent}/` : ""}Time reports`;
			if (!this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
			const path = `${folder}/time-tracking-${localDay(Date.now())}-${Date.now()}.csv`;
			await this.app.vault.create(path, timeEntriesCsv(entries));
			new Notice(`${t("CSV saved")}: ${path}`);
		} catch (failure) { new Notice(t(failure instanceof Error ? failure.message : "Time entry was not saved")); }
	}
	onunload(): void { this.disposed = true; this.containerEl.remove(); }
}
