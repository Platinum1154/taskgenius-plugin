export interface TimeEntry {
	id: string;
	start: string;
	end: string;
	type: string;
	description: string;
}

export interface ActiveTimeEntry {
	id: string;
	start: string | null;
	status: "running" | "paused";
	type: string;
	description: string;
}

export interface TimeTrackingState {
	version: 1;
	types: string[];
	categories?: TimeCategory[];
	entries: TimeEntry[];
	active: ActiveTimeEntry | null;
}

export interface TimeCategory { id: string; name: string; parentId: string | null; color?: string; }
export const UNRECORDED_TIME = "__tg_unrecorded__";
export const UNCATEGORIZED_TIME = "__tg_uncategorized__";

export function categoryPath(category: TimeCategory, categories: TimeCategory[]): string {
	const parent = categories.find(item => item.id === category.parentId);
	return parent ? `${parent.name} / ${category.name}` : category.name;
}
export function validateCategories(categories: TimeCategory[]): void {
	const ids = new Set<string>(), paths = new Set<string>();
	for (const category of categories) {
		if (!category || !text(category.id) || !category.id || ids.has(category.id) || !text(category.name) || !category.name.trim()
			|| (category.parentId !== null && !text(category.parentId))) throw new Error("Invalid time categories");
		ids.add(category.id);
		if (category.color !== undefined && !/^#[0-9a-f]{6}$/i.test(category.color)) throw new Error("Invalid category color");
	}
	for (const category of categories) {
		const parent = categories.find(item => item.id === category.parentId);
		if (category.parentId !== null && (!parent || parent.parentId !== null || parent.id === category.id)) throw new Error("Only two category levels are supported");
		const path = categoryPath(category, categories);
		if (paths.has(path) || [UNRECORDED_TIME, UNCATEGORIZED_TIME].includes(path)) throw new Error("A category with this name already exists");
		paths.add(path);
	}
}
export function matchesTimeCategory(type: string, filter: string): boolean {
	return !filter || (filter === UNCATEGORIZED_TIME ? !type : type === filter || type.startsWith(`${filter} / `));
}

export const TIME_TRACKING_KEY = "task-genius-time-tracker";
export const DEFAULT_TIME_FILE = "99_System/01_Data/Time tracking.md";

export function emptyTimeState(): TimeTrackingState {
	return { version: 1, types: [], entries: [], active: null };
}

function text(value: unknown): value is string { return typeof value === "string"; }
function instant(value: unknown): value is string {
	return text(value) && Number.isFinite(Date.parse(value));
}

export function validateTimeEntry(entry: TimeEntry): void {
	if (!entry || !text(entry.id) || !entry.id || !text(entry.type) || [UNRECORDED_TIME, UNCATEGORIZED_TIME].includes(entry.type)
		|| !text(entry.description) || !instant(entry.start) || !instant(entry.end)
		|| Date.parse(entry.end) <= Date.parse(entry.start)) {
		throw new Error("Invalid time entry");
	}
}

/** Reject malformed data rather than silently dropping records during a write. */
export function readTimeState(value: unknown): TimeTrackingState {
	if (!value || typeof value !== "object") throw new Error("Invalid time tracking file");
	const state = value as TimeTrackingState;
	if (state.version !== 1 || !Array.isArray(state.entries) || !Array.isArray(state.types)
		|| state.types.some(type => !text(type) || !type.trim())) throw new Error("Invalid time tracking file");
	const ids = new Set<string>();
	for (const entry of state.entries) {
		validateTimeEntry(entry);
		if (ids.has(entry.id)) throw new Error("Duplicate time entry ID");
		ids.add(entry.id);
	}
	if (state.active !== null) {
		const active = state.active;
		if (!active || !text(active.id) || !active.id || !text(active.type) || [UNRECORDED_TIME, UNCATEGORIZED_TIME].includes(active.type)
			|| !text(active.description) || !["running", "paused"].includes(active.status)
			|| (active.status === "running" ? !instant(active.start) : active.start !== null)
			|| ids.has(active.id)) throw new Error("Invalid active time entry");
	}
	const result: TimeTrackingState = JSON.parse(JSON.stringify(state));
	if (result.categories !== undefined && !Array.isArray(result.categories)) throw new Error("Invalid time categories");
	const categories = result.categories || [];
	validateCategories(categories);
	const known = new Set(categories.map(category => categoryPath(category, categories)));
	// Older notes keep their original labels. Deterministic IDs prevent two
	// devices from inventing different categories while reading the same note.
	for (const name of [...result.types, ...result.entries.map(entry => entry.type), ...(result.active ? [result.active.type] : [])]) {
		if (!name || known.has(name)) continue;
		let id = `legacy-${encodeURIComponent(name)}`;
		while (categories.some(category => category.id === id)) id += "-";
		categories.push({ id, name, parentId: null }); known.add(name);
	}
	result.categories = categories;
	validateCategories(categories);
	result.types = categories.map(category => categoryPath(category, categories));
	return result;
}

/** Unrecorded time is derived, never stored as fabricated records. Union
 * coverage excludes overlaps, future time and a currently running interval. */
export function unrecordedIntervals(entries: TimeEntry[], active: ActiveTimeEntry | null, from: number, to: number, now = Date.now()): Array<[number, number]> {
	if (!Number.isFinite(from)) {
		const starts = [...entries.map(entry => Date.parse(entry.start)), ...(active?.start ? [Date.parse(active.start)] : [])];
		const first = new Date(starts.reduce((earliest, start) => Math.min(earliest, start), now)); first.setHours(0, 0, 0, 0); from = first.getTime();
	}
	to = Math.min(to, now);
	if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) return [];
	const covered = entries.map(entry => [Date.parse(entry.start), Date.parse(entry.end)]);
	if (active?.status === "running" && active.start) covered.push([Date.parse(active.start), now]);
	const intervals = covered.map(([a, b]) => [Math.max(a, from), Math.min(b, to)]).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
	const gaps: Array<[number, number]> = []; let cursor = from;
	for (const [a, b] of intervals) { if (a > cursor) gaps.push([cursor, a]); cursor = Math.max(cursor, b); }
	if (cursor < to) gaps.push([cursor, to]);
	return gaps;
}

