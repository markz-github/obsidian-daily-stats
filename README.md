## Obsidian Daily Stats

This is a daily word count plugin for Obsidian (https://obsidian.md). You can see today's word count in the bottom right corner of your screen, and also see the historical logs in a right panel view akin to Github's contribution graph.

This plugin was inspired by liamcain's [Calender](https://github.com/liamcain/obsidian-calendar-plugin) and lukeleppan's [Better Word Count](https://github.com/lukeleppan/better-word-count).

![Example](./images/example-graph.png)

### Counting logic

See [字数统计逻辑](./docs/word-count-logic.md) for the calculation formula,
single-note and multi-note examples, and the purpose of `todaysWordCount`.

### Stats storage

In **Settings → Daily Stats → Stats file location**, enter a JSON path relative to
your vault, such as `Daily Stats/daily-stats.json`, then click **Apply**. Missing folders
are created automatically. Existing statistics are copied to the selected file;
the previous file is kept. Absolute paths and paths inside the Obsidian
configuration folder are not supported. Leave the field blank and click **Apply**
to use the default statistics path, `Daily Stats/daily-stats.json`.

Use distinct names for the two files:

- `config.json`: stored in the plugin installation folder (normally
  `.obsidian/plugins/obsidian-daily-stats/config.json`), containing only the save
  interval and `dataFilePath`.
- `daily-stats.json`: the suggested name for your custom statistics file,
  containing daily totals and per-note word counts. You can choose another name.

The configuration file contains no statistics or statistics backup. The old
plugin `data.json` is neither read nor written; no automatic migration is
performed. To change the statistics filename, enter a new path and click
**Apply**; the old file is kept. On restart, statistics are read from the configured
file. A missing, unreadable, or invalid configured statistics file stops loading
with a notice so it is not replaced with empty data.

If an update or reinstall removes the plugin's settings, enter the custom file's
path again and click **Load existing** to restore it. This replaces the currently
loaded statistics with the file's contents. **Apply** refuses to overwrite a file
containing different statistics. Back up the custom file with your vault.

