import { Component, Menu, moment, setIcon } from "obsidian";
import { t } from "@/translations/helper";
import { calendarWeekNumber } from "@/utils/date/calendar-week";
import { ActiveTimeEntry, formatDuration, localDay, TimeEntry, typeColor, unrecordedIntervals, UNRECORDED_TIME } from "./model";
import { timeTypeLabel } from "./categories";
import { calendarDays, calendarEntryKey, calendarRange, dateAtMinute, layoutDayEntries, minuteOfDay, moveCalendarEntry, resizeCalendarEntry, TimeCalendarMode } from "./calendar-model";
import "./time-calendar.css";

interface CalendarCallbacks {
	onCreate: (start: Date, end: Date) => void;
	onEdit: (entry: TimeEntry) => void;
	onChange: (entry: TimeEntry, original: TimeEntry) => Promise<void>;
	onContinue: (entry: TimeEntry) => void;
	onDelete: (entry: TimeEntry) => void;
	onEditRunning: () => void;
}
type Point = { day: number; minute: number };
type Drag = { pointer: number; x: number; y: number; origin: Point; entry: TimeEntry | null; edge: "start" | "end" | null; moved: boolean; candidate: TimeEntry | null; createStart?: Date; createEnd?: Date };

export class TimeCalendar extends Component {
	public containerEl: HTMLElement;
	private anchor = new Date();
	private mode: TimeCalendarMode = "week";
	private hourHeight = 64;
	private days: Date[] = [];
	private entries: TimeEntry[] = [];
	private active: ActiveTimeEntry | null = null;
	private coverageEntries: TimeEntry[] = [];
	private coverageActive: ActiveTimeEntry | null = null;
	private showGaps = true;
	private colors: Record<string, string> = {};
	private entryMap = new Map<string, TimeEntry>();
	private blocks = new Map<string, HTMLElement>();
	private columns: HTMLElement[] = [];
	private totals: HTMLElement[] = [];
	private nowLines: HTMLElement[] = [];
	private scrollEl: HTMLElement;
	private frameEl: HTMLElement;
	private bodyEl: HTMLElement;
	private dateLabel: HTMLElement;
	private dateInput: HTMLInputElement;
	private modeButtons = new Map<TimeCalendarMode, HTMLButtonElement>();
	private drag: Drag | null = null;
	private tooltip: HTMLElement | null = null;
	private suppressClickUntil = 0;
	private lastMinute = -1;
	private signature = "";
	private disposed = false;
	private initialScrollDone = false;
	private autoScrollFrame: number | null = null;
	private lastPointer: PointerEvent | null = null;