export function newTimeId(): string {
	return globalThis.crypto?.randomUUID?.() || `time-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function typeColor(type: string): string {
	const palette = ["#6c8cff", "#b780db", "#55ad96", "#d49b58", "#db7d8d", "#58a5bc", "#97a45f"];
	let hash = 0;
	for (const letter of type) hash = (Math.imul(hash, 31) + letter.codePointAt(0)!) | 0;
	return palette[(hash >>> 0) % palette.length];
}

/** Children inherit their parent's chosen color unless they have their own. */
export function categoryColor(type: string, categories: TimeCategory[] = []): string {
	if (type === UNRECORDED_TIME) return "#858b93";
	const category = categories.find(item => categoryPath(item, categories) === type);
	const parent = category && categories.find(item => item.id === category.parentId);
	return category?.color || parent?.color || typeColor(parent?.name || type);
}

export function dailyCategoryTotals(entries: TimeEntry[], from: number, to: number): Array<{ day: string; total: number; types: Array<[string, number]> }> {
	const days = new Map<string, Map<string, number>>();
	for (const entry of entries) {
		let cursor = Math.max(Date.parse(entry.start), from);
		const end = Math.min(Date.parse(entry.end), to);
		while (cursor < end) {
			const day = localDay(cursor), next = new Date(cursor); next.setHours(24, 0, 0, 0);
			const stop = Math.min(end, next.getTime());
			if (!days.has(day)) days.set(day, new Map());
			const types = days.get(day)!; types.set(entry.type, (types.get(entry.type) || 0) + stop - cursor); cursor = stop;
		}
	}
	return [...days].sort(([a], [b]) => a.localeCompare(b)).map(([day, types]) => ({ day, total: [...types.values()].reduce((a, b) => a + b, 0), types: [...types].sort(([a], [b]) => a.localeCompare(b)) }));
}

export function formatDuration(milliseconds: number, seconds = false): string {
	const total = Math.max(0, Math.floor(milliseconds / 1000));
	const hours = Math.floor(total / 3600), minutes = Math.floor(total / 60) % 60;
	return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}${seconds ? `:${String(total % 60).padStart(2, "0")}` : ""}`;
}

export function localDay(date: Date | number): string {
	const value = new Date(date);
	return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

export function localDateTime(value: string | number): string {
	const date = new Date(value);
	return `${localDay(date)}T${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export type TimeRange = "today" | "week" | "month" | "all" | "custom";
export function timeRange(range: TimeRange, now: number, from = "", to = ""): [number, number] {
	const date = new Date(now), start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
	let end = new Date(start); end.setDate(end.getDate() + 1);
	if (range === "week") {
		start.setDate(start.getDate() - (start.getDay() + 6) % 7);
		end = new Date(start); end.setDate(end.getDate() + 7);
	} else if (range === "month") {
		start.setDate(1); end = new Date(start.getFullYear(), start.getMonth() + 1, 1);
	} else if (range === "all") return [-Infinity, Infinity];
	else if (range === "custom") {
		const a = new Date(`${from}T00:00:00`), b = new Date(`${to}T00:00:00`);
		if (!Number.isFinite(a.getTime()) || !Number.isFinite(b.getTime()) || a > b) throw new Error("Invalid date range");
		b.setDate(b.getDate() + 1); return [a.getTime(), b.getTime()];
	}
	return [start.getTime(), end.getTime()];
}

/** Clip at range boundaries and split at local midnight, including DST days. */
export function analyzeTime(entries: TimeEntry[], from: number, to: number, type = "", query = "") {
	const byType = new Map<string, number>(), byDay = new Map<string, number>();
	const visible: Array<{ entry: TimeEntry; duration: number }> = [];
	const needle = query.trim().toLocaleLowerCase();
	let total = 0;
	for (const entry of entries) {
		if (type && entry.type !== type) continue;
		if (needle && !`${entry.type} ${entry.description}`.toLocaleLowerCase().includes(needle)) continue;
		let cursor = Math.max(Date.parse(entry.start), from);
		const end = Math.min(Date.parse(entry.end), to);
		if (end <= cursor) continue;
		const duration = end - cursor;
		total += duration; visible.push({ entry, duration });
		byType.set(entry.type, (byType.get(entry.type) || 0) + duration);
		while (cursor < end) {
			const day = localDay(cursor), next = new Date(cursor);
			next.setHours(24, 0, 0, 0);
			const stop = Math.min(end, next.getTime());
			byDay.set(day, (byDay.get(day) || 0) + stop - cursor);
			cursor = stop;
		}
	}
	visible.sort((a, b) => Date.parse(b.entry.start) - Date.parse(a.entry.start));
	return { total, visible, byType: [...byType].sort((a, b) => b[1] - a[1]), byDay: [...byDay].sort(([a], [b]) => a.localeCompare(b)) };
}

export function timeEntriesCsv(entries: TimeEntry[]): string {
	const cell = (value: string) => `"${value.replace(/"/g, '""')}"`;
	const rows = entries.map(entry => [entry.start, entry.end, entry.type, entry.description, String((Date.parse(entry.end) - Date.parse(entry.start)) / 60000)]);
	return "\uFEFF" + [["Start", "End", "Type", "Description", "Minutes"], ...rows].map(row => row.map(cell).join(",")).join("\r\n");
}
