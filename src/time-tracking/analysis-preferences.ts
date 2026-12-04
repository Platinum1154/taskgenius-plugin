import type { App } from "obsidian";
import { localDay, TimeRange } from "./model";

const KEY = "task-genius-time-analysis-range:v1";
export interface AnalysisPreferences { range: TimeRange; from: string; to: string; }
export function validAnalysisPreferences(value: unknown): value is AnalysisPreferences {
	const data = value as AnalysisPreferences;
	const date = (input: unknown) => typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input) && Number.isFinite(Date.parse(`${input}T12:00:00`)) && localDay(new Date(`${input}T12:00:00`)) === input;
	return !!data && ["today", "week", "month", "all", "custom"].includes(data.range) && date(data.from) && date(data.to) && data.from <= data.to;
}
export function loadAnalysisPreferences(app: App): AnalysisPreferences {
	try { const value = app.loadLocalStorage?.(KEY); if (validAnalysisPreferences(value)) return { range: value.range, from: value.from, to: value.to }; } catch { /* The analysis stays available when local preferences cannot be read. */ }
	return { range: "week", from: localDay(Date.now()), to: localDay(Date.now()) };
}
export function saveAnalysisPreferences(app: App, value: AnalysisPreferences): void {
	if (validAnalysisPreferences(value)) app.saveLocalStorage?.(KEY, { ...value });
}