	constructor(parent: HTMLElement, private callbacks: CalendarCallbacks) { super(); this.containerEl = parent.createDiv({ cls: "tg-time-calendar" }); this.mode = this.hostWindow.innerWidth <= 600 ? "day" : "week"; }
	private get hostWindow(): Window { return this.containerEl.ownerDocument.defaultView || window; }
	getRange(): [number, number] { return calendarRange(this.anchor, this.mode); }
	private control(parent: HTMLElement, label: string, icon: string | null, action: () => void): HTMLButtonElement {
		const el = parent.createEl("button", { attr: { type: "button", "aria-label": label, title: label } });
		if (icon) setIcon(el, icon); else el.setText(label);
		this.registerDomEvent(el, "click", action); return el;
	}
	onload(): void {
		const toolbar = this.containerEl.createDiv({ cls: "tg-time-calendar-toolbar" });
		const nav = toolbar.createDiv({ cls: "tg-time-calendar-nav" });
		this.control(nav, t("Previous period"), "chevron-left", () => this.navigate(-1));
		this.control(nav, t("Today"), null, () => { this.anchor = new Date(); this.renderGrid(); this.scrollToNow(); });
		this.control(nav, t("Next period"), "chevron-right", () => this.navigate(1));
		const period = toolbar.createDiv({ cls: "tg-time-calendar-period" });
		this.dateLabel = period.createSpan();
		this.dateInput = period.createEl("input", { attr: { type: "date", "aria-label": t("Choose calendar date") } });
		this.registerDomEvent(this.dateInput, "change", () => { if (this.dateInput.value) { this.anchor = new Date(`${this.dateInput.value}T12:00:00`); this.renderGrid(); } });
		const tools = toolbar.createDiv({ cls: "tg-time-calendar-tools" });
		this.control(tools, t("Scroll to current time"), "locate-fixed", () => this.scrollToNow());
		this.control(tools, t("Zoom out"), "zoom-out", () => this.zoom(-1));
		this.control(tools, t("Zoom in"), "zoom-in", () => this.zoom(1));
		for (const [mode, label] of [["day", "Day"], ["week", "Week"]] as const) this.modeButtons.set(mode, this.control(tools, t(label), null, () => this.setMode(mode)));
		this.scrollEl = this.containerEl.createDiv({ cls: "tg-time-calendar-scroll", attr: { "aria-label": t("Time calendar"), tabindex: "0" } });
		this.frameEl = this.scrollEl.createDiv({ cls: "tg-time-calendar-frame" });
		this.registerDomEvent(this.hostWindow, "pointermove", event => this.pointerMove(event));
		this.registerDomEvent(this.hostWindow, "pointerup", event => this.pointerUp(event));
		this.registerDomEvent(this.hostWindow, "pointercancel", () => this.cancelDrag());
		this.registerDomEvent(this.hostWindow, "blur", () => this.cancelDrag());
		this.registerDomEvent(this.hostWindow, "keydown", event => { if (event.key === "Escape" && this.drag) { event.preventDefault(); this.suppressClickUntil = Date.now() + 300; this.cancelDrag(); } });
		this.renderGrid();
	}
	private formatDate(date: Date, weekday = false): string {
		try { return new Intl.DateTimeFormat(moment.locale(), weekday ? { weekday: "short" } : { year: "numeric", month: "short", day: "numeric" }).format(date); }
		catch { return date.toLocaleDateString(); }
	}
	private navigate(direction: number): void { this.cancelDrag(); this.anchor.setDate(this.anchor.getDate() + direction * (this.mode === "week" ? 7 : 1)); this.renderGrid(); }
	private setMode(mode: TimeCalendarMode): void { this.cancelDrag(); this.mode = mode; this.renderGrid(); }
	private zoom(direction: number): void {
		const minute = this.scrollEl.scrollTop / this.hourHeight * 60;
		this.hourHeight = Math.max(40, Math.min(104, this.hourHeight + direction * 16));
		this.frameEl.style.setProperty("--time-hour-height", `${this.hourHeight}px`);
		this.renderEntries(); this.updateNow(); this.scrollEl.scrollTop = minute / 60 * this.hourHeight;
	}
	private scrollToNow(): void {
		if (!this.days.some(day => localDay(day) === localDay(Date.now()))) { this.anchor = new Date(); this.renderGrid(); }
		this.scrollEl.scrollTop = Math.max(0, (minuteOfDay(new Date()) / 60 - 1.5) * this.hourHeight);
	}
	private renderGrid(): void {
		if (!this.frameEl) return;
		this.cancelDrag(false);
		const scrollTop = this.scrollEl.scrollTop;
		this.days = calendarDays(this.anchor, this.mode);
		this.dateInput.value = localDay(this.anchor);
		const rangeLabel = this.mode === "day" ? this.formatDate(this.days[0]) : `${this.formatDate(this.days[0])} – ${this.formatDate(this.days[6])} · ${t("Week")} ${calendarWeekNumber(this.anchor)}`;
		this.dateLabel.setText(rangeLabel);
		for (const [mode, button] of this.modeButtons) { button.toggleClass("is-active", mode === this.mode); button.setAttribute("aria-pressed", String(mode === this.mode)); }
		this.containerEl.toggleClass("is-week", this.mode === "week");
		this.frameEl.style.setProperty("--time-days", String(this.days.length));
		this.frameEl.style.setProperty("--time-hour-height", `${this.hourHeight}px`);
		this.frameEl.empty(); this.columns = []; this.totals = []; this.nowLines = []; this.blocks.clear();
		const header = this.frameEl.createDiv({ cls: "tg-time-calendar-days" });
		header.createDiv({ cls: "tg-time-calendar-zone", text: `UTC${new Date().getTimezoneOffset() <= 0 ? "+" : "-"}${Math.floor(Math.abs(new Date().getTimezoneOffset()) / 60)}${Math.abs(new Date().getTimezoneOffset()) % 60 ? `:${String(Math.abs(new Date().getTimezoneOffset()) % 60).padStart(2, "0")}` : ""}` });
		for (const day of this.days) {
			const cell = header.createEl("button", { cls: "tg-time-calendar-day-heading", attr: { type: "button", title: this.formatDate(day), "aria-label": this.formatDate(day) } });
			cell.toggleClass("is-today", localDay(day) === localDay(Date.now()));
			cell.createSpan({ cls: "tg-time-calendar-weekday", text: this.formatDate(day, true) });
			cell.createEl("strong", { text: String(day.getDate()) });
			this.totals.push(cell.createSpan({ cls: "tg-time-calendar-total" }));
			cell.addEventListener("click", () => { this.anchor = new Date(day); this.setMode("day"); });
		}
		this.bodyEl = this.frameEl.createDiv({ cls: "tg-time-calendar-body" });
		const axis = this.bodyEl.createDiv({ cls: "tg-time-calendar-axis" });
		for (let hour = 0; hour < 24; hour++) { const tick = axis.createSpan({ text: `${String(hour).padStart(2, "0")}:00` }); tick.style.top = `calc(${hour} * var(--time-hour-height))`; }
		for (let index = 0; index < this.days.length; index++) {
			const column = this.bodyEl.createDiv({ cls: "tg-time-calendar-day", attr: { "data-day": localDay(this.days[index]), "aria-label": this.formatDate(this.days[index]) } });
			column.addEventListener("pointerdown", event => { if (event.target === column) this.pointerDown(event, null, null); });
			column.addEventListener("click", event => { if (event.target === column && Date.now() >= this.suppressClickUntil) this.createAtPoint(event.clientX, event.clientY); });
			const now = column.createDiv({ cls: "tg-time-calendar-now" }); now.createSpan(); this.nowLines.push(now);
			this.columns.push(column);
		}
		this.renderEntries(); this.updateNow();
		this.scrollEl.scrollTop = scrollTop;
		if (!this.initialScrollDone) {
			this.initialScrollDone = true;
			const frame = this.hostWindow.requestAnimationFrame(() => { if (!this.disposed) this.scrollEl.scrollTop = 8 * this.hourHeight; });
			this.register(() => this.hostWindow.cancelAnimationFrame(frame));
		}
	}
	setEntries(entries: TimeEntry[], active: ActiveTimeEntry | null, coverageEntries = entries, coverageActive = active, showGaps = true, colors: Record<string, string> = {}): void {
		const signature = JSON.stringify([entries, active, coverageEntries, coverageActive, showGaps, colors]);
		if (signature === this.signature) return;
		this.signature = signature; this.entries = entries; this.active = active;
		this.coverageEntries = coverageEntries; this.coverageActive = coverageActive; this.showGaps = showGaps; this.colors = colors;
		this.entryMap = new Map(entries.map(entry => [entry.id, entry]));
		if (this.scrollEl && !this.drag) this.renderEntries();
	}
	private allEntries(now = Date.now()): TimeEntry[] {
		return this.active?.status === "running" && this.active.start && now > Date.parse(this.active.start)
			? [...this.entries, { id: this.active.id, start: this.active.start, end: new Date(now).toISOString(), type: this.active.type, description: this.active.description }]
			: this.entries;
	}
	private renderEntries(): void {
		if (!this.columns.length || this.drag) return;
		const used = new Set<string>();
		for (let index = 0; index < this.days.length; index++) {
			this.columns[index].querySelectorAll(".tg-time-calendar-gap").forEach(element => element.remove());
			if (this.showGaps) {
				const end = new Date(this.days[index]); end.setDate(end.getDate() + 1);
				const gaps = unrecordedIntervals(this.coverageEntries, this.coverageActive, this.days[index].getTime(), end.getTime());
				const records = gaps.map(([start, end]) => ({ id: `gap-${start}`, start: new Date(start).toISOString(), end: new Date(end).toISOString(), type: UNRECORDED_TIME, description: "" }));
				for (const gap of layoutDayEntries(records, this.days[index])) {
					const block = this.columns[index].createDiv({ cls: "tg-time-calendar-gap", attr: { "aria-hidden": "true" } });
					block.style.top = `${gap.startMinute / 60 * this.hourHeight}px`; block.style.height = `${(gap.endMinute - gap.startMinute) / 60 * this.hourHeight}px`;
					if ((gap.endMinute - gap.startMinute) / 60 * this.hourHeight >= 26) block.createSpan({ text: `${t("Unrecorded time")} · ${formatDuration(gap.end - gap.start)}` });
				}
			}
			const segments = layoutDayEntries(this.allEntries(), this.days[index], Math.max(15, 36 / this.hourHeight * 60));
			const total = segments.filter(segment => segment.entry.id !== this.active?.id).reduce((sum, segment) => sum + segment.end - segment.start, 0);
			this.totals[index].setText(formatDuration(total));
			for (const segment of segments) {
				const key = calendarEntryKey(segment.entry, this.days[index]); used.add(key);
				let block = this.blocks.get(key);
				if (!block) {
					block = this.columns[index].createDiv({ cls: "tg-time-calendar-entry", attr: { tabindex: "0", role: "button", "data-entry-id": segment.entry.id } });
					block.createSpan({ cls: "tg-time-block-type" }); block.createSpan({ cls: "tg-time-block-description" }); block.createSpan({ cls: "tg-time-block-period" });
					for (const edge of ["start", "end"] as const) block.createDiv({ cls: `tg-time-resize tg-time-resize-${edge}`, attr: { "data-edge": edge, "aria-label": t(edge === "start" ? "Resize start time" : "Resize end time") } });
					block.addEventListener("pointerdown", event => {
						event.stopPropagation();
						const entry = this.entryMap.get(block!.dataset.entryId!); if (!entry) return;
						const edge = (event.target as HTMLElement).closest<HTMLElement>("[data-edge]")?.dataset.edge as "start" | "end" | undefined;
						this.pointerDown(event, entry, edge || null);
					});
					block.addEventListener("click", event => { event.stopPropagation(); if (Date.now() < this.suppressClickUntil) return; const entry = this.entryMap.get(block!.dataset.entryId!); if (entry) this.callbacks.onEdit(entry); else this.callbacks.onEditRunning(); });
					block.addEventListener("keydown", event => { const entry = this.entryMap.get(block!.dataset.entryId!); if (event.key === "Enter" || event.key === " ") { event.preventDefault(); entry ? this.callbacks.onEdit(entry) : this.callbacks.onEditRunning(); } });
					block.addEventListener("contextmenu", event => { event.preventDefault(); event.stopPropagation(); const entry = this.entryMap.get(block!.dataset.entryId!); if (entry) this.contextMenu(event, entry); });
					this.blocks.set(key, block);
				}
				const running = segment.entry.id === this.active?.id;
				block.toggleClass("is-running", running);
				block.toggleClass("is-short", (segment.endMinute - segment.startMinute) / 60 * this.hourHeight < 34);
				block.toggleClass("is-compact", (segment.endMinute - segment.startMinute) / 60 * this.hourHeight < 56);
				block.style.top = `${segment.startMinute / 60 * this.hourHeight}px`;
				block.style.height = `${Math.max(36, (segment.endMinute - segment.startMinute) / 60 * this.hourHeight)}px`;
				block.style.left = `calc(${segment.lane / segment.lanes * 100}% + 3px)`;
				block.style.width = `calc(${100 / segment.lanes}% - 6px)`;
				block.style.setProperty("--time-block-color", this.colors[segment.entry.type] || typeColor(segment.entry.type));
				const label = `${timeTypeLabel(segment.entry.type)} · ${segment.entry.description || t("No description")}`;
				const period = this.periodLabel(segment.entry);
				block.setAttribute("aria-label", `${label} · ${period}`); block.title = `${label}\n${period}${running ? `\n${t("Recording in progress")}` : ""}`;
				const type = block.querySelector<HTMLElement>(".tg-time-block-type")!;
				if (type.textContent !== timeTypeLabel(segment.entry.type)) type.setText(timeTypeLabel(segment.entry.type));
				const description = block.querySelector<HTMLElement>(".tg-time-block-description")!;
				if (description.textContent !== segment.entry.description) description.setText(segment.entry.description || t("No description"));
				const periodEl = block.querySelector<HTMLElement>(".tg-time-block-period")!;
				const clock = (timestamp: number) => { const date = new Date(timestamp); return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`; };
				const compactPeriod = `${clock(segment.start)} – ${segment.endMinute === 1440 ? "24:00" : clock(segment.end)}`;
				if (periodEl.textContent !== compactPeriod) periodEl.setText(compactPeriod);
				block.querySelector<HTMLElement>(".tg-time-resize-start")!.toggle(!running && segment.startsHere);
				block.querySelector<HTMLElement>(".tg-time-resize-end")!.toggle(!running && segment.endsHere);
			}
		}
		for (const [key, block] of this.blocks) if (!used.has(key)) { block.remove(); this.blocks.delete(key); }
	}
	updateNow(now = Date.now()): void {
		for (let index = 0; index < this.days.length; index++) {
			const line = this.nowLines[index]; line.toggle(localDay(this.days[index]) === localDay(now));
			line.style.top = `${minuteOfDay(new Date(now)) / 60 * this.hourHeight}px`;
		}
		if (this.lastMinute !== Math.floor(now / 60000)) { this.lastMinute = Math.floor(now / 60000); if (!this.drag) this.renderEntries(); }
	}
	private periodLabel(entry: TimeEntry): string {
		const format = (date: Date) => `${localDay(date)} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
		return `${format(new Date(entry.start))} – ${format(new Date(entry.end))}`;
	}
	private point(x: number, y: number): Point {
		const first = this.columns[0].getBoundingClientRect(), width = first.width || 1;
		return { day: Math.max(0, Math.min(this.days.length - 1, Math.floor((x - first.left) / width))), minute: Math.max(0, Math.min(1440, Math.round((y - first.top) / this.hourHeight * 60 / 15) * 15)) };
	}
	private createAtPoint(x: number, y: number): void { const point = this.point(x, y), start = dateAtMinute(this.days[point.day], Math.min(1410, point.minute)); this.callbacks.onCreate(start, new Date(start.getTime() + 30 * 60000)); }
	private pointerDown(event: PointerEvent, entry: TimeEntry | null, edge: "start" | "end" | null): void {
		if (event.button !== 0 || this.drag || event.pointerType === "touch" && !edge) return;
		event.preventDefault();
		this.drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, origin: this.point(event.clientX, event.clientY), entry, edge, moved: false, candidate: null };
		try { this.scrollEl.setPointerCapture(event.pointerId); } catch { /* Pointer capture may be unavailable in a detached view. */ }
	}
	private pointerMove(event: PointerEvent): void {
		const drag = this.drag; if (!drag || drag.pointer !== event.pointerId) return;
		this.lastPointer = event;
		if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return;
		event.preventDefault(); drag.moved = true;
		const bounds = this.scrollEl.getBoundingClientRect();
		const direction = event.clientY < bounds.top + 70 ? -1 : event.clientY > bounds.bottom - 36 ? 1 : 0;
		const previousScroll = this.scrollEl.scrollTop;
		if (direction) this.scrollEl.scrollTop += direction * 12;
		if (direction && this.scrollEl.scrollTop !== previousScroll && this.autoScrollFrame === null) this.autoScrollFrame = this.hostWindow.requestAnimationFrame(() => { this.autoScrollFrame = null; if (this.drag && this.lastPointer) this.pointerMove(this.lastPointer); });
		const point = this.point(event.clientX, event.clientY);
		if (drag.entry) {
			drag.candidate = drag.edge ? resizeCalendarEntry(drag.entry, drag.edge, dateAtMinute(this.days[point.day], point.minute)) : moveCalendarEntry(drag.entry, point.day - drag.origin.day, point.minute - drag.origin.minute);
		} else {
			const a = dateAtMinute(this.days[drag.origin.day], drag.origin.minute), b = dateAtMinute(this.days[point.day], point.minute);
			drag.createStart = a < b ? a : b; drag.createEnd = new Date(Math.max(a.getTime(), b.getTime(), drag.createStart.getTime() + 15 * 60000));
			drag.candidate = { id: "preview", type: t("New time entry"), description: "", start: drag.createStart.toISOString(), end: drag.createEnd.toISOString() };
		}
		this.preview(drag.candidate, event.clientX, event.clientY);
	}
	private preview(entry: TimeEntry, x: number, y: number): void {
		this.containerEl.querySelectorAll(".tg-time-drag-preview").forEach(el => el.remove());
		for (let index = 0; index < this.days.length; index++) for (const segment of layoutDayEntries([entry], this.days[index])) {
			const preview = this.columns[index].createDiv({ cls: "tg-time-drag-preview" });
			preview.style.top = `${segment.startMinute / 60 * this.hourHeight}px`; preview.style.height = `${Math.max(20, (segment.endMinute - segment.startMinute) / 60 * this.hourHeight)}px`;
		}
		this.tooltip ||= this.containerEl.ownerDocument.body.createDiv({ cls: "tg-time-drag-tooltip" });
		this.tooltip.setText(this.periodLabel(entry)); this.tooltip.style.left = `${Math.max(8, Math.min(x + 14, this.hostWindow.innerWidth - 280))}px`; this.tooltip.style.top = `${Math.max(8, Math.min(y + 14, this.hostWindow.innerHeight - 60))}px`;
	}
	private pointerUp(event: PointerEvent): void {
		const drag = this.drag; if (!drag || drag.pointer !== event.pointerId) return;
		this.suppressClickUntil = Date.now() + 300;
		this.cancelDrag();
		if (!drag.moved) { drag.entry ? this.callbacks.onEdit(drag.entry) : this.createAtPoint(event.clientX, event.clientY); return; }
		if (drag.entry && drag.candidate && (drag.candidate.start !== drag.entry.start || drag.candidate.end !== drag.entry.end)) void this.callbacks.onChange(drag.candidate, drag.entry);
		else if (!drag.entry && drag.createStart && drag.createEnd) this.callbacks.onCreate(drag.createStart, drag.createEnd);
	}
	private cancelDrag(render = true): void {
		const pointer = this.drag?.pointer; this.drag = null; this.lastPointer = null;
		if (this.autoScrollFrame !== null) this.hostWindow.cancelAnimationFrame(this.autoScrollFrame);
		this.autoScrollFrame = null;
		if (pointer !== undefined) { try { this.scrollEl.releasePointerCapture(pointer); } catch {} }
		this.containerEl.querySelectorAll(".tg-time-drag-preview").forEach(el => el.remove()); this.tooltip?.remove(); this.tooltip = null;
		if (render && !this.disposed) this.renderEntries();
	}
	private contextMenu(event: MouseEvent, entry: TimeEntry): void {
		const menu = new Menu();
		menu.addItem(item => item.setTitle(t("Edit time entry")).setIcon("pencil").onClick(() => this.callbacks.onEdit(entry)));
		menu.addItem(item => item.setTitle(t("Continue recording")).setIcon("play").onClick(() => this.callbacks.onContinue(entry)));
		menu.addSeparator(); menu.addItem(item => item.setTitle(t("Delete")).setIcon("trash-2").onClick(() => this.callbacks.onDelete(entry)));
		menu.showAtMouseEvent(event);
	}
	onunload(): void { this.disposed = true; this.cancelDrag(false); this.blocks.clear(); this.containerEl.remove(); }
}
