import { defineConfig, normalizePath } from 'vite';
import { isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appAssetsPlugin, applicationVersion } from './scripts/build-assets.ts';

const version = applicationVersion();
const scratch = fileURLToPath(new URL('./tmp/', import.meta.url));

// Monaco 0.57 の相対 import は npm の overrides だけでは置き換わらない。
// 開発時の依存事前バンドルと本番ビルドで同じ ESM を使う。
const sanitizer = normalizePath(fileURLToPath(import.meta.resolve('monaco-editor/base/browser/domSanitize.js')));
const purify = normalizePath(fileURLToPath(import.meta.resolve('dompurify')));
const editorSanitizer = {
    name: 'quiz-editor-sanitizer',
    resolveId(source: string, importer: string | undefined) {
        if (source === './dompurify/dompurify.js' && importer && normalizePath(importer) === sanitizer) return purify;
        return null;
    }
};

export default defineConfig({
    base: '/quiz/',
    publicDir: 'public',
    server: { watch: { ignored: file => {
        const candidate = relative(scratch, file);
        return candidate === '' || (candidate !== '..' && !candidate.startsWith(`..${sep}`) && !isAbsolute(candidate));
    } } },
    define: { __APP_VERSION__: JSON.stringify(version) },
    optimizeDeps: { rolldownOptions: { plugins: [editorSanitizer] } },
    plugins: [
        {
            ...editorSanitizer,
            enforce: 'pre',
            generateBundle() {
                // 配布内部の依存経路が変わったら、旧版を黙って配信せず更新時に再確認する。
                const modules = [...this.getModuleIds()];
                const adapter = modules.find(id => normalizePath(id) === sanitizer);
                if (!adapter || !this.getModuleInfo(adapter)?.importedIds.some(id => normalizePath(id) === purify) ||
                    modules.some(id => normalizePath(id).endsWith('/monaco-editor/esm/vs/base/browser/dompurify/dompurify.js'))) {
                    this.error('Monaco must use the pinned DOMPurify module. Check the editor imports.');
                }
            }
        },
        appAssetsPlugin(version)
    ],
    build: {
        target: 'es2022',
        outDir: 'dist',
        manifest: false,
        sourcemap: false
    }
});
