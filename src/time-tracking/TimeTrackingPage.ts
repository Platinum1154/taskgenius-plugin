import { loadAnalysisPreferences, saveAnalysisPreferences, validAnalysisPreferences } from "./analysis-preferences";
import { TimeCalendar } from "./TimeCalendar";
import { App, Component, Modal, Menu, Notice, setIcon } from "obsidian";
import { t } from "@/translations/helper";
import { analyzeTime, formatDuration, localDateTime, localDay, matchesTimeCategory, newTimeId, TimeEntry, TimeRange, timeRange, timeEntriesCsv, categoryColor, unrecordedIntervals, UNRECORDED_TIME } from "./model";
import { TimeTrackingStore } from "./store";
import { createCategorySelect, fillCategorySelect, timeTypeLabel } from "./categories";
import { renderTimeCharts } from "./analysis-charts";
import { DisplayRow, renderTimeRecordGroups, TimeRecordDisplay, timeRecordControls, timeRecordText } from "./record-display";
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

/** Details are opened from a chart rather than permanently duplicating the calendar. */
export class TimeRecordDetailsModal extends Modal {
	private display: TimeRecordDisplay;
	private unsubscribe?: () => void;
	private limit = 100;
	constructor(app: App, private store: TimeTrackingStore, private heading: string, private select: () => DisplayRow[]) { super(app); this.display = new TimeRecordDisplay(app, "details"); }
	onOpen(): void {
		this.modalEl.addClass("tg-time-details-modal"); this.setTitle(this.heading);
		this.unsubscribe = this.store.subscribe(() => this.render()); this.render();
	}
	private render(): void {
		this.contentEl.empty(); const rows = this.select();
		this.contentEl.createDiv({ cls: "tg-time-detail-total", text: `${rows.length} ${t("Recorded periods")} · ${formatDuration(rows.reduce((sum, row) => sum + row.duration, 0))}` });
		timeRecordControls(this.contentEl, this.display, () => this.render());
		if (!rows.length) this.contentEl.createDiv({ cls: "tg-time-empty", text: t("No time entries in this range") });
		const more = renderTimeRecordGroups(this.contentEl, rows, this.display, this.limit, () => this.render(), (parent, { entry, duration }) => {
			const row = parent.createDiv({ cls: "tg-time-entry" }); row.style.setProperty("--time-type-color", categoryColor(entry.type, this.store.snapshot.categories));
			timeRecordText(row, entry, true);
			row.createEl("strong", { text: formatDuration(duration, duration < 60000), attr: { title: t("Duration within selected range") } });
			const actions = row.createDiv({ cls: "tg-time-entry-actions" });
			if (entry.type === UNRECORDED_TIME) button(actions, t("Add time entry"), "plus", () => new TimeEntryModal(this.app, this.store, undefined, { start: entry.start, end: entry.end }).open());
			else {
				button(actions, t("Continue recording"), "play", () => { void this.store.start(entry.type, entry.description, Date.now(), true).catch(error => new Notice(t(error.message))); });
				button(actions, t("Edit"), "pencil", () => new TimeEntryModal(this.app, this.store, entry).open());
				button(actions, t("Delete"), "trash-2", () => new DeleteTimeEntryModal(this.app, this.store, entry).open());
			}
		});
		if (more) button(this.contentEl, t("Show more records"), "chevron-down", () => { this.limit += 100; this.render(); });
	}
	onClose(): void { this.unsubscribe?.(); this.unsubscribe = undefined; this.contentEl.empty(); }
}

class MobileTimeControlsModal extends Modal {
	private positions: Array<{ element: HTMLElement; parent: Node; next: Node | null }> = [];
	constructor(app: App, private elements: HTMLElement[], private done: () => void) { super(app); }
	onOpen(): void {
		this.modalEl.addClass("tg-time-controls-modal"); this.setTitle(t("Recording and filters"));
		for (const element of this.elements) { if (!element.parentNode) continue; this.positions.push({ element, parent: element.parentNode, next: element.nextSibling }); this.contentEl.appendChild(element); }
		button(this.contentEl, t("Done"), "check", () => this.close());
	}
	onClose(): void {
		for (const { element, parent, next } of this.positions.reverse()) parent.insertBefore(element, next?.parentNode === parent ? next : null);
		this.positions = []; this.done();
	}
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
	private calendar: TimeCalendar;
	private tab: "calendar" | "analysis" = "calendar";
	private analysisPanel: HTMLElement;
	private tabButtons = new Map<string, HTMLButtonElement>();
	private rangeSelect: HTMLSelectElement;
	private fromInput: HTMLInputElement;
	private toInput: HTMLInputElement;
	private reportMinute = -1;
	private timerEl: HTMLElement;
	private analysisControls: HTMLElement;
	private moreButton: HTMLElement;
	private mobileRange: HTMLElement;
	private controlsModal?: MobileTimeControlsModal;

