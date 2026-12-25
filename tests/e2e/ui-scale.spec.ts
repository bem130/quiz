import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { selectAll } from './menu-helpers.ts';

const scaleButton = (page: Page) => page.getByRole('button', { name: /^表示 [0-9]+%$/u });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const input = (page: Page) => page.getByLabel('表示サイズ（%）', { exact: true });
const slider = (page: Page) => page.getByRole('slider', { name: '表示サイズの調整' });
const dialog = (page: Page) => page.getByRole('dialog', { name: '表示サイズ' });
const size = (page: Page) => page.evaluate(() => Number(document.documentElement.style.getPropertyValue('--text-scale')));
async function open(page: Page): Promise<void> {
    await page.goto('./'); await expect(button(page, '草稿を編集')).toBeEnabled();
    await expect(scaleButton(page)).toHaveText('表示 100%');
}
async function set(page: Page, percent: number): Promise<void> {
    await scaleButton(page).click(); await input(page).fill(String(percent)); await button(page, '適用').click();
    await expect(scaleButton(page)).toHaveText(`表示 ${percent}%`);
}
async function width(page: Page): Promise<void> {
    for (const selector of ['#app', 'dialog[open]']) {
        for (const node of await page.locator(selector).all()) expect(await node.evaluate(n => n.scrollWidth - n.clientWidth)).toBeLessThanOrEqual(1);
    }
}

test.use({ hasTouch: true, viewport: { width: 320, height: 568 } });
test('任意の整数倍率を確定し、入力・メニュー・プリセットを保持して再読み込みできる', async ({ page }) => {
    await open(page);
    const settings = page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' });
    await settings.click();
    const name = page.getByLabel('新しいユーザー名', { exact: true });
    await name.fill('編集中の内容'); await name.evaluate(n => n.setAttribute('data-preserved', 'yes'));
    await button(page, 'UIスケール 50%').click(); await expect(scaleButton(page)).toHaveText('表示 50%');
    await expect(button(page, 'UIスケール 50%')).toHaveAttribute('aria-pressed', 'true');
    await scaleButton(page).tap(); await expect(slider(page)).toBeFocused(); await expect(input(page)).toHaveValue('50');
    await width(page);
    await page.keyboard.press('Shift+Tab'); await expect(button(page, '適用')).toBeFocused();
    await page.keyboard.press('Tab'); await expect(slider(page)).toBeFocused();
    await slider(page).press('End'); await expect(input(page)).toHaveValue('170');
    await slider(page).press('ArrowLeft'); await expect(input(page)).toHaveValue('169');
    await page.keyboard.press('Escape'); await expect(dialog(page)).toHaveCount(0);
    await expect(scaleButton(page)).toBeFocused(); expect(await size(page)).toBeCloseTo(.3);
    await scaleButton(page).click();
    for (const value of ['171', '49', '100.5', '']) {
        await input(page).fill(value); await button(page, '適用').click();
        await expect(dialog(page)).toBeVisible(); expect(await size(page)).toBeCloseTo(.3);
    }
    await input(page).fill('137'); await expect(slider(page)).toHaveValue('137'); await input(page).press('Enter');
    await expect(scaleButton(page)).toHaveText('表示 137%'); await expect(scaleButton(page)).toBeFocused();
    expect(await size(page)).toBeCloseTo(.822); await expect(name).toHaveValue('編集中の内容');
    await expect(name).toHaveAttribute('data-preserved', 'yes');
    await expect(page.locator('[data-scale-preset][aria-pressed=true]')).toHaveCount(0);
    await page.reload(); await expect(button(page, '草稿を編集')).toBeEnabled();
    await expect(scaleButton(page)).toHaveText('表示 137%');
    await expect(settings.locator('..')).toHaveAttribute('open', '');
    await scaleButton(page).click(); await button(page, '100%に戻す').click();
    await expect(slider(page)).toHaveValue('100'); await button(page, '適用').click();
    await expect(button(page, 'UIスケール 100%')).toHaveAttribute('aria-pressed', 'true');
    await width(page);
});

