import { App, Component, normalizePath, parseYaml, stringifyYaml, TFile } from "obsidian";
import { ActiveTimeEntry, categoryPath, DEFAULT_TIME_FILE, emptyTimeState, newTimeId, readTimeState, TIME_TRACKING_KEY, TimeCategory, TimeEntry, TimeTrackingState, validateCategories, validateTimeEntry } from "./model";

type Settings = { timeTracking?: { dataFile?: string } };
const sameEntry = (a: TimeEntry, b: TimeEntry) => ["id", "start", "end", "type", "description"].every(key => a[key as keyof TimeEntry] === b[key as keyof TimeEntry]);

/** Shared by every open view. Only actions write; the display tick never writes. */
export class TimeTrackingStore extends Component {
	private state = emptyTimeState();
	private queue: Promise<unknown> = Promise.resolve();
	private subscribers = new Set<() => void>();
	private reloadTimeout: number | null = null;
	private signature = "";
	private loaded = false;
	private disposed = false;
	public error: Error | null = null;

	constructor(private app: App, private settings: Settings) { super(); }
	get path(): string {
		const path = this.settings.timeTracking?.dataFile?.trim() || DEFAULT_TIME_FILE;
		if (/^(?:[a-z]:|[\\/])|(?:^|[\\/])\.\.(?:[\\/]|$)/i.test(path) || !path.toLowerCase().endsWith(".md")) throw new Error("Choose a Markdown file inside the vault");
		return normalizePath(path);
	}
	get snapshot(): TimeTrackingState { return readTimeState(this.state); }
	get active(): ActiveTimeEntry | null { return this.state.active ? { ...this.state.active } : null; }
	subscribe(callback: () => void): () => void { this.subscribers.add(callback); return () => this.subscribers.delete(callback); }
	private emit(): void {
		for (const callback of [...this.subscribers]) {
			try { callback(); } catch (error) { console.error("[Time tracking] View update failed", error); }
		}
	}