	constructor(private app: App, private store: TimeTrackingStore, parent: HTMLElement) {
		super(); Object.assign(this, loadAnalysisPreferences(app)); this.containerEl = parent.createDiv({ cls: "tg-time-page" });
	}
	onload(): void {
		const timer = this.containerEl.createEl("form", { cls: "tg-time-timer" });
		this.timerEl = timer;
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
		for (const [id, label] of [["calendar", "Time calendar"], ["analysis", "Time analysis"]] as const) {
			const tab = button(tabs, t(label), id === "calendar" ? "calendar-days" : "chart-no-axes-combined", () => this.activateTab(id));
			tab.querySelector("span:last-child")!.setText(t(id === "calendar" ? "Calendar" : "Analysis"));
			tab.setAttribute("role", "tab"); this.tabButtons.set(id, tab);
		}
		this.mobileRange = button(filters, t("Date range"), "calendar-days", () => this.openMobileControls(), "tg-time-mobile-range");
		button(filters, t("Recording and filters"), "sliders-horizontal", () => this.openMobileControls(), "tg-time-mobile-control");
		const analysisControls = this.analysisControls = filters.createDiv({ cls: "tg-time-analysis-controls" });
		const range = analysisControls.createEl("select", { attr: { "aria-label": t("Date range") } });
		for (const [value, label] of [["today", "Today"], ["week", "This week"], ["month", "This month"], ["all", "All time"], ["custom", "Custom date range"]]) range.createEl("option", { attr: { value }, text: t(label) });
		range.value = this.range; this.rangeSelect = range;
		const custom = analysisControls.createDiv({ cls: "tg-time-custom-range" }); custom.toggle(this.range === "custom");
		const from = this.fromInput = custom.createEl("input", { attr: { type: "date", "aria-label": t("From date") } }); from.value = this.from;
		const to = this.toInput = custom.createEl("input", { attr: { type: "date", "aria-label": t("To date") } }); to.value = this.to;
		this.registerDomEvent(range, "change", () => { this.range = range.value as TimeRange; custom.toggle(this.range === "custom"); this.rememberRange(); this.renderReport(); });
		for (const input of [from, to]) this.registerDomEvent(input, "change", () => { this.from = from.value; this.to = to.value; this.rememberRange(); this.renderReport(); });
		this.filterType = filters.createEl("select", { cls: "tg-time-category-filter", attr: { "aria-label": t("Filter by type") } });
		this.registerDomEvent(this.filterType, "change", () => { this.category = this.filterType.value; this.syncCalendar(); this.renderReport(); });
		button(filters, t("Add time entry"), "plus", () => new TimeEntryModal(this.app, this.store).open(), "tg-time-add-entry");
		const more = button(filters, t("Time entry actions"), "ellipsis", () => {
			const menu = new Menu();
			menu.addItem(item => item.setTitle(t("Export CSV")).setIcon("download").onClick(() => { void this.exportCsv(); }));
			menu.addItem(item => item.setTitle(t("Open data note")).setIcon("file-text").onClick(() => { void this.app.workspace.openLinkText(this.store.path, "", false); }));
			const bounds = more.getBoundingClientRect(); menu.showAtPosition({ x: bounds.left, y: bounds.bottom });
		});
		this.moreButton = more;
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
		this.activateTab("calendar");
		this.register(this.store.subscribe(() => this.render()));
		this.registerInterval(window.setInterval(() => {
			this.updateClock();
			if (this.reportMinute !== Math.floor(Date.now() / 60000)) { this.reportMinute = Math.floor(Date.now() / 60000); if (this.tab === "analysis") this.renderReport(false); }
			if (this.reportDay !== localDay(Date.now())) { this.reportDay = localDay(Date.now()); this.renderReport(); }
		}, 1000));
		this.render(); void this.store.refresh().catch(() => {});
	}
	setSearchQuery(query: string): void { if (this.globalQuery === query) return; this.globalQuery = query; if (this.reportEl) { this.syncCalendar(); this.renderReport(); } }
	private activateTab(tab: "calendar" | "analysis"): void {
		this.tab = tab; this.containerEl.dataset.timeTab = tab;
		this.calendar.containerEl.toggle(tab === "calendar"); this.analysisPanel.toggle(tab === "analysis");
		for (const [id, button] of this.tabButtons) { button.toggleClass("is-active", id === tab); button.setAttribute("aria-selected", String(id === tab)); }
		this.updateRangeLabel();
		if (tab === "analysis") this.renderReport();
	}
	private rememberRange(): void {
		if (this.range !== "custom" && !validAnalysisPreferences({ range: this.range, from: this.from, to: this.to })) { const previous = loadAnalysisPreferences(this.app); this.from = previous.from; this.to = previous.to; this.fromInput.value = this.from; this.toInput.value = this.to; }
		try { saveAnalysisPreferences(this.app, { range: this.range, from: this.from, to: this.to }); } catch { new Notice(t("Time display preferences could not be saved")); }
		this.updateRangeLabel();
	}
	private updateRangeLabel(): void {
		if (!this.mobileRange || !this.calendar) return;
		try {
			const [from, to] = this.selectedRange(), text = this.range === "all" && this.tab === "analysis" ? t("All time") : `${localDay(from).slice(5).replace("-", "/")}${localDay(from) !== localDay(to - 1) ? `–${localDay(to - 1).slice(5).replace("-", "/")}` : ""}`;
			this.mobileRange.querySelector("span:last-child")!.setText(text); this.mobileRange.title = text;
		} catch { this.mobileRange.querySelector("span:last-child")!.setText(t("Date range")); }
	}
	private openMobileControls(): void {
		if (this.controlsModal) return;
		const elements = [this.timerEl, ...(this.tab === "analysis" ? [this.analysisControls] : []), this.filterType, this.moreButton];
		const toolbar = this.calendar.containerEl.querySelector<HTMLElement>(".tg-time-calendar-toolbar");
		if (this.tab === "calendar" && toolbar) elements.push(toolbar);
		this.controlsModal = new MobileTimeControlsModal(this.app, elements, () => { this.controlsModal = undefined; this.updateRangeLabel(); }); this.controlsModal.open();
	}
	private syncCalendar(): void {
		if (!this.calendar) return;
		const state = this.store.snapshot, query = this.globalQuery.trim().toLocaleLowerCase();
		const matches = (entry: { type: string; description: string }) => matchesTimeCategory(entry.type, this.category) && (!query || `${entry.type} ${entry.description}`.toLocaleLowerCase().includes(query));
		this.calendar.setEntries(state.entries.filter(matches), state.active && matches(state.active) ? state.active : null, state.entries, state.active, !query && (!this.category || this.category === UNRECORDED_TIME), Object.fromEntries(state.types.map(type => [type, categoryColor(type, state.categories)])));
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
		const entriesSignature = JSON.stringify([state.entries, state.categories, active?.status, active?.start]);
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
	private renderReport(_resetLimit = true): void {
		if (this.tab !== "analysis") return;
		this.reportEl.empty();
		let report: ReturnType<TimeTrackingPage["analysis"]>;
		try { report = this.analysis(); }
		catch { this.reportEl.createDiv({ cls: "tg-time-empty", text: t("Choose a valid date range") }); return; }
		const summary = this.reportEl.createDiv({ cls: "tg-time-summary" });
		for (const [label, value] of [[t("Recorded time"), formatDuration(report.total)], [t("Recorded periods"), String(report.visible.length)], [t("Days recorded"), String(report.byDay.length)]]) {
			const card = summary.createDiv(); card.createSpan({ text: label }); card.createEl("strong", { text: value });
		}
		if (!this.category || this.category === UNRECORDED_TIME) { const card = summary.createDiv(); card.createSpan({ text: t("Unrecorded time") }); card.createEl("strong", { text: formatDuration(report.unrecorded) }); }
		const [from, to] = this.selectedRange(), categories = this.store.snapshot.categories || [];
		const totals: Array<[string, number]> = [...report.byType, ...(report.unrecorded ? [[UNRECORDED_TIME, report.unrecorded] as [string, number]] : [])];
		const gapEntries = report.gaps.map(([a, b]) => ({ id: `gap-${a}`, start: new Date(a).toISOString(), end: new Date(b).toISOString(), type: UNRECORDED_TIME, description: "" }));
		const category = this.category, query = this.globalQuery;
		renderTimeCharts(this.reportEl, totals, category === UNRECORDED_TIME ? gapEntries : report.visible.map(row => row.entry), categories, from, to, (type, day, includeChildren) => {
			const start = day ? Math.max(from, new Date(`${day}T00:00:00`).getTime()) : from;
			const next = day ? new Date(`${day}T00:00:00`) : null; next?.setDate(next.getDate() + 1);
			const end = Math.min(to, next?.getTime() ?? to);
			const name = type === undefined ? t("Time entries") : type === UNRECORDED_TIME ? t("Unrecorded time") : timeTypeLabel(type);
			new TimeRecordDetailsModal(this.app, this.store, `${name}${day ? ` · ${day}` : ""}`, () => {
				const state = this.store.snapshot;
				if (type === UNRECORDED_TIME || category === UNRECORDED_TIME) return unrecordedIntervals(state.entries, state.active, start, end).map(([a, b]) => ({ entry: { id: `gap-${a}`, start: new Date(a).toISOString(), end: new Date(b).toISOString(), type: UNRECORDED_TIME, description: "" }, duration: b - a }));
				return analyzeTime(state.entries.filter(entry => matchesTimeCategory(entry.type, category) && (type === undefined || (includeChildren && type ? matchesTimeCategory(entry.type, type) : entry.type === type))), start, end, "", query).visible;
			}).open();
		});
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
	onunload(): void { this.disposed = true; this.controlsModal?.close(); this.containerEl.remove(); }
}
