import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const quiz = (title: string, patterns = 3): string => JSON.stringify({ version: 3, title, description: '選択復元を検証する', table: [{ id: 'a', term: 'A' }, { id: 'b', term: 'B' }],
    patterns: Array.from({ length: patterns }, (_, index) => ({ id: `p${index}`, label: `${title}-${index}`, tokens: [
        { type: 'hide', id: 'h', value: [{ type: 'key', field: 'term' }], answer: { mode: 'choice_from_entities' } }] })) });
async function ready(page: Page, count: number): Promise<void> {
    await expect(page.getByRole('button', { name: '草稿を編集', exact: true })).toBeEnabled();
    await expect(page.locator('[data-menu-selected-count]')).toHaveText(`対象 ${count}問`);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(page.locator('[data-menu-selected-count]')).toHaveText(`対象 ${count}問`);
    await expect(page.locator('[data-menu-capacity]')).toHaveText(`選択範囲: ${count}問`);
    const start = page.getByRole('button', { name: 'クイズを開始', exact: true });
    if (count === 0) {
        await expect(start).toBeDisabled();
        await expect(page.locator('.quiz-card input:checked')).toHaveCount(0);
    } else await expect(start).toBeEnabled();
}
async function openUnselected(page: Page): Promise<void> {
    await page.goto('./');
    await expect(page.getByRole('checkbox')).toHaveCount(3);
    await ready(page, 0);
}
test.beforeEach(async ({ context }) => {
    await context.route('**/quiz/entry.json', route => route.fulfill({ json: { version: 3, files: ['./data/selection.json'] } }));
    await context.route('**/quiz/data/selection.json', route => route.fulfill({ contentType: 'application/json', body: quiz('選択復元') }));
    await context.route('https://data.example/entry.json', route => route.fulfill({ json: { version: 3, files: ['./remote.json'] } }));
    await context.route('https://data.example/remote.json', route => route.fulfill({ contentType: 'application/json', body: quiz('外部', 1) }));
});

test('通常起動ではサンプルと登録済みの問題を選択せず、一覧の更新でも未選択を維持する', async ({ page }) => {
    await openUnselected(page);
    await expect(page.getByRole('button', { name: '共有URLをコピー', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: '共有URL・QRを表示', exact: true })).toBeDisabled();
    await page.goto('./?entry=https%3A%2F%2Fdata.example%2Fentry.json'); await ready(page, 2);
    await page.goto('./'); await expect(page.getByRole('checkbox')).toHaveCount(4); await ready(page, 0);
    const settings = page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' });
    await settings.click();
    await page.getByRole('button', { name: 'サンプルを再読込', exact: true }).click(); await ready(page, 0);
    await page.getByRole('button', { name: '更新', exact: true }).click(); await ready(page, 0);
    await page.locator('.quiz-card').filter({ hasText: '外部' }).getByRole('checkbox').check(); await ready(page, 2);
    await page.reload(); await ready(page, 2);
    await expect(page.locator('.quiz-card').filter({ hasText: '外部' }).getByRole('checkbox')).toBeChecked();
    await expect(page.locator('.quiz-card input:checked')).toHaveCount(1);
});

