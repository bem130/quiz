import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const definition = JSON.stringify({ version: 3, title: '長い題名'.repeat(35), description: `https://example.com/${'long-path'.repeat(40)}`,
    table: [{ id: 'a', term: '選択肢A' }, { id: 'b', term: '選択肢B' }], patterns: [{ id: 'p', label: '表示範囲', tokens: [
        `長い数式 $$${'x+'.repeat(55)}x$$`,
        { type: 'svg', value: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4000 500"><rect width="4000" height="500" fill="blue"/></svg>', alt: '横長の図' },
        { type: 'hide', id: 'h', value: [{ type: 'key', field: 'term' }], answer: { mode: 'choice_from_entities' } }
    ] }] });
async function width(page: Page): Promise<void> {
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
    expect(await page.locator('#app').evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
}
for (const viewport of [{ width: 320, height: 640 }, { width: 390, height: 844 }, { width: 1280, height: 800 }, { width: 640, height: 320 }, { width: 390, height: 260 }]) {
    test(`${viewport.width}x${viewport.height}で文字拡大・長い名前・図式を表示し全画面の操作へ到達できる`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.route('**/quiz/entry.json', route => route.fulfill({ json: { version: 3, files: ['layout-data.json'] } }));
        await page.route('**/quiz/layout-data.json', route => route.fulfill({ contentType: 'application/json', body: definition }));
        await page.goto('./'); await expect(page.getByRole('checkbox')).toBeEnabled();
        await page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' }).click();
        await page.getByLabel('新しいユーザー名', { exact: true }).fill('LongName'.repeat(45));
        await page.getByRole('button', { name: 'ユーザーを追加', exact: true }).click();
        await expect(page.locator('.app-header > span')).toHaveText('LongName'.repeat(45));
        await page.getByRole('checkbox').check();
        await expect(page.getByRole('button', { name: 'クイズを開始', exact: true })).toBeEnabled();
        const preferences = page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' });
        if (await preferences.locator('..').getAttribute('open') === null) await preferences.click();
        await page.getByRole('button', { name: 'UIスケール 170%', exact: true }).click();
        await width(page); await page.screenshot({ path: test.info().outputPath('menu-after.png') });
        await page.getByLabel('学習・テスト', { exact: true }).selectOption('test');
        await page.getByLabel('問題数', { exact: true }).fill('1');
        await page.getByRole('button', { name: 'クイズを開始', exact: true }).click();
        await expect(page.locator('.question-text svg')).toBeVisible();
        await width(page);
        const choices = page.locator('.choice');
        // 画面内に全選択肢が同時に見える必要はない。内部スクロール後の実hit-testで操作可能性を確認する。
        for (let i = 0; i < await choices.count(); i++) await choices.nth(i).click({ trial: true });
        await page.screenshot({ path: test.info().outputPath('quiz-after.png') });
        await choices.first().click();
        await expect(page.getByRole('button', { name: '次の問題', exact: true })).toBeVisible();
        await page.screenshot({ path: test.info().outputPath('answered-after.png') });
        await page.getByRole('button', { name: '次の問題', exact: true }).click();
        await expect(page.getByRole('heading', { name: '結果', exact: true })).toBeVisible();
        await width(page); await page.getByRole('button', { name: 'メニューへ', exact: true }).click();
        await page.getByRole('button', { name: '草稿を編集', exact: true }).click();
        await page.getByLabel('入力方式', { exact: true }).selectOption('native');
        await page.getByLabel('草稿のパス', { exact: true }).fill('layout.json');
        await page.getByRole('button', { name: '新規ファイル', exact: true }).click();
        await page.getByLabel('問題JSONの編集', { exact: true }).fill(definition);
        await page.getByRole('button', { name: '保存・再試行', exact: true }).click();
        await width(page); await page.screenshot({ path: test.info().outputPath('editor-after.png') });
        await page.getByRole('button', { name: '編集を閉じる', exact: true }).click();
        await expect(page.getByRole('button', { name: 'クイズを開始', exact: true })).toBeEnabled();
    });
}
