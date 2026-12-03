import { moment } from "obsidian";

/** Display-only mobile dates. Keep cross-year dates unambiguous. */
export function formatCompactDate(
	date: Date,
	weekday = false,
	reference = new Date(),
	locale = moment.locale()
): string {
	const options: Intl.DateTimeFormatOptions = {
		month: "short",
		day: "numeric",
		...(date.getFullYear() !== reference.getFullYear()
			? { year: "numeric" as const } : {}),
		...(weekday ? { weekday: "short" as const } : {}),
	};
	try {
		return new Intl.DateTimeFormat(locale, options).format(date);
	} catch {
		return new Intl.DateTimeFormat("en", options).format(date);
	}
}
