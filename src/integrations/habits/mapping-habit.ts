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


/** Existing notes get useful icons without rewriting their definitions or records. */
export function mappingIconForValue(habit: Pick<HabitDefinition, "mapping" | "mappingIcons">, value: number): string {
 const configured = habit.mappingIcons?.[String(value)];
 if (configured) return configured;
 const label = habit.mapping?.[String(value)]?.trim() || "";
 const emoji = label.match(/^\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic})*/u)?.[0];
 return emoji || (value < 0 ? "😟" : value === 0 ? "😐" : "😊");
}
export function mappingIconForDay(habit: HabitDefinition, key: string): string {
 return hasMappingRecord(habit, key) ? mappingIconForValue(habit, habit.records[key]) : "";
}
