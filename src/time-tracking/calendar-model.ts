import { localDay, TimeEntry } from "./model";

export type TimeCalendarMode = "day" | "week";
export interface CalendarSegment {
	entry: TimeEntry;
	start: number;
	end: number;
	startMinute: number;
	endMinute: number;
	lane: number;
	lanes: number;
	startsHere: boolean;
	endsHere: boolean;
}

export function calendarDays(anchor: Date, mode: TimeCalendarMode): Date[] {
	const first = new Date(anchor); first.setHours(0, 0, 0, 0);
	if (mode === "week") first.setDate(first.getDate() - (first.getDay() + 6) % 7);
	return Array.from({ length: mode === "day" ? 1 : 7 }, (_, index) => {
		const date = new Date(first); date.setDate(date.getDate() + index); return date;
	});
}

export function minuteOfDay(date: Date): number { return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60; }
export function dateAtMinute(day: Date, minute: number): Date {
	const date = new Date(day); date.setHours(0, minute, 0, 0); return date;
}

/** Split only for display; the stored record and exact timestamps stay intact. */
export function layoutDayEntries(entries: TimeEntry[], day: Date, minimumMinutes = 15): CalendarSegment[] {
	const start = new Date(day); start.setHours(0, 0, 0, 0);
	const end = new Date(start); end.setDate(end.getDate() + 1);
	const segments = entries.filter(entry => Date.parse(entry.end) > start.getTime() && Date.parse(entry.start) < end.getTime()).map(entry => {
		const a = Math.max(start.getTime(), Date.parse(entry.start)), b = Math.min(end.getTime(), Date.parse(entry.end));
		const from = minuteOfDay(new Date(a));
		// Repeated clock hours at a DST boundary still need a visible, positive block.
		const to = b === end.getTime() ? 1440 : Math.max(from + 1, minuteOfDay(new Date(b)));
		return { entry, start: a, end: b, startMinute: from, endMinute: to, lane: 0, lanes: 1, startsHere: a === Date.parse(entry.start), endsHere: b === Date.parse(entry.end) };
	}).sort((a, b) => a.startMinute - b.startMinute || b.endMinute - a.endMinute || a.entry.id.localeCompare(b.entry.id));
	let group: CalendarSegment[] = [], laneEnds: number[] = [], groupEnd = -1;
	const finish = () => { for (const segment of group) segment.lanes = laneEnds.length; group = []; laneEnds = []; groupEnd = -1; };
	for (const segment of segments) {
		if (segment.startMinute >= groupEnd) finish();
		const visibleEnd = Math.max(segment.endMinute, segment.startMinute + minimumMinutes);
		let lane = laneEnds.findIndex(end => end <= segment.startMinute);
		if (lane < 0) lane = laneEnds.length;
		laneEnds[lane] = visibleEnd; segment.lane = lane; group.push(segment); groupEnd = Math.max(groupEnd, visibleEnd);
	}
	finish(); return segments;
}

export function moveCalendarEntry(entry: TimeEntry, days: number, minutes: number): TimeEntry {
	const start = new Date(entry.start), duration = Date.parse(entry.end) - start.getTime();
	start.setDate(start.getDate() + days); start.setMinutes(start.getMinutes() + minutes);
	return { ...entry, start: start.toISOString(), end: new Date(start.getTime() + duration).toISOString() };
}

export function resizeCalendarEntry(entry: TimeEntry, edge: "start" | "end", target: Date): TimeEntry {
	return edge === "start"
		? { ...entry, start: new Date(Math.min(target.getTime(), Date.parse(entry.end) - 60000)).toISOString() }
		: { ...entry, end: new Date(Math.max(target.getTime(), Date.parse(entry.start) + 60000)).toISOString() };
}

export function calendarRange(anchor: Date, mode: TimeCalendarMode): [number, number] {
	const days = calendarDays(anchor, mode), end = new Date(days[days.length - 1]); end.setDate(end.getDate() + 1);
	return [days[0].getTime(), end.getTime()];
}

export function calendarEntryKey(entry: TimeEntry, day: Date): string { return `${localDay(day)}:${entry.id}`; }
