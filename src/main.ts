import { App, TFile, Plugin, MarkdownView, debounce, Debouncer, WorkspaceLeaf, addIcon, PluginSettingTab, Setting, Notice, normalizePath } from 'obsidian';
import { VIEW_TYPE_STATS_TRACKER } from './constants';
import StatsTrackerView from './view';

interface WordCount {
	initial: number;
	current: number;
}

interface StatsData {
	dayCounts: Record<string, number>;
	todaysWordCount: Record<string, WordCount>;
	todaysWordCountDate: string | null;
}

interface DailyStatsSettings extends StatsData {
	saveIntervalSeconds: number;
	dataFilePath: string;
}

const DEFAULT_SETTINGS: DailyStatsSettings = {
	dayCounts: {},
	todaysWordCount: {},
	todaysWordCountDate: null,
	saveIntervalSeconds: 30,
	dataFilePath: 'Daily Stats/daily-stats.json',
}

export default class DailyStats extends Plugin {
	settings: DailyStatsSettings;
	statusBarEl: HTMLElement;
	currentWordCount: number;
	today: string;
	debouncedUpdate: Debouncer<[contents: string, filepath: string]>;

	private view: StatsTrackerView;
	private dirty: boolean = false;
	private saveIntervalId: number | null = null;
	private storageQueue: Promise<void> = Promise.resolve();
	private knownStatsContents: string | null = null;

	async onload() {
		await this.loadSettings();

		this.statusBarEl = this.addStatusBarItem();
		this.updateDate();
		this.currentWordCount = this.settings.dayCounts[this.today] || 0;
		if (this.settings.todaysWordCountDate === this.today
			&& this.currentWordCount !== this.sumWordCounts(this.settings.todaysWordCount)) {
			this.updateCounts();
		}

		this.debouncedUpdate = debounce((contents: string, filepath: string) => {
			this.updateWordCount(contents, filepath);
		}, 400, false);

		this.registerView(
			VIEW_TYPE_STATS_TRACKER,
			(leaf: WorkspaceLeaf) => (this.view = new StatsTrackerView(leaf, this.settings.dayCounts))
		);

		this.addCommand({
			id: "show-daily-stats-tracker-view",
			name: "Open tracker view",
			checkCallback: (checking: boolean) => {
				if (checking) {
					return (
						this.app.workspace.getLeavesOfType(VIEW_TYPE_STATS_TRACKER).length === 0
					);
				}
				this.initLeaf();
			},
		});

		this.registerEvent(
			this.app.workspace.on("quick-preview", this.onQuickPreview.bind(this))
		);

		this.registerEvent(
			this.app.workspace.on("quit", (tasks) => {
				tasks.addPromise(this.flushSettings());
			})
		);

		const checkStatsFile = (file: { path: string }) => {
			if (file.path === this.settings.dataFilePath) {
				this.queueStorage(() => this.checkForStatsChanges()).catch((error) => console.error(error));
			}
		};
		this.registerEvent(this.app.vault.on('modify', checkStatsFile));
		this.registerEvent(this.app.vault.on('create', checkStatsFile));
		this.registerEvent(this.app.vault.on('rename', checkStatsFile));

		this.addSettingTab(new DailyStatsSettingTab(this.app, this));

		this.registerInterval(
			window.setInterval(() => {
				this.statusBarEl.setText(this.currentWordCount + " words today ");
			}, 200)
		);

		addIcon("bar-graph", `<path fill="currentColor" stroke="currentColor" d="M122.88,105.98H9.59v-0.02c-2.65,0-5.05-1.08-6.78-2.81c-1.72-1.72-2.79-4.11-2.79-6.75H0V0h12.26v93.73h110.62V105.98 L122.88,105.98z M83.37,45.6h19.55c1.04,0,1.89,0.85,1.89,1.89v38.46c0,1.04-0.85,1.89-1.89,1.89H83.37 c-1.04,0-1.89-0.85-1.89-1.89V47.5C81.48,46.46,82.33,45.6,83.37,45.6L83.37,45.6z M25.36,22.07h19.55c1.04,0,1.89,0.85,1.89,1.89 v62c0,1.04-0.85,1.89-1.89,1.89H25.36c-1.04,0-1.89-0.85-1.89-1.89v-62C23.47,22.92,24.32,22.07,25.36,22.07L25.36,22.07 L25.36,22.07z M54.37,8.83h19.54c1.04,0,1.89,0.85,1.89,1.89v75.24c0,1.04-0.85,1.89-1.89,1.89H54.37c-1.04,0-1.89-0.85-1.89-1.89 V10.72C52.48,9.68,53.33,8.83,54.37,8.83L54.37,8.83z"/>`);
		this.registerInterval(window.setInterval(() => {
			this.updateDate();
		}, 1000));
		this.register(() => this.stopSaveTimer());
		this.startSaveTimer();

		if (this.app.workspace.layoutReady) {
			this.initLeaf();
		} else {
			this.registerEvent(
				this.app.workspace.on("layout-ready", this.initLeaf.bind(this))
			);
		}
	}

