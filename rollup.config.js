import typescript from '@rollup/plugin-typescript';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import fs from 'fs';
import path from 'path';
import postcss from 'rollup-plugin-postcss'

function copyPluginFiles() {
  return {
    name: 'copy-plugin-files',
    generateBundle() {
      fs.mkdirSync('dist', { recursive: true });
      for (const filename of ['manifest.json', 'styles.css']) {
        fs.copyFileSync(filename, path.join('dist', filename));
      }
    }
  };
}

export default {
  input: 'src/main.ts',
  output: {
    dir: 'dist',
    sourcemap: 'inline',
    format: 'cjs',
    exports: 'default'
  },
  external: ['obsidian', 'crypto'],
  plugins: [
    typescript(),
    nodeResolve({ browser: true, preferBuiltins: true }),
    commonjs(),
    postcss({
      plugins: []
    }),
    copyPluginFiles(),
  ]
};
