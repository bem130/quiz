import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { selectAll } from './menu-helpers.ts';

const quiz = JSON.stringify({ version: 3, title: 'スクロール確認題庫', description: '入力と選択を保持する',
    table: [{ id: 'a', term: 'A' }, { id: 'b', term: 'B' }], patterns: Array.from({ length: 18 }, (_, i) => ({ id: `p${i}`, label: `出題パターン${i}`, tokens: [
        { type: 'hide', id: 'h', value: [{ type: 'key', field: 'term' }], answer: { mode: 'choice_from_entities' } }] })) });
test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.route('**/quiz/entry.json', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ version: 3, files: ['./menu-state.json'] }) }));
    await page.route('**/quiz/menu-state.json', route => route.fulfill({ contentType: 'application/json', body: quiz }));
});
async function open(page: Page): Promise<void> {
    await page.goto('./'); await expect(page.getByRole('checkbox').first()).toBeEnabled();
    await page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' }).click();
    await page.getByLabel('新しいユーザー名', { exact: true }).fill('未確定の名前');
    await page.getByLabel('問題一覧のURL', { exact: true }).fill('https://unfinished.example/entry.json');
}

test('controlled取込欄は背景再描画で同じ値のcaret・選択方向・focusを保持する', async ({ page }) => {
    await open(page);
    await page.locator('summary').filter({ hasText: 'JSONを新規草稿へ取り込む' }).click();
    for (const label of ['取込先の新規草稿パス', '取り込むv3問題JSON']) {
        const input = page.getByLabel(label, { exact: true });
        await input.fill('abcdefg'); await input.focus();
        await input.evaluate(node => {
            if (!(node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement)) throw new Error('入力欄なし');
            node.setSelectionRange(2, 5, 'backward'); node.dataset['oldControlledField'] = '';
        });
        const favorite = page.locator('.quiz-card button[data-ui-key=favorite]');
        const next = await favorite.getAttribute('aria-pressed') === 'true' ? 'false' : 'true';
        // Background completion must not move focus before the render captures it.
        await favorite.dispatchEvent('click'); await expect(favorite).toHaveAttribute('aria-pressed', next);
        await expect(input).not.toHaveAttribute('data-old-controlled-field', '');
        await expect(input).toHaveValue('abcdefg'); await expect(input).toBeFocused();
        expect(await input.evaluate(node => node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement ?
            [node.selectionStart, node.selectionEnd, node.selectionDirection] : [])).toEqual([2, 5, 'backward']);
    }
});