	onunload() {
		this.stopSaveTimer();
		this.flushSettings().catch((error) => console.error(error));
	}

	initLeaf(): void {
		if (this.app.workspace.getLeavesOfType(VIEW_TYPE_STATS_TRACKER).length) {
			return;
		}
		this.app.workspace.getRightLeaf(false).setViewState({
			type: VIEW_TYPE_STATS_TRACKER,
		});
	}

	onQuickPreview(file: TFile, contents: string) {
		if (this.app.workspace.getActiveViewOfType(MarkdownView)) {
			this.debouncedUpdate(contents, file.path);
		}
	}

	//Credit: better-word-count by Luke Leppan (https://github.com/lukeleppan/better-word-count)
	getWordCount(text: string) {
		let words: number = 0;

		const matches = text.match(
			/[a-zA-Z0-9_\u0392-\u03c9\u00c0-\u00ff\u0600-\u06ff]+|[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff\u3040-\u309f\uac00-\ud7af]+/gm
		);

		if (matches) {
			for (let i = 0; i < matches.length; i++) {
				if (matches[i].charCodeAt(0) > 19968) {
					words += matches[i].length;
				} else {
					words += 1;
				}
			}
		}

		return words;
	}

	updateWordCount(contents: string, filepath: string) {
		this.updateDate();
		const curr = this.getWordCount(contents);
		if (this.settings.todaysWordCountDate !== this.today) {
			this.settings.todaysWordCount = Object.create(null);
			this.settings.todaysWordCountDate = this.today;
		}
		const counts = this.settings.todaysWordCount;
		const previous = Object.prototype.hasOwnProperty.call(counts, filepath) ? counts[filepath] : undefined;
		counts[filepath] = { initial: previous ? previous.initial : curr, current: curr };
		this.updateCounts();
	}

	updateDate() {
		const d = new Date();
		const date = d.getFullYear() + "/" + d.getMonth() + "/" + d.getDate();
		if (date !== this.today) {
			this.today = date;
			this.currentWordCount = this.settings.dayCounts[date] || 0;
		}
	}

	updateCounts() {
		this.currentWordCount = this.sumWordCounts(this.settings.todaysWordCount);
		this.settings.dayCounts[this.today] = this.currentWordCount;
		this.markDirty();
	}

	async loadSettings() {
		const adapter = this.app.vault.adapter;
		const hasConfig = await adapter.exists(this.configFilePath);
		const config = hasConfig ? JSON.parse(await adapter.read(this.configFilePath)) : {};
		if (!config || typeof config !== 'object' || Array.isArray(config)
			|| (config.dataFilePath !== undefined && typeof config.dataFilePath !== 'string')) {
			throw new Error('Invalid Daily Stats config.json.');
		}
		this.settings = {
			dayCounts: {}, todaysWordCount: {}, todaysWordCountDate: null,
			saveIntervalSeconds: config.saveIntervalSeconds === undefined ? DEFAULT_SETTINGS.saveIntervalSeconds : config.saveIntervalSeconds,
			dataFilePath: config.dataFilePath || DEFAULT_SETTINGS.dataFilePath,
		};
		this.settings.saveIntervalSeconds = this.normalizeSaveIntervalSeconds(this.settings.saveIntervalSeconds);
		this.settings.dataFilePath = this.normalizeDataFilePath(this.settings.dataFilePath || '');
		if (this.settings.dataFilePath) {
			try {
				if (await this.app.vault.adapter.exists(this.settings.dataFilePath)) {
					const contents = await adapter.read(this.settings.dataFilePath);
					const stats = this.parseStats(contents);
					const previous = this.serializeStats(stats);
					this.replaceStats(stats);
					this.dirty = this.serializeStats(this.settings) !== previous;
					this.knownStatsContents = contents;
				} else if (!hasConfig) {
					this.knownStatsContents = await this.writeStats(this.settings.dataFilePath);
				} else {
					throw new Error('The configured stats file is missing.');
				}
			} catch (error) {
				new Notice('Daily Stats: could not load the stats file. Check its path and JSON contents before reloading.');
				throw error;
			}
		}
		if (!hasConfig) await this.writeConfig(this.settings);
	}

