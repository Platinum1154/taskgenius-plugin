import type { HabitDefinition } from "./types";

/** Uses the original Task Genius numeric-value -> label format. */
export function readHabitMapping(raw: unknown): Record<string, string> {
 const mapping: Record<string, string> = {};
 if (!raw || typeof raw !== "object" || Array.isArray(raw)) return mapping;
 for (const [key, label] of Object.entries(raw)) {
  if (key.trim() && Number.isFinite(Number(key)) && typeof label === "string" && label.trim()) mapping[String(Number(key))] = label.trim();
 }
 return mapping;
}
export function hasMappingRecord(habit: HabitDefinition, key: string): boolean {
 return Object.prototype.hasOwnProperty.call(habit.records, key) && Number.isFinite(habit.records[key]);
}
export function mappingValueLabel(habit: HabitDefinition, key: string): string {
 if (!hasMappingRecord(habit, key)) return "";
 const value = habit.records[key];
 const label = habit.mapping?.[String(value)];
 return label ? `${label} (${value})` : String(value);
}
