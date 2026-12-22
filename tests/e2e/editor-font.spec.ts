import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { EditorHarness } from './editor-harness.ts';
declare global { interface Window { editorHarness: EditorHarness } }
async function open(page: Page): Promise<void> {
    await page.goto('/quiz/tests/e2e/editor.html'); await page.waitForFunction(() => window.editorHarness?.ready === true);
    // 本番のfont継承規則を使い、単独harnessの外側だけをscroll可能にする。
    await page.evaluate(async () => { const css = '/quiz/src/web/app.css'; await import(css); document.body.style.overflow = 'auto'; document.body.style.height = 'auto'; });
}
async function size(page: Page, value: string): Promise<void> {
    await page.getByLabel('ソース文字サイズ', { exact: true }).selectOption(value);
    await expect.poll(() => page.evaluate(() => window.editorHarness.storedFont())).toBe(value);
}
test.describe('標準入力の文字サイズ', () => {
    test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
    test('入力DOM・dirty・選択・undoを保持し、指定pxと既定の継承を区別する', async ({ page }) => {
        const requests: string[] = []; page.on('request', request => { if (/monaco|(?:editor|json)\.worker/u.test(request.url())) requests.push(request.url()); });
        await open(page); await page.locator('#editor-host').evaluate(node => { node.style.fontSize = '17px'; });
        expect((await page.evaluate(() => window.editorHarness.inputState())).fontSize).toBe('17px');
        const base = await page.evaluate(() => window.editorHarness.getText()); await page.evaluate(() => window.editorHarness.setFailure(true));
        const input = page.getByLabel('問題JSONの編集', { exact: true }); await page.evaluate(() => window.editorHarness.moveToEnd()); await page.keyboard.insertText(' ');
        await page.getByRole('button', { name: 'JSONプレビュー', exact: true }).click(); await page.getByRole('button', { name: '問題プレビュー', exact: true }).click();
        await input.evaluate(node => { if (!(node instanceof HTMLTextAreaElement)) throw new Error('textareaがない'); node.dataset['identity'] = 'kept'; node.setSelectionRange(3, 9, 'backward'); });
        const before = await page.evaluate(() => window.editorHarness.inputState()); expect(await page.evaluate(() => window.editorHarness.isDirty())).toBe(true);
        await size(page, '24'); await expect(input).toHaveCSS('font-size', '24px'); await expect(input).toHaveAttribute('data-identity', 'kept');
        const after = await page.evaluate(() => window.editorHarness.inputState()); expect({ ...after, fontSize: before.fontSize }).toEqual(before); expect(await page.evaluate(() => window.editorHarness.isDirty())).toBe(true);
        await page.locator('#editor-host').evaluate(node => { node.style.fontSize = '22px'; }); await expect(input).toHaveCSS('font-size', '24px'); await expect(page.locator('.draft-preview')).toHaveCSS('font-size', '22px');
        await size(page, 'default'); await expect(input).toHaveCSS('font-size', '22px'); await expect(input).toHaveAttribute('data-identity', 'kept');
        await input.focus(); await page.keyboard.press('ControlOrMeta+z');
        await expect.poll(() => page.evaluate(() => window.editorHarness.getText())).toBe(base); expect(await page.evaluate(() => window.editorHarness.isDirty())).toBe(false); expect(requests).toEqual([]);
    });
    test('保存完了がIME中に来ても確定まで適用せず、不正な変更イベントを受け付けない', async ({ page }) => {
        await open(page); const initial = await page.evaluate(() => window.editorHarness.inputState()); await page.evaluate(() => window.editorHarness.delayFontSave(true));
        const select = page.getByLabel('ソース文字サイズ', { exact: true }); await select.selectOption('28'); await expect(select).toBeDisabled();
        const input = page.getByLabel('問題JSONの編集', { exact: true }); await input.dispatchEvent('compositionstart'); await page.evaluate(() => window.editorHarness.delayFontSave(false));
        await expect.poll(() => page.evaluate(() => window.editorHarness.storedFont())).toBe('28'); await expect(page.locator('.draft-font-notice')).toContainText('変換確定後');
        expect((await page.evaluate(() => window.editorHarness.inputState())).fontSize).toBe(initial.fontSize); await expect(select).toBeDisabled();
        await select.evaluate(node => { if (!(node instanceof HTMLSelectElement)) throw new Error('selectがない'); node.value = '20'; node.dispatchEvent(new Event('change', { bubbles: true })); });
        await expect(select).toHaveValue('28'); await input.dispatchEvent('compositionend'); await expect(input).toHaveCSS('font-size', '28px'); await expect(select).toBeEnabled();
        const after = await page.evaluate(() => window.editorHarness.inputState()); expect(after.text).toBe(initial.text); expect(await page.evaluate(() => window.editorHarness.isDirty())).toBe(false);
    });
    test('保存失敗は前の値を保ち、再open・読取失敗・不正保存値を安全に扱う', async ({ page }) => {
        await open(page); const input = page.getByLabel('問題JSONの編集', { exact: true }); await size(page, '18');
        await page.evaluate(() => window.editorHarness.setFontFailure(false, true)); await page.getByLabel('ソース文字サイズ', { exact: true }).selectOption('24');
        await expect(page.locator('.draft-font-notice')).toContainText('保存できない'); await expect(input).toHaveCSS('font-size', '18px'); await expect(page.getByLabel('ソース文字サイズ', { exact: true })).toHaveValue('18'); expect(await page.evaluate(() => window.editorHarness.storedFont())).toBe('18');
        await page.evaluate(() => window.editorHarness.setFontFailure(false, false)); await size(page, '24'); await page.evaluate(() => window.editorHarness.reopen()); await expect(input).toHaveCSS('font-size', '24px');
        await page.evaluate(() => { window.editorHarness.setFontFailure(true, false); }); await page.evaluate(() => window.editorHarness.reopen()); await expect(page.getByLabel('ソース文字サイズ', { exact: true })).toHaveValue('default'); await expect(page.locator('.draft-font-notice')).toContainText('読み込めない'); expect(await page.evaluate(() => window.editorHarness.storedFont())).toBe('24');
        await page.evaluate(() => window.editorHarness.setFontFailure(false, false)); await page.evaluate(() => window.editorHarness.reopen()); await expect(input).toHaveCSS('font-size', '24px');
        for (const invalid of ['14px', '13', '-4', 'NaN']) { await page.evaluate(value => window.editorHarness.setStoredFont(value), invalid); await page.evaluate(() => window.editorHarness.reopen()); await expect(page.getByLabel('ソース文字サイズ', { exact: true })).toHaveValue('default'); await expect(page.locator('.draft-font-notice')).toContainText('使えない'); }
    });
});
test('Monacoのmodel・caret・undoを再生成せず変更し、方式切替後も指定と既定を保つ', async ({ page }) => {
    await open(page); const before = await page.evaluate(() => window.editorHarness.inputState()); expect(before.fontSize).toBe('14px'); await page.evaluate(() => window.editorHarness.setFailure(true));
    const input = page.getByRole('textbox', { name: '問題JSONの編集', exact: true }); await page.evaluate(() => window.editorHarness.moveToEnd()); await page.keyboard.insertText(' ');
    const edited = await page.evaluate(() => window.editorHarness.inputState()); expect(edited.text).toBe(`${before.text} `);
    await size(page, '20'); const after = await page.evaluate(() => window.editorHarness.inputState()); expect({ ...after, fontSize: edited.fontSize }).toEqual(edited); await expect(page.locator('.monaco-editor .view-lines').first()).toHaveCSS('font-size', '20px');
    await input.focus(); await page.keyboard.press(await page.evaluate(() => navigator.userAgent.includes('Macintosh') ? 'Meta+z' : 'Control+z')); await expect.poll(() => page.evaluate(() => window.editorHarness.getText())).toBe(before.text);
    await page.evaluate(() => window.editorHarness.setFailure(false)); await page.getByLabel('入力方式', { exact: true }).selectOption('native'); await expect(page.locator('textarea[data-draft-input]')).toHaveCSS('font-size', '20px');
    await page.getByLabel('入力方式', { exact: true }).selectOption('advanced'); await expect.poll(() => page.evaluate(async () => (await window.editorHarness.inputState()).fontSize)).toBe('20px');
    await size(page, 'default'); await expect.poll(() => page.evaluate(async () => (await window.editorHarness.inputState()).fontSize)).toBe('14px');
    await page.getByLabel('入力方式', { exact: true }).selectOption('native'); expect(await page.locator('textarea[data-draft-input]').evaluate(node => node instanceof HTMLTextAreaElement ? node.style.fontSize : 'missing')).toBe('');
});
