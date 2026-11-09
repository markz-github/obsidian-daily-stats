import { App, TFile, Plugin, MarkdownView, debounce, Debouncer, WorkspaceLeaf, addIcon, PluginSettingTab, Setting, Notice, normalizePath } from 'obsidian';
import { VIEW_TYPE_STATS_TRACKER } from './constants';
import StatsTrackerView from './view';

interface WordCount {
	initial: number;
	current: number;
}

interface DailyStatsSettings {
	dayCounts: Record<string, number>;
	todaysWordCount: Record<string, WordCount>;
	saveIntervalSeconds: number;
	dataFilePath: string;
}

const DEFAULT_SETTINGS: DailyStatsSettings = {
	dayCounts: {},
	todaysWordCount: {},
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

	async onload() {
		await this.loadSettings();

		this.statusBarEl = this.addStatusBarItem();
		this.updateDate();
		if (this.settings.dayCounts.hasOwnProperty(this.today)) {
			this.updateCounts();
		} else {
			this.currentWordCount = 0;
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
		const curr = this.getWordCount(contents);
		if (this.settings.dayCounts.hasOwnProperty(this.today)) {
			if (this.settings.todaysWordCount.hasOwnProperty(filepath)) {//updating existing file
				this.settings.todaysWordCount[filepath].current = curr;
			} else {//created new file during session
				this.settings.todaysWordCount[filepath] = { initial: curr, current: curr };
			}
		} else {//new day, flush the cache
			this.settings.todaysWordCount = {};
			this.settings.todaysWordCount[filepath] = { initial: curr, current: curr };
		}
		this.updateCounts();
	}

	updateDate() {
		const d = new Date();
		this.today = d.getFullYear() + "/" + d.getMonth() + "/" + d.getDate();
	}

	updateCounts() {
		this.currentWordCount = Object.values(this.settings.todaysWordCount).map((wordCount) => Math.max(0, wordCount.current - wordCount.initial)).reduce((a, b) => a + b, 0);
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
			dayCounts: {}, todaysWordCount: {},
			saveIntervalSeconds: config.saveIntervalSeconds === undefined ? DEFAULT_SETTINGS.saveIntervalSeconds : config.saveIntervalSeconds,
			dataFilePath: config.dataFilePath || DEFAULT_SETTINGS.dataFilePath,
		};
		this.settings.saveIntervalSeconds = this.normalizeSaveIntervalSeconds(this.settings.saveIntervalSeconds);
		this.settings.dataFilePath = this.normalizeDataFilePath(this.settings.dataFilePath || '');
		if (this.settings.dataFilePath) {
			try {
				if (await this.app.vault.adapter.exists(this.settings.dataFilePath)) {
					const stats = this.parseStats(await this.app.vault.adapter.read(this.settings.dataFilePath));
					this.settings.dayCounts = stats.dayCounts;
					this.settings.todaysWordCount = stats.todaysWordCount;
				} else if (!hasConfig) {
					await this.writeStats(this.settings.dataFilePath);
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
			if (this.settings.dataFilePath) {
				await this.writeStats(this.settings.dataFilePath);
			}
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

	private parseStats(contents: string): Pick<DailyStatsSettings, 'dayCounts' | 'todaysWordCount'> {
		const stats = JSON.parse(contents);
		const isRecord = (value: any) => value && typeof value === 'object' && !Array.isArray(value);
		if (!isRecord(stats) || !isRecord(stats.dayCounts) || !isRecord(stats.todaysWordCount)
			|| !Object.values(stats.dayCounts).every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0)
			|| !Object.values(stats.todaysWordCount).every((value: any) => isRecord(value)
				&& typeof value.initial === 'number' && Number.isFinite(value.initial) && value.initial >= 0
				&& typeof value.current === 'number' && Number.isFinite(value.current) && value.current >= 0)) {
			throw new Error('The selected file does not contain valid Daily Stats data.');
		}
		return { dayCounts: stats.dayCounts, todaysWordCount: stats.todaysWordCount };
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
		await this.app.vault.adapter.write(path, JSON.stringify({
			dayCounts: this.settings.dayCounts,
			todaysWordCount: this.settings.todaysWordCount,
		}, null, 2));
	}

	async setDataFilePath(value: string) {
		const path = this.normalizeDataFilePath(value);
		await this.queueStorage(async () => {
			if (path === this.settings.dataFilePath) return;
			if (path) {
				if (await this.app.vault.adapter.exists(path)) {
					const stats = this.parseStats(await this.app.vault.adapter.read(path));
					if (JSON.stringify(stats) !== JSON.stringify({ dayCounts: this.settings.dayCounts, todaysWordCount: this.settings.todaysWordCount })) {
						throw new Error('The target already contains different stats. Choose a new filename to preserve both files.');
					}
				} else {
					await this.writeStats(path);
				}
			}
			await this.writeConfig({ ...this.settings, dataFilePath: path });
			this.settings.dataFilePath = path;
		});
	}

	async restoreDataFile(value: string) {
		const path = this.normalizeDataFilePath(value);
		await this.queueStorage(async () => {
			const stats = this.parseStats(await this.app.vault.adapter.read(path));
			await this.writeConfig({ ...this.settings, dataFilePath: path });
			// Preserve the object referenced by the tracker view.
			for (const day of Object.keys(this.settings.dayCounts)) delete this.settings.dayCounts[day];
			Object.assign(this.settings.dayCounts, stats.dayCounts);
			this.settings.todaysWordCount = stats.todaysWordCount;
			this.settings.dataFilePath = path;
			this.currentWordCount = this.settings.dayCounts[this.today] || 0;
		});
	}

	markDirty() {
		this.dirty = true;
	}

	async flushSettings() {
		if (!this.dirty) {
			return;
		}

		this.dirty = false;
		try {
			await this.saveSettings();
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
