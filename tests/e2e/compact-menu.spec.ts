import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { selectAll } from './menu-helpers.ts';

const fixture = JSON.stringify({ version: 3, title: '長い出題一覧', description: '設定へ直接移動する', table: [{ id: 'a', term: 'A' }, { id: 'b', term: 'B' }],
    patterns: Array.from({ length: 60 }, (_, index) => ({ id: `p${index}`, label: `出題パターン ${index}`, tokens: [
        { type: 'hide', id: 'h', value: [{ type: 'key', field: 'term' }], answer: { mode: 'choice_from_entities' } }] })) });
const summary = 'お気に入り / 更新 / 学習 / ミス';
async function open(page: Page): Promise<void> {
    await page.route('**/quiz/entry.json', route => route.fulfill({ json: { version: 3, files: ['./compact.json'] } }));
    await page.route('**/quiz/compact.json', route => route.fulfill({ contentType: 'application/json', body: fixture }));
    await page.goto('./'); await expect(page.getByRole('checkbox')).toHaveCount(60);
    await expect(page.getByRole('checkbox').first()).toBeEnabled();
    await expect(page.getByRole('button', { name: 'クイズを開始', exact: true })).toBeDisabled();
}
const disclosure = (page: Page) => page.locator('.menu-widget-disclosure');
test.use({ hasTouch: true });

for (const config of [{ width: 320, height: 568, scale: 170 }, { width: 390, height: 844, scale: 100 }]) {
    test(`${config.width}x${config.height}/${config.scale}%で要約は44px、長い一覧から設定と開始へ直接進める`, async ({ page }) => {
        await page.setViewportSize(config); await open(page); await selectAll(page);
        await page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' }).click();
        await page.getByRole('button', { name: `UIスケール ${config.scale}%`, exact: true }).click();
        await page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' }).click();
        await expect(disclosure(page)).not.toHaveAttribute('open'); await expect(disclosure(page).locator('summary')).toHaveText(summary);
        expect(await disclosure(page).evaluate(node => node.getBoundingClientRect().height)).toBeLessThanOrEqual(45);
        const quick = page.locator('.menu-quick-actions'); await expect(quick).toContainText('対象 120問');
        await page.getByRole('checkbox').last().uncheck(); await expect(quick).toContainText('対象 118問');
        await expect(page.getByText('選択範囲: 118問', { exact: true })).toBeVisible();
        await page.getByRole('button', { name: '出題設定へ', exact: true }).tap();
        await expect(page.locator('[data-ui-key=menu-controls]')).toBeFocused(); await expect(page.locator('.question-text')).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'クイズを開始', exact: true })).toHaveCount(1);
        await page.getByRole('button', { name: '出題範囲へ', exact: true }).click(); await expect(page.locator('[data-ui-key=menu-scope]')).toBeFocused();
        await page.getByRole('button', { name: '出題設定へ', exact: true }).focus(); await page.keyboard.press('Enter'); await expect(page.locator('[data-ui-key=menu-controls]')).toBeFocused();
        await page.getByLabel('学習・テスト', { exact: true }).selectOption('test'); await page.getByLabel('問題数', { exact: true }).fill('1');
        await page.getByRole('button', { name: 'クイズを開始', exact: true }).click(); await expect(page.locator('.question-text')).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(config.width);
    });
}

test('展開とwidget位置は背景更新・回転・同じタブreloadで保持し、閉じた状態も保持する', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 }); await open(page);
    await page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' }).click(); await page.getByRole('button', { name: 'UIスケール 170%', exact: true }).click();
    const toggle = disclosure(page).locator('summary'); await toggle.click(); await expect(disclosure(page)).toHaveAttribute('open', '');
    const widgets = page.locator('[data-ui-key=menu-widgets]'); await widgets.evaluate(node => { node.scrollTop = 80; });
    const widgetTop = await widgets.evaluate(node => node.scrollTop); expect(widgetTop).toBeGreaterThan(0);
    await toggle.focus(); const favorite = page.locator('.quiz-card button[data-ui-key=favorite]'); await favorite.dispatchEvent('click'); await expect(favorite).toHaveAttribute('aria-pressed', 'true');
    await expect(disclosure(page)).toHaveAttribute('open', ''); await expect(toggle).toBeFocused();
    // widget anchor保持により、追加されたお気に入りの上の高さも加味して同じcardを保つ。
    const before = await widgets.evaluate(node => node.scrollTop);
    await page.reload(); await expect(page.getByRole('checkbox')).toHaveCount(60); await expect(disclosure(page)).toHaveAttribute('open', '');
    await expect.poll(async () => Math.abs(await widgets.evaluate(node => node.scrollTop) - before)).toBeLessThanOrEqual(2);
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('BODY');
    await page.setViewportSize({ width: 844, height: 390 }); await expect(disclosure(page)).toHaveAttribute('open', '');
    await page.setViewportSize({ width: 320, height: 568 }); await toggle.click(); await expect(disclosure(page)).not.toHaveAttribute('open');
    await page.reload(); await expect(page.getByRole('checkbox')).toHaveCount(60); await expect(disclosure(page)).not.toHaveAttribute('open');
    expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--text-scale'))).toBe('1.02');
});

test('desktopは4widgetが初期表示され、狭幅への回転でも明示した展開状態を変えない', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 }); await open(page);
    await expect(disclosure(page)).toHaveAttribute('open', ''); await expect(disclosure(page).locator('.widget')).toHaveCount(4);
    for (const title of ['お気に入り', '最近更新された問題', '最近勉強した問題', 'ミスが多い問題']) await expect(disclosure(page).getByRole('heading', { name: title, exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '出題設定へ', exact: true })).toBeHidden(); await expect(page.getByRole('button', { name: 'クイズを開始', exact: true })).toHaveCount(1);
    await disclosure(page).locator('summary').click(); await page.setViewportSize({ width: 390, height: 844 }); await expect(disclosure(page)).not.toHaveAttribute('open');
    await page.setViewportSize({ width: 1280, height: 800 }); await expect(disclosure(page)).not.toHaveAttribute('open');
});