test('取込完了後の新しいcontrolled値とcaretを保存前のDOM状態へ巻き戻さない', async ({ page }) => {
    await open(page);
    await page.locator('summary').filter({ hasText: 'JSONを新規草稿へ取り込む' }).click();
    const path = page.getByLabel('取込先の新規草稿パス', { exact: true });
    const input = page.getByLabel('取り込むv3問題JSON', { exact: true });
    await path.fill('imports/controlled-caret.json'); await input.fill(quiz);
    for (const field of [path, input]) await field.evaluate(node => {
        if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) node.setSelectionRange(2, 5, 'backward');
    });
    await page.getByRole('button', { name: '新規草稿として保存', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'imports/controlled-caret.json を新規草稿として保存した。' })).toBeVisible();
    await expect(input).toHaveValue(''); await expect(path).toHaveValue(/^imports\/quiz-.*\.json$/u);
    expect(await path.evaluate(node => node instanceof HTMLInputElement ? [node.selectionStart, node.selectionEnd] : [])).not.toEqual([2, 5]);
    await expect(page.locator('.quiz-card')).toHaveCount(2);
});
test('checkboxの更新はDOMを置換せず入力・開閉・独立scroll・focusを保持する', async ({ page }) => {
    await open(page); await selectAll(page);
    const panels = page.locator('.menu-layout > .panel');
    await panels.first().evaluate(node => { node.scrollTop = node.scrollHeight; });
    const checkbox = page.getByRole('checkbox').last(); await checkbox.scrollIntoViewIfNeeded();
    const before = await panels.evaluateAll(nodes => nodes.map(node => node.scrollTop));
    await page.screenshot({ path: test.info().outputPath('before-checkbox.png') });
    const removed = await checkbox.evaluate(async node => {
        let removed = 0; const root = document.querySelector('.app-view'); if (!root) throw new Error('viewなし');
        const observer = new MutationObserver(records => { for (const record of records) for (const old of record.removedNodes) removed += 1 + (old instanceof Element ? old.querySelectorAll('*').length : 0); });
        observer.observe(root, { childList: true, subtree: true }); node.setAttribute('data-preserved', 'checkbox');
        if (!(node instanceof HTMLInputElement)) throw new Error('checkboxなし'); node.focus(); node.click();
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); observer.disconnect(); return removed;
    });
    const after = await panels.evaluateAll(nodes => nodes.map(node => node.scrollTop));
    await test.info().attach('menu-mutations', { body: JSON.stringify({ removed, before, after }), contentType: 'application/json' });
    await writeFile(test.info().outputPath('menu-mutations.json'), JSON.stringify({ removed, before, after }), 'utf8');
    await page.screenshot({ path: test.info().outputPath('after-checkbox.png') });
    expect(removed).toBeLessThan(5);
    await expect(checkbox).toHaveAttribute('data-preserved', 'checkbox'); await expect(checkbox).toBeFocused();
    await expect(page.getByLabel('新しいユーザー名', { exact: true })).toHaveValue('未確定の名前');
    await expect(page.getByLabel('問題一覧のURL', { exact: true })).toHaveValue('https://unfinished.example/entry.json');
    expect(after).toEqual(before);
    await page.getByRole('button', { name: '共有URL・QRを表示', exact: true }).click();
    expect(JSON.parse(new URL(await page.getByLabel('共有URL', { exact: true }).inputValue()).searchParams.get('scope') ?? 'null')).toHaveLength(17);
});

for (const width of [320, 390]) test(`${width}pxの単一scrollでもcheckboxと背景更新が位置・開閉・入力を保持する`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 }); await open(page);
    const layout = page.locator('.menu-layout'); const box = page.getByRole('checkbox').last(); await box.scrollIntoViewIfNeeded();
    const before = await layout.evaluate(node => node.scrollTop); expect(before).toBeGreaterThan(0);
    await box.check(); expect(await layout.evaluate(node => node.scrollTop)).toBe(before);
    await page.locator('.quiz-card button[data-ui-key=favorite]').dispatchEvent('click');
    await expect(page.locator('.quiz-card button[data-ui-key=favorite]')).toHaveAttribute('aria-pressed', 'true');
    expect(Math.abs(await layout.evaluate(node => node.scrollTop) - before)).toBeLessThanOrEqual(1);
    await expect(page.getByLabel('新しいユーザー名', { exact: true })).toHaveValue('未確定の名前');
    await expect(page.getByLabel('問題一覧のURL', { exact: true })).toHaveValue('https://unfinished.example/entry.json');
    await expect(page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' }).locator('..')).toHaveAttribute('open', '');
    await page.screenshot({ path: test.info().outputPath(`menu-${width}-retained.png`) });
});

