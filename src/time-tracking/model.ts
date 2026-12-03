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
	entries: TimeEntry[];
	active: ActiveTimeEntry | null;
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
	if (!entry || !text(entry.id) || !entry.id || !text(entry.type) || !entry.type.trim()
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
		if (!active || !text(active.id) || !active.id || !text(active.type) || !active.type.trim()
			|| !text(active.description) || !["running", "paused"].includes(active.status)
			|| (active.status === "running" ? !instant(active.start) : active.start !== null)
			|| ids.has(active.id)) throw new Error("Invalid active time entry");
	}
	return JSON.parse(JSON.stringify(state));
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