	private get configFilePath(): string {
		const folder = this.manifest.dir || `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
		return normalizePath(`${folder}/config.json`);
	}

	private async writeConfig(settings: Pick<DailyStatsSettings, 'saveIntervalSeconds' | 'dataFilePath'>) {
		await this.app.vault.adapter.write(this.configFilePath, JSON.stringify({
			saveIntervalSeconds: settings.saveIntervalSeconds,
			dataFilePath: settings.dataFilePath,
		}, null, 2));
	}

	async saveSettings() {
		await this.queueStorage(async () => {
			await this.flushStats();
			await this.writeConfig(this.settings);
		});
	}

	private queueStorage(operation: () => Promise<void>): Promise<void> {
		const result = this.storageQueue.then(operation);
		this.storageQueue = result.catch(() => {});
		return result;
	}

	private normalizeDataFilePath(value: string): string {
		const path = value.trim().replace(/\\/g, '/');
		if (!path) return DEFAULT_SETTINGS.dataFilePath;
		if (path.startsWith('/') || path.includes(':') || path.split('/').some(part => part === '..' || part === '.')) {
			throw new Error('Use a path relative to the vault, without . or .. segments.');
		}
		const normalized = normalizePath(path);
		if (!normalized.toLowerCase().endsWith('.json') || normalized === this.app.vault.configDir || normalized.startsWith(this.app.vault.configDir + '/')) {
			throw new Error('Choose a .json file outside the Obsidian configuration folder.');
		}
		return normalized;
	}

	private parseStats(contents: string): StatsData {
		const stats = JSON.parse(contents);
		const isRecord = (value: any) => value && typeof value === 'object' && !Array.isArray(value);
		if (!isRecord(stats) || !isRecord(stats.dayCounts) || !isRecord(stats.todaysWordCount)
			|| (stats.todaysWordCountDate !== undefined && stats.todaysWordCountDate !== null
				&& (typeof stats.todaysWordCountDate !== 'string' || !this.isStatsDate(stats.todaysWordCountDate)))
			|| !Object.values(stats.dayCounts).every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0)
			|| !Object.values(stats.todaysWordCount).every((value: any) => isRecord(value)
				&& typeof value.initial === 'number' && Number.isFinite(value.initial) && value.initial >= 0
				&& typeof value.current === 'number' && Number.isFinite(value.current) && value.current >= 0)) {
			throw new Error('The selected file does not contain valid Daily Stats data.');
		}
		const { dayCounts, todaysWordCount } = stats;
		let todaysWordCountDate = stats.todaysWordCountDate;
		if (todaysWordCountDate === undefined) {
			// Legacy files stored only the last active day's details.
			let latest: string | undefined;
			let latestTime = -Infinity;
			for (const date of Object.keys(dayCounts)) {
				if (!this.isStatsDate(date)) continue;
				const [year, month, day] = date.split('/').map(Number);
				const time = Date.UTC(year, month, day);
				if (time > latestTime) {
					latest = date;
					latestTime = time;
				}
			}
			todaysWordCountDate = latest && Object.keys(todaysWordCount).length
				&& dayCounts[latest] === this.sumWordCounts(todaysWordCount) ? latest : null;
		}
		return { dayCounts, todaysWordCount, todaysWordCountDate };
	}

	private isStatsDate(value: string): boolean {
		if (!/^\d{4}\/(0|[1-9]|1[01])\/([1-9]|[12]\d|3[01])$/.test(value)) return false;
		const [year, month, day] = value.split('/').map(Number);
		return day <= new Date(year, month + 1, 0).getDate();
	}

	private sumWordCounts(counts: Record<string, WordCount>): number {
		return Object.values(counts).reduce((total, count) => total + Math.max(0, count.current - count.initial), 0);
	}

	private addMissingDailyTotal(stats: StatsData) {
		const date = stats.todaysWordCountDate;
		if (date && !Object.prototype.hasOwnProperty.call(stats.dayCounts, date)) {
			stats.dayCounts[date] = this.sumWordCounts(stats.todaysWordCount);
		}
	}

	private replaceStats(stats: StatsData) {
		this.addMissingDailyTotal(stats);
		// The tracker view keeps a reference to this object.
		for (const day of Object.keys(this.settings.dayCounts)) delete this.settings.dayCounts[day];
		Object.assign(this.settings.dayCounts, stats.dayCounts);
		this.settings.todaysWordCount = stats.todaysWordCount;
		this.settings.todaysWordCountDate = stats.todaysWordCountDate;
		this.currentWordCount = this.settings.dayCounts[this.today] || 0;
	}

	private serializeStats(stats: StatsData): string {
		const dayCounts: StatsData['dayCounts'] = Object.create(null);
		for (const date of Object.keys(stats.dayCounts).sort()) {
			dayCounts[date] = stats.dayCounts[date];
		}
		const todaysWordCount: StatsData['todaysWordCount'] = Object.create(null);
		for (const path of Object.keys(stats.todaysWordCount).sort()) {
			const { initial, current } = stats.todaysWordCount[path];
			todaysWordCount[path] = { initial, current };
		}
		return JSON.stringify({ dayCounts, todaysWordCount, todaysWordCountDate: stats.todaysWordCountDate }, null, 2);
	}

	private mergeStats(remote: StatsData): StatsData {
		const dayCounts: StatsData['dayCounts'] = Object.create(null);
		const todaysWordCount: StatsData['todaysWordCount'] = Object.create(null);
		let todaysWordCountDate: string | null = null;
		for (const stats of [this.settings, remote]) {
			for (const date of Object.keys(stats.dayCounts)) {
				dayCounts[date] = Math.max(dayCounts[date] || 0, stats.dayCounts[date]);
			}
			const date = stats.todaysWordCountDate;
			if (date && date !== this.today && !Object.prototype.hasOwnProperty.call(stats.dayCounts, date)) {
				dayCounts[date] = Math.max(dayCounts[date] || 0, this.sumWordCounts(stats.todaysWordCount));
			}
			if (date === this.today) {
				todaysWordCountDate = this.today;
				for (const path of Object.keys(stats.todaysWordCount)) {
					const { initial, current } = stats.todaysWordCount[path];
					const previous = todaysWordCount[path];
					todaysWordCount[path] = previous ? {
						initial: Math.min(previous.initial, initial),
						current: Math.max(previous.current, current),
					} : { initial, current };
				}
			}
		}
		if (todaysWordCountDate) {
			dayCounts[todaysWordCountDate] = this.sumWordCounts(todaysWordCount);
		}
		return { dayCounts, todaysWordCount, todaysWordCountDate };
	}

	private reconcileStats(contents: string) {
		if (contents === this.knownStatsContents) return;
		this.updateDate();
		const remote = this.parseStats(contents);
		const remoteStats = this.serializeStats(remote);
		if (this.knownStatsContents !== null
			&& remoteStats === this.serializeStats(this.parseStats(this.knownStatsContents))) {
			this.knownStatsContents = contents;
			return;
		}
		const merged = this.mergeStats(remote);
		this.replaceStats(merged);
		this.dirty = this.serializeStats(merged) !== remoteStats;
		this.knownStatsContents = contents;
	}

	private async checkForStatsChanges() {
		const contents = await this.app.vault.adapter.read(this.settings.dataFilePath);
		this.reconcileStats(contents);
	}

	private async writeStats(path: string) {
		const parts = path.split('/');
		parts.pop();
		let folder = '';
		for (const part of parts) {
			folder = folder ? folder + '/' + part : part;
			if (!await this.app.vault.adapter.exists(folder)) {
				await this.app.vault.adapter.mkdir(folder);
			}
		}
		const contents = this.serializeStats(this.settings);
		await this.app.vault.adapter.write(path, contents);
		return contents;
	}

	async setDataFilePath(value: string) {
		const path = this.normalizeDataFilePath(value);
		await this.queueStorage(async () => {
			if (path === this.settings.dataFilePath) return;
			const adapter = this.app.vault.adapter;
			let contents: string;
			if (await adapter.exists(path)) {
				contents = await adapter.read(path);
				if (this.serializeStats(this.parseStats(contents)) !== this.serializeStats(this.settings)) {
					throw new Error('The target already contains different stats. Choose a new filename to preserve both files.');
				}
			} else {
				contents = await this.writeStats(path);
			}
			await this.writeConfig({ ...this.settings, dataFilePath: path });
			this.settings.dataFilePath = path;
			this.knownStatsContents = contents;
		});
	}

	async restoreDataFile(value: string) {
		const path = this.normalizeDataFilePath(value);
		await this.queueStorage(async () => {
			const contents = await this.app.vault.adapter.read(path);
			const stats = this.parseStats(contents);
			await this.writeConfig({ ...this.settings, dataFilePath: path });
			this.updateDate();
			const previous = this.serializeStats(stats);
			this.replaceStats(stats);
			this.settings.dataFilePath = path;
			this.knownStatsContents = contents;
			this.dirty = this.serializeStats(this.settings) !== previous;
		});
	}

	markDirty() {
		this.dirty = true;
	}

	async flushSettings() {
		await this.queueStorage(() => this.flushStats());
	}

	private async flushStats() {
		// Some sync clients replace the file without a vault event.
		if (!this.dirty) await this.checkForStatsChanges();
		if (!this.dirty) return;

		const adapter = this.app.vault.adapter;
		const path = this.settings.dataFilePath;
		const update = (contents: string) => {
			this.reconcileStats(contents);
			if (!this.dirty) return contents;
			const updated = this.serializeStats(this.settings);
			this.dirty = false;
			return updated;
		};
		try {
			if (typeof adapter.process === 'function') {
				this.knownStatsContents = await adapter.process(path, update);
			} else {
				const contents = await adapter.read(path);
				const updated = update(contents);
				if (updated !== contents) await adapter.write(path, updated);
				this.knownStatsContents = updated;
			}
		} catch (error) {
			this.dirty = true;
			throw error;
		}
	}

	startSaveTimer() {
		this.stopSaveTimer();
		this.saveIntervalId = window.setInterval(() => {
			this.flushSettings().catch((error) => console.error(error));
		}, this.settings.saveIntervalSeconds * 1000);
	}

	stopSaveTimer() {
		if (this.saveIntervalId !== null) {
			window.clearInterval(this.saveIntervalId);
			this.saveIntervalId = null;
		}
	}

	async setSaveIntervalSeconds(seconds: number) {
		this.settings.saveIntervalSeconds = this.normalizeSaveIntervalSeconds(seconds);
		await this.saveSettings();
		this.startSaveTimer();
	}

	normalizeSaveIntervalSeconds(seconds: number) {
		if (!Number.isFinite(seconds)) {
			return DEFAULT_SETTINGS.saveIntervalSeconds;
		}

		return Math.max(5, Math.floor(seconds));
	}
}

class DailyStatsSettingTab extends PluginSettingTab {
	plugin: DailyStats;

	constructor(app: App, plugin: DailyStats) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;

		containerEl.empty();

		let dataFilePath = this.plugin.settings.dataFilePath;
		new Setting(containerEl)
			.setName('Stats file location')
			.setDesc('Stats JSON path relative to the vault. Blank uses Daily Stats/daily-stats.json. Settings are stored in the plugin folder as config.json. Apply copies current stats and keeps the old file. Load existing replaces current stats with the selected file (for recovery).')
			.addText(text => text
				.setPlaceholder('Daily Stats/daily-stats.json')
				.setValue(dataFilePath)
				.onChange(value => { dataFilePath = value; }))
			.addButton(button => button.setButtonText('Apply').onClick(async () => {
				button.setDisabled(true);
				try {
					await this.plugin.setDataFilePath(dataFilePath);
					new Notice('Daily Stats: stats file location saved.');
				} catch (error) {
					new Notice('Daily Stats: ' + (error instanceof Error ? error.message : String(error)));
				} finally {
					button.setDisabled(false);
				}
			}))
			.addButton(button => button.setButtonText('Load existing').onClick(async () => {
				button.setDisabled(true);
				try {
					await this.plugin.restoreDataFile(dataFilePath);
					new Notice('Daily Stats: existing stats loaded.');
				} catch (error) {
					new Notice('Daily Stats: ' + (error instanceof Error ? error.message : String(error)));
				} finally {
					button.setDisabled(false);
				}
			}));

		new Setting(containerEl)
			.setName("Save interval")
			.setDesc("How often to write stats to disk, in seconds. Minimum: 5 seconds.")
			.addText((text) => text
				.setPlaceholder(String(DEFAULT_SETTINGS.saveIntervalSeconds))
				.setValue(String(this.plugin.settings.saveIntervalSeconds))
				.onChange(async (value) => {
					const seconds = Math.floor(Number(value));

					if (!Number.isFinite(seconds)) {
						return;
					}

					await this.plugin.setSaveIntervalSeconds(seconds);
				}));
	}
}
