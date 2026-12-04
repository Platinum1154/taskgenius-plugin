import type { App } from "obsidian";
import { WORKSPACE_SCOPED_KEYS } from "@/types/workspace";

/** Flatten configuration only. Task/project/habit/time notes are never read or
 * modified here. Keep a read-only recovery copy of the old configuration. */
export function retireTaskWorkspaces(settings: any, app?: App): void {
	const config = settings.workspaces;
	if (config?.byId && typeof config.byId === "object") {
		settings.retiredWorkspaceBackup ||= structuredClone(config);
		const activeId = config.activeWorkspaceId || config.defaultWorkspaceId;
		const active = config.byId[activeId] || config.byId[config.defaultWorkspaceId] || Object.values(config.byId)[0] as any;
		const overrides = active?.settings || {};
		const globalViews = settings.viewConfiguration || [];
		const defaults = config.byId[config.defaultWorkspaceId]?.settings || {};
		for (const key of WORKSPACE_SCOPED_KEYS) if (!["hiddenModules", "fluentFilterState", "fluentActiveViewId"].includes(key) && defaults[key] !== undefined) settings[key] = structuredClone(defaults[key]);
		if (active?.id !== config.defaultWorkspaceId) {
			for (const key of WORKSPACE_SCOPED_KEYS) if (!["hiddenModules", "fluentFilterState", "fluentActiveViewId"].includes(key) && overrides[key] !== undefined) settings[key] = structuredClone(overrides[key]);
		}
		const views = [...(settings.viewConfiguration || [])];
		const known = new Set(views.map((view: any) => view.id));
		for (const view of [...globalViews, ...Object.values(config.byId).flatMap((workspace: any) => workspace.settings?.viewConfiguration || [])]) {
			if (known.has(view.id)) continue; views.push(structuredClone(view)); known.add(view.id);
		}
		const hidden = new Set(overrides.hiddenModules?.views || []);
		settings.viewConfiguration = views.map(view => hidden.has(view.id) ? { ...view, visible: false } : view);
		const calendarHidden = new Set(overrides.hiddenModules?.calendarViews || []);
		if (Array.isArray(settings.customCalendarViews)) settings.customCalendarViews = settings.customCalendarViews.map((view: any) => calendarHidden.has(view.id) ? { ...view, enabled: false } : view);
		const inheritedFilters = Object.assign({}, ...Object.values(config.byId).map((workspace: any) => workspace.settings?.fluentFilterState || {}));
		settings.fluentFilterState = { ...inheritedFilters, ...settings.fluentFilterState, ...overrides.fluentFilterState };
		if (overrides.fluentActiveViewId) settings.fluentActiveViewId = overrides.fluentActiveViewId;
	}
	const previous = config || settings.retiredWorkspaceBackup;
	if (app && previous?.byId) {
		const activeId = previous.activeWorkspaceId || previous.defaultWorkspaceId;
		const target = app.loadLocalStorage("task-genius-view-filters-v3") || {};
		const old = app.loadLocalStorage("task-genius-view-filters-v2") || {};
		for (const [key, value] of Object.entries(old)) {
			const prefix = `${activeId}:`;
			if (!key.startsWith(prefix)) continue;
			const viewId = key.slice(prefix.length);
			if (!Object.prototype.hasOwnProperty.call(target, viewId)) target[viewId] = structuredClone(value);
		}
		app.saveLocalStorage("task-genius-view-filters-v3", target);
		app.saveLocalStorage("task-genius-fluent-current-workspace", null);
	}
	delete settings.workspaces;
	for (const display of [settings.fluentView, settings.viewManagement]) {
		if (!display) continue;
		delete display.workspaces;
		if (display.fluentConfig) { delete display.fluentConfig.enableWorkspaces; delete display.fluentConfig.defaultWorkspace; }
	}
}
