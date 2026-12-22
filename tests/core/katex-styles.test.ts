import test from 'node:test';
import assert from 'node:assert/strict';
import { compile } from 'sass';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

await test('公式KaTeX SCSSの全書体を保持しWOFF2だけを参照する', () => {
    const css = compile(fileURLToPath(new URL('../../src/web/katex.scss', import.meta.url)), {
        loadPaths: [fileURLToPath(new URL('../../node_modules', import.meta.url))]
    }).css;
    assert.equal(css.match(/@font-face\s*\{/gu)?.length, 20);
    assert.equal(css.match(/format\("woff2"\)/gu)?.length, 20);
    assert.equal(css.includes('format("woff")'), false);
    assert.equal(css.includes('format("truetype")'), false);
    assert.equal(css.includes('font-display: block'), true);
    assert.equal(css.includes('.katex .katex-mathml'), true);
    assert.equal(css.includes('KaTeX_Size4'), true);
    assert.equal(css.includes('KaTeX_Typewriter'), true);
    const metadata: unknown = JSON.parse(readFileSync(new URL('../../node_modules/katex/package.json', import.meta.url), 'utf8'));
    assert.ok(typeof metadata === 'object' && metadata !== null && 'version' in metadata && typeof metadata.version === 'string');
    assert.ok(css.includes(`content: "${metadata.version}"`), 'SCSSの診断用versionも固定依存へ追従する');
});
