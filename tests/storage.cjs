const assert = require('assert').strict;
const fs = require('fs');
const vm = require('vm');
const ts = require('typescript');

// Exercise the plugin's storage against an in-memory vault, without Obsidian UI.
const compiled = ts.transpileModule(fs.readFileSync('src/main.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 },
}).outputText;
const exportsObject = {};
const clock = { now: new Date(2026, 11, 26, 12) };
vm.runInNewContext(compiled, {
    exports: exportsObject,
    console,
    Date: class extends Date {
        constructor(...args) {
            super(...(args.length ? args : [clock.now.getTime()]));
        }
    },
    window: { setInterval: () => 1, clearInterval: () => {} },
    require(name) {
        if (name === 'obsidian') return {
            Plugin: class {}, PluginSettingTab: class {}, Notice: class {},
            debounce: callback => callback, addIcon: () => {},
            normalizePath: path => path.replace(/\/+/g, '/').replace(/\/$/, ''),
        };
        if (name === './constants') return {};
        if (name === './view') return { default: class {} };
        throw new Error(`Unexpected import: ${name}`);
    },
});
const Plugin = exportsObject.default;
const copy = value => JSON.parse(JSON.stringify(value));
const stats = { dayCounts: { '2026/10/9': 42 }, todaysWordCount: { 'note.md': { initial: 10, current: 52 } } };
const configPath = '.obsidian/plugins/obsidian-daily-stats/config.json';
const defaultStatsPath = 'Daily Stats/daily-stats.json';

async function fixture(saved = stats, files = new Map(), initialize = true) {
    const plugin = new Plugin();
    plugin.manifest = { id: 'obsidian-daily-stats' };
    if (initialize) {
        const path = saved.dataFilePath || defaultStatsPath;
        files.set(configPath, JSON.stringify({ saveIntervalSeconds: 30, dataFilePath: path }));
        if (!files.has(path)) files.set(path, JSON.stringify({
            dayCounts: saved.dayCounts || {}, todaysWordCount: saved.todaysWordCount || {},
            todaysWordCountDate: saved.todaysWordCountDate,
        }));
    }
    const vaultEvents = new Map();
    plugin.app = { vault: {
        configDir: '.obsidian',
        on: (event, callback) => vaultEvents.set(event, callback),
        adapter: {
        exists: async path => files.has(path),
        read: async path => {
            if (!files.has(path)) throw new Error('File not found');
            return files.get(path);
        },
        write: async (path, contents) => { files.set(path, contents); },
        mkdir: async path => { files.set(path, null); },
    } } };
    plugin.loadData = async () => { throw new Error('Legacy data.json must not be read'); };
    plugin.saveData = async () => { throw new Error('Legacy data.json must not be written'); };
    await plugin.loadSettings();
    return { plugin, files, vaultEvents, saved: () => JSON.parse(files.get(configPath)) };
}

