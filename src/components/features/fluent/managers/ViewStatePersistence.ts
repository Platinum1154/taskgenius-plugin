import { App, Component } from "obsidian";
import type TaskProgressBarPlugin from "@/index";
import type { RootFilterState } from "@/components/features/task/filter/ViewTaskFilter";
import type { ViewMode } from "../components/FluentTopNavigation";

interface Snapshot {
	filters: any; selectedProject: string | undefined; advancedFilter: RootFilterState | null;
	liveFilterState: RootFilterState | null; viewMode: ViewMode; shouldClearSearch: boolean; activeViewId: string;
}

/** One interface, with independent persisted filters for each view. */
export class ViewStatePersistence extends Component {
	private initialized = false;
	constructor(private app: App, private plugin: TaskProgressBarPlugin, _legacyContext: () => string, private getViewId: () => string,
		private getState: () => { filters: any; selectedProject: string | undefined; searchQuery: string; viewMode: ViewMode },
		private getFilter: () => RootFilterState | null, private getLiveFilter: () => RootFilterState | null) { super(); }
	saveLayout(): void { this.saveFilterState(); }
	async applySettings(): Promise<void> { /* Settings are already global. */ }
	saveFilterState(): void {
		const id = this.getViewId(); if (!this.initialized || !id) return;
		const state = this.getState(), all = this.app.loadLocalStorage("task-genius-view-filters-v3") || {};
		all[id] = structuredClone({ ...all[id], filters: state.filters, advanced: this.getLiveFilter() || this.getFilter(), project: state.selectedProject, viewMode: state.viewMode });
		this.app.saveLocalStorage("task-genius-view-filters-v3", all); this.app.saveLocalStorage("task-genius-active-view", id);
	}
	restoreFilterState(): Snapshot {
		this.initialized = true;
		const id = this.app.loadLocalStorage("task-genius-active-view") || (this.plugin.settings as any).fluentActiveViewId || this.getViewId();
		const legacy = (this.plugin.settings as any).fluentFilterState?.[id];
		const saved = this.app.loadLocalStorage("task-genius-view-filters-v3")?.[id];
		return { filters: (saved ? saved.filters : legacy?.filters) || {}, selectedProject: saved ? saved.project : legacy?.selectedProject,
			advancedFilter: (saved ? saved.advanced : legacy?.advancedFilter) || null, liveFilterState: (saved ? saved.advanced : legacy?.advancedFilter) || null,
			viewMode: (saved ? saved.viewMode : legacy?.viewMode) || "list", shouldClearSearch: true, activeViewId: id };
	}
	syncFilterState(snapshot: Snapshot | null, handlers: {
		setLiveFilterState: (state: RootFilterState | null) => void; setCurrentFilterState: (state: RootFilterState | null) => void;
		setViewPreferences: (state: { filters: any; selectedProject: string | undefined; viewMode: ViewMode; clearSearch: boolean }) => void; onAfterSync?: (state: Snapshot) => void;
	}): void {
		if (!snapshot) return;
		handlers.setLiveFilterState(snapshot.liveFilterState); handlers.setCurrentFilterState(snapshot.advancedFilter);
		handlers.setViewPreferences({ filters: snapshot.filters, selectedProject: snapshot.selectedProject, viewMode: snapshot.viewMode, clearSearch: true }); handlers.onAfterSync?.(snapshot);
	}
	onunload(): void { this.saveLayout(); }
}
