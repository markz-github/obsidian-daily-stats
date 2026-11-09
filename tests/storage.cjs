const assert = require('assert').strict;
const fs = require('fs');
const vm = require('vm');
const ts = require('typescript');

// Exercise the plugin's storage against an in-memory vault, without Obsidian UI.
const compiled = ts.transpileModule(fs.readFileSync('src/main.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 },
}).outputText;
const exportsObject = {};
vm.runInNewContext(compiled, {
    exports: exportsObject,
    require(name) {
        if (name === 'obsidian') return {
            Plugin: class {}, PluginSettingTab: class {}, Notice: class {},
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
        }));
    }
    plugin.app = { vault: { configDir: '.obsidian', adapter: {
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
    return { plugin, files, saved: () => JSON.parse(files.get(configPath)) };
}

(async () => {
    const { plugin, files, saved } = await fixture();
    await plugin.setDataFilePath('Daily Stats\\archive\\data.json');
    assert.equal(saved().dataFilePath, 'Daily Stats/archive/data.json');
    assert.deepEqual(JSON.parse(files.get(saved().dataFilePath)), stats);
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
    assert.deepEqual(JSON.parse(fresh.files.get(defaultStatsPath)), { dayCounts: {}, todaysWordCount: {} });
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
    console.log('Storage checks passed: separate config, persistence, restart, recovery, conflicts, validation, failure handling, legacy file ignored.');
})().catch(error => { console.error(error); process.exitCode = 1; });