(async () => {
    const { plugin, files, saved } = await fixture();
    await plugin.setDataFilePath('Daily Stats\\archive\\data.json');
    assert.equal(saved().dataFilePath, 'Daily Stats/archive/data.json');
    assert.deepEqual(JSON.parse(files.get(saved().dataFilePath)), {
        ...stats, todaysWordCountDate: '2026/10/9',
    });
    assert(files.has('Daily Stats/archive'));

    plugin.settings.dayCounts['2026/10/9'] = 60;
    plugin.markDirty();
    await plugin.flushSettings();
    assert.equal(JSON.parse(files.get(saved().dataFilePath)).dayCounts['2026/10/9'], 60);
    const restarted = await fixture({ ...stats, dataFilePath: saved().dataFilePath }, files);
    assert.equal(restarted.plugin.settings.dayCounts['2026/10/9'], 60);

    files.set('conflict.json', JSON.stringify(stats));
    await assert.rejects(plugin.setDataFilePath('conflict.json'), /different stats/);
    assert.equal(plugin.settings.dataFilePath, 'Daily Stats/archive/data.json');
    assert.equal(files.get('conflict.json'), JSON.stringify(stats));

    for (const path of ['../escape.json', '/absolute.json', 'C:\\stats.json', '.obsidian/data.json', 'stats.txt']) {
        await assert.rejects(plugin.setDataFilePath(path));
    }
    const recovery = await fixture({});
    recovery.files.set('recovered.json', JSON.stringify(stats));
    const viewData = recovery.plugin.settings.dayCounts;
    await recovery.plugin.restoreDataFile('recovered.json');
    assert.equal(recovery.plugin.settings.dayCounts, viewData);
    assert.deepEqual(copy(viewData), stats.dayCounts);
    assert.equal(recovery.saved().dataFilePath, 'recovered.json');

    await assert.rejects(plugin.setDataFilePath(''), /different stats/);
    files.set(defaultStatsPath, files.get('Daily Stats/archive/data.json'));
    await plugin.setDataFilePath('');
    assert.equal(saved().dataFilePath, defaultStatsPath);
    assert(files.has('Daily Stats/archive/data.json'));
    assert.equal(JSON.parse(files.get(defaultStatsPath)).dayCounts['2026/10/9'], 60);
    assert.deepEqual(Object.keys(saved()).sort(), ['dataFilePath', 'saveIntervalSeconds']);

    const fresh = await fixture({}, new Map(), false);
    assert.equal(fresh.saved().dataFilePath, defaultStatsPath);
    assert.deepEqual(JSON.parse(fresh.files.get(defaultStatsPath)), {
        dayCounts: {}, todaysWordCount: {}, todaysWordCountDate: null,
    });
    const missing = new Map([[configPath, JSON.stringify({ dataFilePath: 'missing.json' })]]);
    await assert.rejects(fixture({}, missing, false), /missing/);
    assert(!missing.has('missing.json'));
    const corrupt = new Map([['broken.json', '{broken']]);
    await assert.rejects(fixture({ ...stats, dataFilePath: 'broken.json' }, corrupt));
    assert.equal(corrupt.get('broken.json'), '{broken');
    const invalid = new Map([['invalid.json', JSON.stringify({ dayCounts: { day: 'bad' }, todaysWordCount: {} })]]);
    await assert.rejects(fixture({ ...stats, dataFilePath: 'invalid.json' }, invalid), /valid Daily Stats/);

    const failure = await fixture();
    failure.plugin.app.vault.adapter.write = async () => { throw new Error('Disk full'); };
    await assert.rejects(failure.plugin.setDataFilePath('unwritable.json'), /Disk full/);
    assert.equal(failure.plugin.settings.dataFilePath, defaultStatsPath);
    failure.plugin.app.vault.adapter.write = async (path, contents) => { failure.files.set(path, contents); };
    await failure.plugin.saveSettings(); // A failed queued operation must not block later saves.
    const legacyPath = '.obsidian/plugins/obsidian-daily-stats/data.json';
    const legacyContents = JSON.stringify(stats);
    const legacy = await fixture({}, new Map([[legacyPath, legacyContents]]), false);
    assert.deepEqual(copy(legacy.plugin.settings.dayCounts), {});
    assert.equal(legacy.files.get(legacyPath), legacyContents);
    const today = '2026/11/26';
    const yesterday = '2026/11/25';
    const earlier = '2026/11/24';
    const syncing = await fixture({
        dayCounts: { [today]: 20, [yesterday]: 80 },
        todaysWordCount: { 'shared.md': { initial: 10, current: 30 } },
        todaysWordCountDate: today,
    });
    const active = syncing.plugin;
    active.app.workspace = { on() {}, getLeavesOfType: () => [], layoutReady: false };
    active.addStatusBarItem = active.registerView = active.addCommand = active.registerEvent =
        active.addSettingTab = active.registerInterval = active.register = () => {};
    await active.onload();
    const liveCounts = active.settings.dayCounts;
    active.updateWordCount('one two', 'local.md');
    active.updateWordCount('one two three four', 'local.md');
    syncing.files.set(defaultStatsPath, JSON.stringify({
        dayCounts: { [today]: 21, [yesterday]: 50, [earlier]: 12 },
        todaysWordCount: { 'shared.md': { initial: 5, current: 20 }, 'remote.md': { initial: 4, current: 10 } },
        todaysWordCountDate: today,
    }));
    syncing.vaultEvents.get('modify')({ path: defaultStatsPath });
    await active.storageQueue;
    assert.equal(active.settings.dayCounts, liveCounts);
    assert.deepEqual(copy(liveCounts), { [today]: 33, [yesterday]: 80, [earlier]: 12 });
    assert.equal(active.currentWordCount, 33);
    assert.deepEqual(copy(active.settings.todaysWordCount['shared.md']), { initial: 5, current: 30 });

    const adapter = active.app.vault.adapter;
    adapter.process = async (path, update) => {
        const updated = update(await adapter.read(path));
        await adapter.write(path, updated);
        return updated;
    };
    // A replacement that arrives before saving must also be merged without a vault event.
    syncing.files.set(defaultStatsPath, JSON.stringify({
        dayCounts: { [yesterday]: 85 },
        todaysWordCount: { 'past.md': { initial: 0, current: 99 } },
        todaysWordCountDate: yesterday,
    }));
    await active.flushSettings();
    let merged = JSON.parse(syncing.files.get(defaultStatsPath));
    assert.equal(merged.dayCounts[yesterday], 85);
    assert.equal(merged.dayCounts[today], 33);
    assert.equal(merged.todaysWordCountDate, today);
    assert(!merged.todaysWordCount['past.md']);

    // An external version missing its historical total falls back to its dated details.
    syncing.files.set(defaultStatsPath, JSON.stringify({
        dayCounts: {},
        todaysWordCount: { 'past.md': { initial: 1, current: 100 } },
        todaysWordCountDate: yesterday,
    }));
    await active.flushSettings();
    merged = JSON.parse(syncing.files.get(defaultStatsPath));
    assert.equal(merged.dayCounts[yesterday], 99);
    assert.equal(merged.dayCounts[today], 33);

    // Ignore self-generated events and formatting-only changes, preserving local deletions.
    active.updateWordCount('one', 'local.md');
    syncing.vaultEvents.get('modify')({ path: defaultStatsPath });
    await active.storageQueue;
    syncing.files.set(defaultStatsPath, JSON.stringify(merged));
    await active.flushSettings();
    assert.equal(JSON.parse(syncing.files.get(defaultStatsPath)).dayCounts[today], 31);

    syncing.files.set(defaultStatsPath, '{incomplete');
    active.updateWordCount('one two three', 'local.md');
    await assert.rejects(active.flushSettings(), { name: 'SyntaxError' });
    assert.equal(syncing.files.get(defaultStatsPath), '{incomplete');
    syncing.files.set(defaultStatsPath, JSON.stringify(merged));
    await active.flushSettings();
    assert.equal(active.settings.dayCounts[today], 33);

    const historical = await fixture({
        dayCounts: { [yesterday]: 5 },
        todaysWordCount: { 'old.md': { initial: 0, current: 200 } },
        todaysWordCountDate: yesterday,
    });
    historical.files.set(defaultStatsPath, JSON.stringify({
        dayCounts: { [earlier]: 17, [yesterday]: 4 },
        todaysWordCount: { 'old.md': { initial: 100, current: 102 } },
        todaysWordCountDate: earlier,
    }));
    await historical.plugin.flushSettings();
    assert.deepEqual(JSON.parse(historical.files.get(defaultStatsPath)), {
        dayCounts: { [earlier]: 17, [yesterday]: 5 },
        todaysWordCount: {},
        todaysWordCountDate: null,
    });

    clock.now = new Date(2026, 11, 27, 12);
    active.updateWordCount('one two three', 'shared.md');
    assert.equal(active.settings.dayCounts[today], 33);
    assert.equal(active.settings.dayCounts['2026/11/27'], 0);
    assert.deepEqual(copy(active.settings.todaysWordCount), { 'shared.md': { initial: 3, current: 3 } });
    await active.flushSettings();
    assert.equal(JSON.parse(syncing.files.get(defaultStatsPath)).todaysWordCountDate, '2026/11/27');

    console.log('Storage checks passed, including sync merges, date rollover, and invalid remote JSON.');
})().catch(error => { console.error(error); process.exitCode = 1; });