test('全解除後の登録一覧更新・題庫削除と再取得は空選択を尊重し、新規読込は選択する', async ({ page }) => {
    const entry = new URL('./entry.json', test.info().project.use.baseURL).href;
    await page.goto(`./?entry=${encodeURIComponent(entry)}`); await ready(page, 6);
    await page.getByRole('button', { name: '選択を解除', exact: true }).click(); await ready(page, 0);
    const settings = page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' }).locator('..'); await settings.locator('summary').click();
    await page.getByRole('button', { name: '更新', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('読み込んだ'); await ready(page, 0);
    await page.getByRole('button', { name: '登録解除', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('登録を解除した'); await ready(page, 0);
    await expect(page.getByRole('button', { name: '更新', exact: true })).toHaveCount(0);
    page.once('dialog', async dialog => { await dialog.accept(); });
    await page.getByRole('button', { name: 'この題庫を削除', exact: true }).click();
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await page.getByRole('button', { name: 'サンプルを再読込', exact: true }).click();
    await expect(page.getByRole('checkbox')).toHaveCount(3); await ready(page, 0);
    await page.getByLabel('問題一覧のURL', { exact: true }).fill('https://data.example/entry.json');
    await page.getByRole('button', { name: '問題一覧を読み込む', exact: true }).click(); await ready(page, 2);
});

test('手動選択・全解除を同じ履歴で繰り返し復元し、新しいタブには渡さない', async ({ page, context }) => {
    await openUnselected(page);
    await page.getByRole('checkbox').nth(1).check(); await page.getByRole('checkbox').last().check(); await ready(page, 4);
    for (let i = 0; i < 2; i++) { await page.reload(); await ready(page, 4); await expect(page.getByRole('checkbox').first()).not.toBeChecked(); }
    const other = await context.newPage(); await openUnselected(other); await other.close();
    await page.getByRole('button', { name: '選択を解除', exact: true }).click(); await ready(page, 0);
    await page.reload(); await ready(page, 0); await expect(page.getByRole('button', { name: 'クイズを開始', exact: true })).toBeDisabled();
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('BODY');
});

test('有効なscope=[]は登録更新・削除・再取得でも空を維持し、新規一覧読込は選択する', async ({ page }) => {
    const entry = new URL('./entry.json', test.info().project.use.baseURL).href;
    await page.goto(`./?entry=${encodeURIComponent(entry)}&scope=%5B%5D`); await ready(page, 0);
    await expect(page.getByRole('checkbox')).toHaveCount(3);
    const settings = page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' }).locator('..'); await settings.locator('summary').click();
    await page.getByRole('button', { name: '更新', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('読み込んだ'); await ready(page, 0);
    await page.getByRole('button', { name: '登録解除', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('登録を解除した'); await ready(page, 0);
    page.once('dialog', async dialog => { await dialog.accept(); });
    await page.getByRole('button', { name: 'この題庫を削除', exact: true }).click(); await expect(page.getByRole('checkbox')).toHaveCount(0);
    await page.getByRole('button', { name: 'サンプルを再読込', exact: true }).click();
    await expect(page.getByRole('checkbox')).toHaveCount(3); await ready(page, 0);
    await page.getByLabel('問題一覧のURL', { exact: true }).fill('https://data.example/entry.json');
    await page.getByRole('button', { name: '問題一覧を読み込む', exact: true }).click(); await ready(page, 2);
    expect(new URL(page.url()).searchParams.has('scope')).toBe(false);
});

test('?entry初回は共有範囲、その後の手動変更は同じ履歴だけで復元する', async ({ page, context }) => {
    await page.goto('./?entry=https%3A%2F%2Fdata.example%2Fentry.json'); await ready(page, 2);
    await page.getByRole('checkbox').first().check(); await ready(page, 4);
    await page.reload(); await ready(page, 4);
    const other = await context.newPage(); await other.goto(page.url()); await ready(other, 2); await other.close();
});

test('明示scopeと不正scopeの診断は以前の手動選択より優先する', async ({ page }) => {
    await openUnselected(page);
    const id = await page.getByRole('checkbox').first().getAttribute('data-pattern-id'); expect(id).not.toBeNull();
    await page.goto(`./?scope=${encodeURIComponent(JSON.stringify([id]))}`); await ready(page, 2);
    await page.getByRole('button', { name: '選択を解除', exact: true }).click(); await ready(page, 0);
    await page.reload(); await ready(page, 2);
    await page.goto('./?scope=bad-json'); await ready(page, 0);
    await expect(page.getByRole('alert')).toContainText('scope');
    await page.getByRole('checkbox').first().check(); await ready(page, 2);
    await page.reload(); await ready(page, 0); await expect(page.getByRole('alert')).toContainText('scope');
});

test('取得後に消えた全IDは空選択として復元する', async ({ page, context }) => {
    await openUnselected(page);
    await page.getByRole('button', { name: 'この題庫を選択', exact: true }).click(); await ready(page, 6);
    await context.route('**/quiz/data/selection.json', route => {
        const parsed: unknown = JSON.parse(quiz('更新後', 1));
        if (typeof parsed !== 'object' || parsed === null) throw new Error('fixture');
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...parsed, patterns: [{ id: 'replacement', tokens: [{ type: 'hide', id: 'h', value: [{ type: 'key', field: 'term' }], answer: { mode: 'choice_from_entities' } }] }] }) });
    });
    await page.reload(); await ready(page, 0); await expect(page.getByRole('checkbox')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'クイズを開始', exact: true })).toBeDisabled();
});

test('公開個別pageでは履歴の全解除より題庫既定の範囲を優先する', async ({ page }) => {
    await page.route('**/quiz/share/data/selection.html', async route => {
        const response = await route.fetch({ url: new URL('/quiz/', route.request().url()).href });
        const registry = JSON.stringify({ version: 1, base: '/quiz/', pages: [{ source: 'data/selection.json', path: 'share/data/selection.html' }] }).replaceAll('"', '&quot;');
        const html = (await response.text()).replace('<head>', `<head><base href="/quiz/"><meta name="quiz-share-pages" content="${registry}">`);
        await route.fulfill({ response, body: html });
    });
    await page.goto('./share/data/selection.html'); await ready(page, 6);
    await page.getByRole('button', { name: '選択を解除', exact: true }).click(); await ready(page, 0);
    await page.reload(); await ready(page, 6);
});

test('別ユーザーへ手動選択を引き継がず、フォームの内容を履歴に記録しない', async ({ page }) => {
    await openUnselected(page);
    await page.getByRole('checkbox').first().check(); await ready(page, 2);
    const details = page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' }).locator('..');
    await details.locator('summary').click();
    await page.getByLabel('新しいユーザー名', { exact: true }).fill('非保存の名前');
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
    expect(JSON.stringify(await page.evaluate((): unknown => history.state))).not.toContain('非保存の名前');
    await page.getByRole('button', { name: 'ユーザーを追加', exact: true }).click();
    await expect(page.getByRole('option', { name: '非保存の名前', exact: true })).toHaveCount(1);
    await page.reload(); await ready(page, 0);
});

test('手動entry失敗後は選択を保持し、成功後は新entry範囲を使う', async ({ page, context }) => {
    await openUnselected(page); await page.getByRole('checkbox').first().check(); await page.getByRole('checkbox').last().check(); await ready(page, 4);
    const details = page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' }).locator('..');
    await details.locator('summary').click();
    await context.route('https://data.example/broken.json', route => route.fulfill({ status: 404, body: 'missing' }));
    await page.getByLabel('問題一覧のURL', { exact: true }).fill('https://data.example/broken.json');
    await page.getByRole('button', { name: '問題一覧を読み込む', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('問題一覧を取得できない');
    await page.reload(); await ready(page, 4);
    if (await details.getAttribute('open') === null) await details.locator('summary').click();
    await page.getByLabel('問題一覧のURL', { exact: true }).fill('https://data.example/entry.json');
    await page.getByRole('button', { name: '問題一覧を読み込む', exact: true }).click(); await ready(page, 2);
    await page.reload(); await ready(page, 2);
});

for (const action of ['restore', 'reset'] as const) test(`${action}成功後は以前の手動選択をリロードへ持ち越さない`, async ({ page }) => {
    await openUnselected(page); await page.getByRole('checkbox').first().check(); await ready(page, 2);
    const settings = page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' }).locator('..'); await settings.locator('summary').click();
    const backup = page.locator('summary').filter({ hasText: 'バックアップ・復元' }).locator('..'); await backup.locator('summary').click();
    let bytes: Buffer | undefined;
    if (action === 'restore') {
        const downloaded = page.waitForEvent('download'); await page.getByRole('button', { name: '完全バックアップをダウンロード', exact: true }).click();
        const file = await (await downloaded).path(); if (!file) throw new Error('backup missing'); bytes = await readFile(file);
    }
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
    page.once('dialog', async dialog => { await dialog.accept(); });
    if (bytes) await page.getByLabel('復元するバックアップ', { exact: true }).setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: bytes });
    else await page.getByRole('button', { name: '新サイトの全データを削除', exact: true }).click();
    await expect(page.getByRole('status')).toContainText(action === 'restore' ? 'バックアップを復元した' : '新サイトの全保存データを削除した');
    await page.reload(); await ready(page, 0);
});