test('倍率ダイアログ中の数字・Enterで背景を採点せず元の問題と結果を保つ', async ({ page }) => {
    await open(page); await selectAll(page); await button(page, 'ダークテーマ').click();
    await page.getByLabel('学習・テスト', { exact: true }).selectOption('test');
    await page.getByLabel('問題数', { exact: true }).fill('1'); await button(page, 'クイズを開始').click();
    const question = page.locator('.question-text'); await expect(question).toBeVisible();
    await question.evaluate(n => n.setAttribute('data-preserved', 'yes'));
    const initialSize = await question.evaluate(n => parseFloat(getComputedStyle(n).fontSize));
    await scaleButton(page).click(); await button(page, '100%に戻す').focus(); await page.keyboard.press('2');
    await slider(page).press('End'); await expect(input(page)).toHaveValue('170');
    await page.screenshot({ path: test.info().outputPath('scale-portrait.png') });
    await page.setViewportSize({ width: 568, height: 320 }); await expect(input(page)).toHaveValue('170'); await width(page);
    await page.screenshot({ path: test.info().outputPath('scale-landscape.png') });
    await button(page, '適用').click(); await expect(scaleButton(page)).toHaveText('表示 170%');
    await expect(question).toHaveAttribute('data-preserved', 'yes');
    await expect(page.locator('.choice').first()).toBeEnabled(); await expect(button(page, '次の問題')).toHaveCount(0);
    await page.setViewportSize({ width: 320, height: 568 });
    expect(await question.evaluate(n => parseFloat(getComputedStyle(n).fontSize))).toBeCloseTo(initialSize * 1.7, 1);
    await width(page); await page.screenshot({ path: test.info().outputPath('question-170.png') });
    await page.locator('.choice').first().click(); await expect(button(page, '次の問題')).toBeEnabled();
    await set(page, 112); await expect(button(page, '次の問題')).toBeEnabled();
    await button(page, '次の問題').click(); await expect(page.getByRole('heading', { name: '結果', exact: true })).toBeVisible();
    await set(page, 138); await expect(button(page, 'メニューへ')).toBeVisible(); await width(page);
});

test('標準入力の本文と選択範囲と合成IMEを保ち、倍率調整のキャンセルもできる', async ({ page }) => {
    await open(page); await button(page, '草稿を編集').click();
    await page.getByLabel('入力方式', { exact: true }).selectOption('native');
    await page.getByLabel('草稿のパス', { exact: true }).fill('scale.json'); await button(page, '新規ファイル').click();
    const field = page.locator('textarea[data-draft-input]'); await expect(field).toBeEditable();
    await field.evaluate(n => {
        if (!(n instanceof HTMLTextAreaElement)) throw new Error('標準入力なし');
        n.dataset['identity'] = 'same'; n.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        n.value = '入力中の日本語'; n.setSelectionRange(2, 5); n.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
    });
    await set(page, 135);
    await expect(field).toHaveValue('入力中の日本語'); await expect(field).toHaveAttribute('data-identity', 'same');
    expect(await field.evaluate(n => n instanceof HTMLTextAreaElement ? [n.selectionStart, n.selectionEnd] : [])).toEqual([2, 5]);
    await expect(page.getByLabel('入力方式', { exact: true })).toBeDisabled();
    await field.dispatchEvent('compositionend');
    await scaleButton(page).click(); await button(page, '100%に戻す').click(); await button(page, 'キャンセル').click();
    await expect(scaleButton(page)).toHaveText('表示 135%');
    await expect(field).toHaveValue('入力中の日本語');
});

test('表示サイズの保存失敗を案内し、同じ倍率の再適用で保存できる', async ({ page }) => {
    await page.route('**/src/web/storage/database.ts*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: `${await response.text()}
const original = QuizStorage.prototype.setSetting;
let failOnce = true;
QuizStorage.prototype.setSetting = function(value) {
    if (failOnce && value.id === 'preferences') {
        failOnce = false; return Promise.resolve({ ok: false, error: { kind: 'request', message: 'テスト用保存失敗' } });
    }
    return original.call(this, value);
};` });
    });
    await open(page); await set(page, 133);
    await expect(page.locator('.app-message')).toContainText('表示サイズを変更したが、設定を保存できない');
    await set(page, 133); await expect(page.locator('.app-message')).toHaveText('表示サイズを保存した。');
    await page.reload(); await expect(button(page, '草稿を編集')).toBeEnabled(); await expect(scaleButton(page)).toHaveText('表示 133%');
});