test('お気に入りの全体更新でもdetails・未確定入力・caret・対象focusを保持する', async ({ page }) => {
    await open(page); const name = page.getByLabel('新しいユーザー名', { exact: true });
    await name.evaluate(node => { if (node instanceof HTMLInputElement) node.setSelectionRange(2, 5); });
    const scope = page.locator('.menu-layout > .panel').first(); await scope.evaluate(node => { node.scrollTop = 100; });
    const star = page.locator('.quiz-card button[data-ui-key=favorite]'); await star.focus(); await star.press('Enter');
    await expect(star).toHaveAttribute('aria-pressed', 'true'); await expect(star).toBeFocused();
    await expect(name).toHaveValue('未確定の名前'); await expect(name).toBeVisible();
    expect(await name.evaluate(node => node instanceof HTMLInputElement ? [node.selectionStart, node.selectionEnd] : [])).toEqual([2, 5]);
    await expect(page.getByLabel('問題一覧のURL', { exact: true })).toHaveValue('https://unfinished.example/entry.json');
    await expect(page.locator('details').filter({ has: page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' }) })).toHaveAttribute('open', '');
});

test('合成IME中の背景更新は入力DOMを維持し、確定後に入力を保持して反映する', async ({ page }) => {
    await open(page); const name = page.getByLabel('新しいユーザー名', { exact: true });
    await name.evaluate(node => {
        if (!(node instanceof HTMLInputElement)) throw new Error('inputなし'); node.dataset['preservedIme'] = '';
        node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })); node.value = '変換中の日本語';
        node.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
    });
    const star = page.locator('.quiz-card button[data-ui-key=favorite]'); await star.dispatchEvent('click');
    await page.waitForFunction(() => new Promise<boolean>(resolve => {
        const request = indexedDB.open('bem130-quiz-web-v1'); request.onsuccess = () => {
            const db = request.result; const read = db.transaction('settings').objectStore('settings').get('favoritePackages');
            read.onsuccess = () => { const value: unknown = read.result; db.close(); resolve(typeof value === 'object' && value !== null && 'value' in value && typeof value.value === 'string' && value.value.includes('remote')); };
        };
    }));
    await expect(name).toHaveAttribute('data-preserved-ime', ''); await expect(star).toHaveAttribute('aria-pressed', 'false');
    await name.dispatchEvent('compositionend'); await expect(star).toHaveAttribute('aria-pressed', 'true'); await expect(name).toHaveValue('変換中の日本語');
});

test('表示中の題庫を削除しても近い残存題庫の位置とpaneのkeyboard focusを保持する', async ({ page }) => {
    await page.route('**/quiz/entry.json', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ version: 3, files: ['./a/menu.json', './b/menu.json', './c/menu.json'] }) }));
    await page.route('**/quiz/*/menu.json', route => route.fulfill({ contentType: 'application/json', body: quiz }));
    await open(page); await expect(page.locator('.quiz-card')).toHaveCount(3);
    const scope = page.locator('[data-ui-key=menu-scope]'); const card = page.locator('.quiz-card').filter({ hasText: '/b/menu.json' });
    await card.evaluate(node => { const parent = node.parentElement; if (parent) parent.scrollTop += node.getBoundingClientRect().top - parent.getBoundingClientRect().top; });
    const before = await card.evaluate(node => node.getBoundingClientRect().top - (node.parentElement?.getBoundingClientRect().top ?? 0));
    const remove = card.getByRole('button', { name: 'この題庫を削除', exact: true }); await remove.focus();
    page.once('dialog', async dialog => { await dialog.accept(); }); await remove.press('Enter');
    await expect(page.locator('.quiz-card')).toHaveCount(2); await expect(scope).toBeFocused();
    const next = page.locator('.quiz-card').filter({ hasText: '/c/menu.json' });
    const after = await next.evaluate(node => node.getBoundingClientRect().top - (node.parentElement?.getBoundingClientRect().top ?? 0));
    expect(Math.abs(after - before)).toBeLessThanOrEqual(2);
    await expect(page.getByLabel('新しいユーザー名', { exact: true })).toHaveValue('未確定の名前');
});

test('未確定数値の空欄を保持しても時間指定の開始をinactive欄が妨げない', async ({ page }) => {
    await open(page); await page.getByRole('checkbox').first().check(); await page.getByLabel('問題数', { exact: true }).fill('');
    await page.getByLabel('終了条件', { exact: true }).selectOption('time');
    await expect(page.getByLabel('問題数', { exact: true })).toHaveValue(''); await expect(page.getByLabel('問題数', { exact: true })).toBeDisabled();
    await page.getByLabel('制限時間（分）', { exact: true }).fill('1');
    await page.getByRole('button', { name: 'クイズを開始', exact: true }).click(); await expect(page.locator('.question-text')).toBeVisible();
});