	onload(): void {
		const reload = (file: { path: string }) => {
			try { if (file.path !== this.path) return; } catch { return; }
			if (this.reloadTimeout !== null) window.clearTimeout(this.reloadTimeout);
			this.reloadTimeout = window.setTimeout(() => { this.reloadTimeout = null; void this.refresh().catch(() => {}); }, 180);
		};
		this.registerEvent(this.app.vault.on("modify", reload));
		this.registerEvent(this.app.vault.on("create", reload));
		this.registerEvent(this.app.vault.on("delete", reload));
		this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
			reload(file); if (oldPath === this.path) reload({ path: oldPath });
		}));
		this.registerDomEvent(window, "focus", () => { if (this.loaded) void this.refresh().catch(() => {}); });
	}

	private serial<T>(operation: () => Promise<T>): Promise<T> {
		const result = this.queue.then(operation);
		this.queue = result.catch(() => {});
		return result;
	}
	private accept(state: TimeTrackingState): void {
		const signature = JSON.stringify(state), changed = this.signature !== signature || this.error;
		this.state = state; this.signature = signature; this.error = null; this.loaded = true;
		if (changed && !this.disposed) this.emit();
	}
	private fail(error: unknown): never {
		this.error = error instanceof Error ? error : new Error(String(error));
		if (!this.disposed) this.emit();
		throw this.error;
	}

	async refresh(): Promise<void> {
		return this.serial(async () => {
			try {
				const file = this.app.vault.getAbstractFileByPath(this.path);
				if (!file) { this.accept(emptyTimeState()); return; }
				if (!(file instanceof TFile)) throw new Error("Invalid time tracking file");
				const text = await this.app.vault.read(file);
				const match = text.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
				if (!match) throw new Error("Invalid time tracking file");
				const frontmatter = parseYaml(match[1]);
				this.accept(readTimeState(frontmatter?.[TIME_TRACKING_KEY]));
			} catch (error) { this.fail(error); }
		});
	}

	private async ensureFile(): Promise<TFile> {
		const path = this.path, existing = this.app.vault.getAbstractFileByPath(path);
		if (existing) { if (existing instanceof TFile) return existing; throw new Error("Invalid time tracking file"); }
		const parts = path.split("/"); parts.pop();
		for (let i = 1; i <= parts.length; i++) {
			const folder = parts.slice(0, i).join("/");
			if (!this.app.vault.getAbstractFileByPath(folder)) {
				try { await this.app.vault.createFolder(folder); }
				catch (error) { if (!this.app.vault.getAbstractFileByPath(folder)) throw error; }
			}
		}
		try { return await this.app.vault.create(path, `---\n${stringifyYaml({ [TIME_TRACKING_KEY]: emptyTimeState() })}---\n\n# Time tracking\n`); }
		catch (error) {
			const raced = this.app.vault.getAbstractFileByPath(path);
			if (raced instanceof TFile) return raced;
			throw error;
		}
	}

	private mutate(change: (state: TimeTrackingState) => void): Promise<void> {
		return this.serial(async () => {
			try {
				const file = await this.ensureFile();
				let saved: TimeTrackingState | undefined;
				await this.app.fileManager.processFrontMatter(file, frontmatter => {
					const state = readTimeState(frontmatter[TIME_TRACKING_KEY]);
					change(state);
					saved = readTimeState(state);
					frontmatter[TIME_TRACKING_KEY] = saved;
				});
				if (!saved) throw new Error("Time entry was not saved");
				this.accept(saved);
			} catch (error) { throw error; }
		});
	}

	start(type: string, description: string, now = Date.now(), requireExistingCategory = false): Promise<void> {
		return this.mutate(state => {
			if (state.active) throw new Error("Stop the current timer first");
			if (requireExistingCategory && type && !state.types.includes(type.trim())) throw new Error("Choose an existing destination category");
			if (type.trim() && !state.types.includes(type.trim())) state.types.push(type.trim());
			state.active = { id: newTimeId(), start: new Date(now).toISOString(), status: "running", type: type.trim(), description: description.trim() };
		});
	}

	/** ID guards prevent a stale window or device from stopping another interval. */
	finish(id: string, action: "pause" | "stop", now = Date.now(), fields?: { type: string; description: string }): Promise<void> {
		return this.mutate(state => {
			const active = state.active;
			if (!active || active.id !== id) throw new Error("The timer changed. Please try again");
			if (fields) {
				if (fields.type.trim() && !state.types.includes(fields.type.trim())) throw new Error("Choose an existing destination category");
				active.type = fields.type.trim(); active.description = fields.description.trim();
			}
			if (active.type && !state.types.includes(active.type)) state.types.push(active.type);
			if (active.status === "running") {
				const entry: TimeEntry = { id: active.id, start: active.start!, end: new Date(now).toISOString(), type: active.type, description: active.description };
				validateTimeEntry(entry); state.entries.push(entry);
			}
			state.active = action === "pause" ? { ...active, id: newTimeId(), start: null, status: "paused" } : null;
		});
	}
	resume(id: string, now = Date.now()): Promise<void> {
		return this.mutate(state => {
			if (!state.active || state.active.id !== id || state.active.status !== "paused") throw new Error("The timer changed. Please try again");
			state.active.status = "running"; state.active.start = new Date(now).toISOString();
		});
	}
	updateActive(id: string, fields: { type: string; description: string }): Promise<void> {
		return this.mutate(state => {
			if (!state.active || state.active.id !== id) throw new Error("The timer changed. Please try again");
			if (fields.type.trim() && !state.types.includes(fields.type.trim())) throw new Error("Choose an existing destination category");
			Object.assign(state.active, { type: fields.type.trim(), description: fields.description.trim() });
			if (fields.type.trim() && !state.types.includes(fields.type.trim())) state.types.push(fields.type.trim());
		});
	}
	saveEntry(entry: TimeEntry, expected?: TimeEntry, requireExistingCategory = false): Promise<void> {
		validateTimeEntry(entry);
		return this.mutate(state => {
			if (requireExistingCategory && entry.type && !state.types.includes(entry.type)) throw new Error("Choose an existing destination category");
			const index = state.entries.findIndex(row => row.id === entry.id);
			if (expected) {
				if (index < 0 || !sameEntry(state.entries[index], expected)) throw new Error("The record changed. Reopen it before editing");
				state.entries[index] = { ...state.entries[index], ...entry };
			} else {
				if (index >= 0 || state.active?.id === entry.id) throw new Error("Duplicate time entry ID");
				state.entries.push({ ...entry });
			}
			if (entry.type && !state.types.includes(entry.type)) state.types.push(entry.type);
		});
	}
	deleteEntry(expected: TimeEntry): Promise<void> {
		return this.mutate(state => {
			const index = state.entries.findIndex(entry => entry.id === expected.id);
			if (index < 0 || !sameEntry(state.entries[index], expected)) throw new Error("The record changed. Reopen it before editing");
			state.entries.splice(index, 1);
		});
	}

	private checkCatalog(state: TimeTrackingState, expected: TimeCategory[]): TimeCategory[] {
		const categories = state.categories || [];
		if (JSON.stringify(categories) !== JSON.stringify(expected)) throw new Error("Categories changed. Reopen this action");
		return categories;
	}
	moveCategory(id: string, direction: "up" | "down", expected: TimeCategory[]): Promise<void> {
		return this.mutate(state => {
			const previous = this.checkCatalog(state, expected), item = previous.find(category => category.id === id);
			if (!item) throw new Error("Categories changed. Reopen this action");
			const peers = previous.filter(category => category.parentId === item.parentId), index = peers.findIndex(category => category.id === id), target = index + (direction === "up" ? -1 : 1);
			if (target < 0 || target >= peers.length) return;
			[peers[index], peers[target]] = [peers[target], peers[index]];
			const roots = item.parentId === null ? peers : previous.filter(category => category.parentId === null);
			state.categories = roots.flatMap(root => [root, ...(item.parentId === root.id ? peers : previous.filter(category => category.parentId === root.id))]);
			state.types = state.categories.map(category => categoryPath(category, state.categories!));
		});
	}
	saveCategory(category: TimeCategory, expected: TimeCategory[]): Promise<void> {
		return this.mutate(state => {
			const previous = this.checkCatalog(state, expected);
			if (!category.name.trim() || category.name.includes(" / ")) throw new Error("Enter a category name without the hierarchy separator");
			const next = previous.map(item => ({ ...item }));
			const index = next.findIndex(item => item.id === category.id);
			if (index < 0) next.push({ ...category, name: category.name.trim() }); else next[index] = { ...category, name: category.name.trim() };
			validateCategories(next);
			const paths = new Map(previous.map(item => [categoryPath(item, previous), categoryPath(next.find(row => row.id === item.id)!, next)]));
			for (const entry of state.entries) entry.type = paths.get(entry.type) ?? entry.type;
			if (state.active) state.active.type = paths.get(state.active.type) ?? state.active.type;
			state.categories = next; state.types = next.map(item => categoryPath(item, next));
		});
	}
	removeCategory(id: string, target: string, expected: TimeCategory[]): Promise<void> {
		return this.mutate(state => {
			const previous = this.checkCatalog(state, expected);
			if (!previous.some(item => item.id === id)) throw new Error("Categories changed. Reopen this action");
			const removed = previous.filter(item => item.id === id || item.parentId === id);
			const paths = new Set(removed.map(item => categoryPath(item, previous)));
			const next = previous.filter(item => !removed.includes(item));
			if (target && !next.some(item => categoryPath(item, next) === target)) throw new Error("Choose an existing destination category");
			for (const entry of state.entries) if (paths.has(entry.type)) entry.type = target;
			if (state.active && paths.has(state.active.type)) state.active.type = target;
			state.categories = next; state.types = next.map(item => categoryPath(item, next));
		});
	}
	/** Validate the entire selection against the current note before one atomic
	 * frontmatter write. A sync conflict cannot leave half a batch moved. */
	reclassifyEntries(expected: TimeEntry[], target: string): Promise<void> {
		return this.mutate(state => {
			if (target && !state.types.includes(target)) throw new Error("Choose an existing destination category");
			const ids = new Set<string>();
			for (const entry of expected) {
				if (ids.has(entry.id) || !state.entries.some(current => current.id === entry.id && sameEntry(current, entry))) throw new Error("The record changed. Reopen it before editing");
				ids.add(entry.id);
			}
			for (const entry of state.entries) if (ids.has(entry.id)) entry.type = target;
		});
	}
	/** Move the existing note along with its records; never point at an unrelated file. */
	relocate(dataFile: string, saveSettings: () => Promise<void>): Promise<void> {
		return this.serial(async () => {
			const oldConfig = this.settings.timeTracking;
			const oldPath = this.path;
			const candidate = new TimeTrackingStore(this.app, { timeTracking: { dataFile } }).path;
			if (candidate === oldPath) return;
			if (this.app.vault.getAbstractFileByPath(candidate)) throw new Error("The destination already exists");
			const original = this.app.vault.getAbstractFileByPath(oldPath);
			const parts = candidate.split("/"); parts.pop();
			for (let i = 1; i <= parts.length; i++) {
				const folder = parts.slice(0, i).join("/");
				if (!this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
			}
			if (original && !(original instanceof TFile)) throw new Error("Invalid time tracking file");
			let moved = false;
			try {
				if (original instanceof TFile) { await this.app.fileManager.renameFile(original, candidate); moved = true; }
				this.settings.timeTracking = { dataFile: candidate };
				await saveSettings();
			} catch (failure) {
				this.settings.timeTracking = oldConfig;
				if (moved && original instanceof TFile) await this.app.fileManager.renameFile(original, oldPath);
				throw failure;
			}
			this.emit();
		});
	}
	onunload(): void {
		this.disposed = true;
		if (this.reloadTimeout !== null) window.clearTimeout(this.reloadTimeout);
		this.subscribers.clear();
	}
}
