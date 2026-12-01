import { Component, Notice } from "obsidian";
import type { HabitDefinition } from "../types";
import { hasMappingRecord } from "../mapping-habit";
import { t } from "../i18n";

/** Blank clears the record; numeric zero is an actual logged state. */
export function renderMappingControl(root: HTMLElement, owner: Component | null, habit: HabitDefinition, key: string, save: (value: number | null) => Promise<void>): HTMLSelectElement {
 const select = root.createEl("select", { cls: "tg-habit-mapping-select", attr: { "aria-label": t("Choose daily state") } });
 select.createEl("option", { value: "", text: t("Choose daily state") });
 for (const [value, label] of Object.entries(habit.mapping || {}).sort(([a], [b]) => Number(a) - Number(b))) select.createEl("option", { value, text: `${label} (${value})` });
 const recorded = hasMappingRecord(habit, key), previous = recorded ? String(habit.records[key]) : "";
 if (recorded && !Object.prototype.hasOwnProperty.call(habit.mapping || {}, previous)) select.createEl("option", { value: previous, text: t("Recorded value: {value}", { value: previous }) });
 select.value = previous;
 const change = async () => {
  select.disabled = true;
  try { await save(select.value === "" ? null : Number(select.value)); }
  catch (error) { select.value = previous; new Notice(String(error)); }
  finally { select.disabled = false; }
 };
 if (owner) owner.registerDomEvent(select, "change", change); else select.addEventListener("change", change);
 return select;
}
