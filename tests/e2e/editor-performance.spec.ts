import { expect, test } from '@playwright/test';
import type { EditorHarness } from './editor-harness.ts';

declare global { interface Window { editorHarness: EditorHarness } }

function fixture(): string {
    return JSON.stringify({ version: 3, title: '遅延プレビュー', description: '[説明/せつめい] $x^2$',
        table: Array.from({ length: 80 }, (_, i) => ({ id: `row${i}`, term: `[項目${i}/こうもく] $x_${i}$` })),
        patterns: [{ id: 'p', tokens: [{ type: 'hide', id: 'h', value: [{ type: 'key', field: 'term' }], answer: { mode: 'choice_from_entities' } }] }]
    }, null, 2);
}

test.describe('プレビューの遅延・差分更新', () => {
    test.use({ hasTouch: true });
    test.beforeEach(async ({ page }) => {
        await page.goto('/quiz/tests/e2e/editor.html');
        await page.waitForFunction(() => window.editorHarness?.ready === true);
        await page.evaluate((text) => window.editorHarness.setText(text), fixture());
        await expect(page.getByLabel('プレビューする行', { exact: true }).locator('option')).toHaveCount(80);
    });

    test('非表示JSONを作らず、カーソル移動でDOMを保ちながら行と強調を移す', async ({ page }) => {
        const json = page.getByLabel('JSONプレビュー', { exact: true });
        const preview = page.getByLabel('問題プレビュー', { exact: true });
        await expect(json.locator('*')).toHaveCount(0);
        await page.getByRole('button', { name: 'JSONプレビュー', exact: true }).click();
        await expect(json.locator('ruby')).toHaveCount(81);
        await json.locator('.source-preview').first().evaluate((node) => { node.dataset['identity'] = 'retained'; });
        await preview.locator('h3').evaluate((node) => { node.dataset['identity'] = 'hidden'; });
        await page.locator('textarea[data-draft-input]').evaluate((node) => {
            if (!(node instanceof HTMLTextAreaElement)) throw new Error('標準入力がない');
            for (const row of [5, 37, 79]) {
                node.setSelectionRange(node.value.indexOf(`"row${row}"`), node.value.indexOf(`"row${row}"`));
                node.dispatchEvent(new Event('keyup', { bubbles: true }));
            }
        });
        await expect(page.getByLabel('プレビューする行', { exact: true })).toHaveValue('79');
        await expect(json.locator('.source-preview').first()).toHaveAttribute('data-identity', 'retained');
        await expect(json.locator('.json-current')).toHaveText('row79');
        await expect(preview.locator('h3')).toHaveAttribute('data-identity', 'hidden');
        await page.getByRole('button', { name: '問題プレビュー', exact: true }).click();
        await expect(preview).toContainText('項目79');
        await expect(preview.locator('h3')).not.toHaveAttribute('data-identity');
        await page.getByRole('button', { name: 'JSONプレビュー', exact: true }).click();
        await expect(json.locator('.source-preview').first()).toHaveAttribute('data-identity', 'retained');
        await json.locator('.source-preview').filter({ hasText: '項目37' }).click();
        expect(await page.locator('textarea[data-draft-input]').evaluate((node) => node instanceof HTMLTextAreaElement ? node.selectionStart : -1)).toBe(fixture().indexOf('"[項目37'));
        expect(await page.evaluate(() => window.editorHarness.flush())).toBe(true);
        expect(await page.evaluate(() => window.editorHarness.savedText('a.json'))).toBe(fixture());
    });

    test('編集直後にタブを開いても最新JSONを使い、構文エラーと修正を反映する', async ({ page }) => {
        await page.evaluate(() => {
            window.editorHarness.setText('{"title":01}');
            const tab = [...document.querySelectorAll('button')].find((node) => node.textContent === 'JSONプレビュー');
            tab?.click();
        });
        await expect(page.locator('.draft-diagnostic')).toContainText('invalid-json');
        await expect(page.getByLabel('JSONプレビュー', { exact: true })).toHaveText('{"title":01}');
        await expect(page.getByLabel('問題プレビュー', { exact: true }).locator('*')).toHaveCount(0);
        await page.evaluate((text) => window.editorHarness.setText(text), fixture());
        await expect(page.locator('.draft-diagnostic')).toHaveText('JSONと問題定義は有効');
        await expect(page.getByLabel('JSONプレビュー', { exact: true }).locator('ruby')).toHaveCount(81);
        await page.getByRole('button', { name: '問題プレビュー', exact: true }).click();
        await expect(page.getByLabel('問題プレビュー', { exact: true })).toContainText('項目0');
    });
});
