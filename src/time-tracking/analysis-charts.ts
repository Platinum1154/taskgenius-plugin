import { t } from "@/translations/helper";
import { categoryColor, categoryPath, dailyCategoryTotals, formatDuration, TimeCategory, TimeEntry, UNRECORDED_TIME } from "./model";
import { timeTypeLabel } from "./categories";

type OpenDetails = (type?: string, day?: string, includeChildren?: boolean) => void;
const label = (type: string) => type === UNRECORDED_TIME ? t("Unrecorded time") : timeTypeLabel(type);
function clickable(element: Element, title: string, action: () => void): void {
	element.setAttribute("role", "button"); element.setAttribute("tabindex", "0"); element.setAttribute("aria-label", title);
	element.addEventListener("click", action);
	element.addEventListener("keydown", (event: Event) => { const key = event as KeyboardEvent; if (key.key === "Enter" || key.key === " ") { key.preventDefault(); action(); } });
}

/** The pie aggregates child records into their parent; detail bars stay exact. */
export function pieCategoryTotals(totals: Array<[string, number]>, categories: TimeCategory[]): Array<[string, number]> {
	const roots = new Map<string, number>();
	for (const [type, duration] of totals) {
		const category = categories.find(item => categoryPath(item, categories) === type);
		const parent = categories.find(item => item.id === category?.parentId);
		const root = parent?.name || type; roots.set(root, (roots.get(root) || 0) + duration);
	}
	return [...roots].filter(([, duration]) => duration > 0).sort((a, b) => b[1] - a[1]);
}

export function renderTimeCharts(parent: HTMLElement, totals: Array<[string, number]>, entries: TimeEntry[], categories: TimeCategory[], from: number, to: number, open: OpenDetails): void {
	const charts = parent.createDiv({ cls: "tg-time-charts" });
	const overview = charts.createDiv({ cls: "tg-time-overview" });
	const pie = overview.createDiv({ cls: "tg-time-chart tg-time-pie-card" }); pie.createEl("h3", { text: t("Time distribution") });
	const roots = pieCategoryTotals(totals, categories), total = totals.reduce((sum, [, duration]) => sum + duration, 0);
	if (roots.length) {
		const body = pie.createDiv({ cls: "tg-time-distribution-body" });
		const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg");
		svg.setAttribute("viewBox", "0 0 220 220"); svg.setAttribute("class", "tg-time-pie"); svg.setAttribute("role", "group"); svg.setAttribute("aria-label", t("Time distribution")); body.appendChild(svg);
		let angle = -Math.PI / 2;
		const legend = body.createDiv({ cls: "tg-time-pie-legend" });
		for (const [type, duration] of roots) {
			const end = angle + duration / total * Math.PI * 2, color = categoryColor(type, categories);
			const title = `${label(type)} · ${formatDuration(duration)} · ${Math.round(duration / total * 100)}%`;
			const slice = document.createElementNS(ns, roots.length === 1 ? "circle" : "path");
			if (roots.length === 1) { slice.setAttribute("cx", "110"); slice.setAttribute("cy", "110"); slice.setAttribute("r", "76"); slice.setAttribute("fill", "none"); slice.setAttribute("stroke", color); slice.setAttribute("stroke-width", "32"); }
			else { slice.setAttribute("d", `M${110 + Math.cos(angle) * 92} ${110 + Math.sin(angle) * 92} A92 92 0 ${end - angle > Math.PI ? 1 : 0} 1 ${110 + Math.cos(end) * 92} ${110 + Math.sin(end) * 92} L${110 + Math.cos(end) * 60} ${110 + Math.sin(end) * 60} A60 60 0 ${end - angle > Math.PI ? 1 : 0} 0 ${110 + Math.cos(angle) * 60} ${110 + Math.sin(angle) * 60} Z`); slice.setAttribute("fill", color); }
			slice.setAttribute("data-time-type", type); const tooltip = document.createElementNS(ns, "title"); tooltip.textContent = title; slice.appendChild(tooltip);
			clickable(slice, title, () => open(type, undefined, true)); svg.appendChild(slice); angle = end;
			const item = legend.createEl("button", { cls: "tg-time-pie-key", attr: { type: "button", title } });
			item.createSpan({ cls: "tg-time-color-swatch" }).style.backgroundColor = color; item.createSpan({ text: label(type) }); item.createEl("strong", { text: formatDuration(duration) }); item.addEventListener("click", () => open(type, undefined, true));
		}
		const center = document.createElementNS(ns, "text"); center.setAttribute("x", "110"); center.setAttribute("y", "112"); center.setAttribute("text-anchor", "middle"); center.setAttribute("class", "tg-time-ring-total"); center.textContent = formatDuration(total); svg.appendChild(center);
		const caption = document.createElementNS(ns, "text"); caption.setAttribute("x", "110"); caption.setAttribute("y", "134"); caption.setAttribute("text-anchor", "middle"); caption.setAttribute("class", "tg-time-ring-caption"); caption.textContent = t("Duration"); svg.appendChild(caption);
	} else pie.createDiv({ cls: "tg-time-empty", text: t("No time entries in this range") });
	const types = charts.createDiv({ cls: "tg-time-chart tg-time-types-card" }); types.createEl("h3", { text: t("Time by type") });
	const typeList = types.createDiv({ cls: "tg-time-type-list" });
	for (const [type, duration] of totals) {
		const row = typeList.createDiv({ cls: "tg-time-type-summary" });
		const title = `${label(type)} · ${formatDuration(duration)} · ${Math.round(duration / total * 100)}%`;
		clickable(row, title, () => open(type)); row.dataset.timeType = type;
		const heading = row.createDiv(); heading.createSpan({ text: label(type) }); heading.createSpan({ text: `${formatDuration(duration)} · ${Math.round(duration / total * 100)}%` });
		const bar = row.createDiv({ cls: "tg-time-bar-track" }).createDiv({ cls: "tg-time-bar" }); bar.style.width = `${duration / total * 100}%`; bar.style.backgroundColor = categoryColor(type, categories);
	}
	const days = overview.createDiv({ cls: "tg-time-chart tg-time-daily-card" }); days.createEl("h3", { text: t("Daily time") });
	const histogram = days.createDiv({ cls: "tg-time-histogram" }), breakdown = dailyCategoryTotals(entries, from, to);
	const max = Math.max(1, ...breakdown.map(day => day.total));
	if (!breakdown.length) days.createDiv({ cls: "tg-time-empty", text: t("No time entries in this range") });
	for (const { day, total, types } of breakdown) {
		const col = histogram.createDiv({ cls: "tg-time-day" }); col.createSpan({ cls: "tg-time-day-total", text: formatDuration(total) });
		const track = col.createDiv({ cls: "tg-time-day-track" }); const stack = track.createDiv({ cls: "tg-time-day-stack" }); stack.style.height = `${total / max * 100}%`;
		for (const [type, duration] of types) {
			const segment = stack.createDiv({ cls: "tg-time-day-segment" }); segment.style.height = `${duration / total * 100}%`; segment.style.backgroundColor = categoryColor(type, categories);
			segment.title = `${day} · ${label(type)} · ${formatDuration(duration)}`; segment.dataset.timeType = type; segment.dataset.timeDay = day;
			clickable(segment, segment.title, () => open(type, day));
		}
		const dayButton = col.createEl("button", { cls: "tg-time-day-label", text: day.slice(5), attr: { type: "button", "aria-label": day } }); dayButton.addEventListener("click", () => open(undefined, day));
	}
}
