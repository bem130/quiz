import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
declare global { interface Window { touchTest: {
    now: number; oldChoice: HTMLElement | null; oldNext: HTMLElement | null;
    holdRefresh: boolean; refreshWaiting: boolean; releaseRefresh: () => void;
} } }
test.use({ hasTouch: true });
const quiz = JSON.stringify({ version: 3, title: '連打検証', description: '同じ選択肢位置を再利用する3問',
    table: ['A', 'B', 'C'].map(id => ({ id, term: id })), patterns: [{ id: 'p', tokens: ['問題', { type: 'key', field: 'term' },
        { type: 'hide', id: 'h', value: [{ type: 'key', field: 'term' }], answer: { mode: 'choice_from_entities' } }] }] });
test.beforeEach(async ({ page }) => {
    // 閾値境界を待機時間やCI速度に依存させない。Date/IDB/timer/RAFは実物を使う。
    await page.addInitScript(() => { window.touchTest = { now: 0, oldChoice: null, oldNext: null,
        holdRefresh: false, refreshWaiting: false, releaseRefresh: () => {} }; Object.defineProperty(performance, 'now', { value: () => window.touchTest.now }); });
    await page.route('**/quiz/entry.json', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ version: 3, files: ['./touch.json'] }) }));
    await page.route('**/quiz/touch.json', route => route.fulfill({ contentType: 'application/json', body: quiz }));
});

async function pendingDeletion(page: Page, caption = '削除対象'): Promise<Locator> {
    // IDB transactionは実物のまま完了させ、一覧取得の返却だけを制御する。
    await page.route('**/src/web/storage/database.ts*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: `${await response.text()}\n
const originalPackages = QuizStorage.prototype.listPackages;
QuizStorage.prototype.listPackages = async function(...args) {
    const result = await originalPackages.apply(this, args);
    if (window.touchTest.holdRefresh) {
        window.touchTest.holdRefresh = false; window.touchTest.refreshWaiting = true;
        await new Promise(resolve => { window.touchTest.releaseRefresh = resolve; });
    }
    return result;
};\n` });
    });
    await page.route('**/quiz/entry.json', route => route.fulfill({ json: { version: 3, files: ['./touch.json', './other.json'] } }));
    await page.route('**/quiz/other.json', route => route.fulfill({ contentType: 'application/json', body: quiz.replace('連打検証', '削除対象') }));
    await page.goto('./'); await expect(page.getByRole('button', { name: 'クイズを開始', exact: true })).toBeEnabled();
    await expect(page.locator('.quiz-card')).toHaveCount(2);
    page.on('dialog', dialog => dialog.accept());
    await page.evaluate(() => { window.touchTest.holdRefresh = true; });
    await page.locator('.quiz-card').filter({ hasText: caption }).getByRole('button', { name: 'この題庫を削除', exact: true }).click();
    await page.waitForFunction(() => window.touchTest.refreshWaiting);
    return page.locator('.quiz-card').filter({ hasText: '連打検証' }).getByRole('checkbox');
}

test('tap直後のSpace長押し中に非同期一覧更新が完了してもnative checkboxを1回切り替える', async ({ page }) => {
    const checkbox = await pendingDeletion(page);
    await checkbox.locator('..').tap(); await expect(checkbox).not.toBeChecked();
    await checkbox.focus(); await page.keyboard.down('Space'); await page.keyboard.down('Space');
    await checkbox.evaluate(node => { if (node instanceof HTMLElement) window.touchTest.oldChoice = node; });
    await page.evaluate(() => window.touchTest.releaseRefresh());
    await expect(page.getByRole('status')).toContainText('題庫を削除した');
    // 保存・state更新は完了しても、押しているnative要素はkeyupまで交換しない。
    expect(await checkbox.evaluate(node => node === window.touchTest.oldChoice)).toBe(true);
    await page.keyboard.up('Space');
    await expect(checkbox).toBeChecked(); await expect(page.locator('.quiz-card')).toHaveCount(1);
    // Keyboardによってtouchの期限をリセットしない。
    await touch(checkbox.locator('..')); await expect(checkbox).toBeChecked();
    await page.evaluate(() => { window.touchTest.now = 250; });
    await touch(checkbox.locator('..')); await expect(checkbox).not.toBeChecked();
});

test('Space保留中に対象題庫自体が削除されても古いpatternを共有範囲へ戻さない', async ({ page }) => {
    const checkbox = await pendingDeletion(page, '連打検証');
    await checkbox.locator('..').tap(); await checkbox.focus(); await page.keyboard.down('Space');
    await page.evaluate(() => window.touchTest.releaseRefresh()); await expect(page.getByRole('status')).toContainText('題庫を削除した');
    await page.keyboard.up('Space'); await expect(page.locator('.quiz-card')).toHaveCount(1);
    const current = await page.locator('input[data-pattern-id]:checked').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-pattern-id')));
    await page.getByRole('button', { name: '共有URL・QRを表示', exact: true }).click();
    const url = new URL(await page.getByLabel('共有URL', { exact: true }).inputValue());
    const scope: unknown = JSON.parse(url.searchParams.get('scope') ?? 'null');
    expect(scope).toEqual(current);
});

test('Space保留中に別buttonを押すと失効した旧削除callbackを実行しない', async ({ page }) => {
    let dialogs = 0; page.on('dialog', () => { dialogs += 1; });
    const checkbox = await pendingDeletion(page);
    await checkbox.locator('..').tap(); await checkbox.focus(); await page.keyboard.down('Space');
    await page.evaluate(() => window.touchTest.releaseRefresh()); await expect(page.getByRole('status')).toContainText('題庫を削除した');
    await page.locator('.quiz-card').filter({ hasText: '削除対象' }).getByRole('button', { name: 'この題庫を削除', exact: true }).click();
    await expect(page.locator('.quiz-card')).toHaveCount(1); expect(dialogs).toBe(1);
    await page.keyboard.up('Space'); await checkbox.focus(); await page.keyboard.press('Space');
    await expect(checkbox).toBeChecked();
});

for (const signal of ['blur', 'hidden'] as const) test(`Space中の${signal}は再描画の保留を解除し、次のkeyboard操作を妨げない`, async ({ page }) => {
    const checkbox = await pendingDeletion(page);
    await checkbox.locator('..').tap(); await checkbox.focus(); await page.keyboard.down('Space');
    await page.evaluate(() => window.touchTest.releaseRefresh());
    await expect(page.getByRole('status')).toContainText('題庫を削除した');
    await page.evaluate(signal => {
        if (signal === 'blur') window.dispatchEvent(new Event('blur'));
        else { Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); }
    }, signal);
    await expect(page.locator('.quiz-card')).toHaveCount(1);
    if (signal === 'hidden') await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' }); document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.keyboard.up('Space');
    const checked = await checkbox.isChecked();
    await checkbox.focus(); await page.keyboard.press('Space');
    await expect(checkbox).toBeChecked({ checked: !checked });
});
async function count(page: Page): Promise<number> {
    return page.evaluate(() => new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('bem130-quiz-web-v1'); open.onerror = () => reject(new Error('DB失敗'));
        open.onsuccess = () => { const db = open.result; const read = db.transaction('attempts').objectStore('attempts').count();
            read.onsuccess = () => { const value: unknown = read.result; db.close(); if (typeof value === 'number') resolve(value); else reject(new Error('count不正')); }; };
    }));
}
async function touch(target: Locator, fallback = false, cancel = false, move = false, detail = 1): Promise<void> {
    await target.evaluate((node, settings) => {
        const pointer = { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 7, clientX: 10, clientY: 10 };
        node.dispatchEvent(new PointerEvent('pointerdown', pointer));
        if (settings.move) node.dispatchEvent(new PointerEvent('pointermove', { ...pointer, clientY: 50 }));
        node.dispatchEvent(new PointerEvent(settings.cancel ? 'pointercancel' : 'pointerup', pointer));
        node.dispatchEvent(settings.fallback ? new MouseEvent('click', { bubbles: true, cancelable: true, detail: settings.detail }) : new PointerEvent('click', { ...pointer, detail: settings.detail }));
    }, { fallback, cancel, move, detail });
}
async function start(page: Page): Promise<void> {
    await page.goto('./'); await expect(page.getByRole('button', { name: 'クイズを開始', exact: true })).toBeEnabled();
    await page.getByLabel('学習・テスト', { exact: true }).selectOption('test'); await page.getByLabel('問題数', { exact: true }).fill('3');
    await page.getByRole('button', { name: 'クイズを開始', exact: true }).click(); await expect(page.locator('.choice')).toHaveCount(3);
}
test('touch burstは回答→次問→別問を跨いでも採点せず250ms境界で回復し旧callbackも拒否する', async ({ page }) => {
    await start(page); await page.locator('.choice').first().evaluate(node => { if (node instanceof HTMLElement) window.touchTest.oldChoice = node; });
    await touch(page.locator('.choice').first()); await expect(page.getByRole('button', { name: '次の問題', exact: true })).toBeVisible(); expect(await count(page)).toBe(1);
    await page.getByRole('button', { name: '次の問題', exact: true }).evaluate(node => { if (node instanceof HTMLElement) window.touchTest.oldNext = node; });
    await page.evaluate(() => { window.touchTest.now = 10; }); await touch(page.getByRole('button', { name: '次の問題', exact: true }), false, false, false, 0);
    await page.evaluate(() => { window.touchTest.now = 249; }); await touch(page.locator('.choice.correct'));
    await expect(page.getByRole('button', { name: '次の問題', exact: true })).toBeVisible(); expect(await count(page)).toBe(1);
    await page.evaluate(() => { window.touchTest.now = 250; }); await touch(page.getByRole('button', { name: '次の問題', exact: true }));
    await expect(page.getByRole('button', { name: '次の問題', exact: true })).toHaveCount(0);
    await page.locator('.question-text').evaluate(node => { node.setAttribute('data-preserved-question', 'second'); });
    await touch(page.locator('.choice').first());
    await page.evaluate(() => { window.touchTest.oldChoice?.click(); window.touchTest.oldNext?.click(); });
    expect(await count(page)).toBe(1); await expect(page.locator('.question-text')).toHaveAttribute('data-preserved-question', 'second');
    await page.evaluate(() => { window.touchTest.now = 500; }); await touch(page.locator('.choice').first(), true);
    await expect.poll(() => count(page)).toBe(2);
    // キーボード/AT detail=0はtouchの待機期間中でも通常操作できる。
    await page.getByRole('button', { name: '次の問題', exact: true }).press('Enter'); await expect(page.getByRole('button', { name: '次の問題', exact: true })).toHaveCount(0);
    await page.keyboard.press('1'); await expect.poll(() => count(page)).toBe(3);
});
test('実tapの初回回答は即受理し、cancel後の偽clickは採点せずcheckbox/summaryも重複を抑える', async ({ page }) => {
    await start(page); await touch(page.locator('.choice').first(), false, true); expect(await count(page)).toBe(0);
    await touch(page.locator('.choice').first(), false, false, true); expect(await count(page)).toBe(0);
    await page.locator('.choice').first().tap(); await expect.poll(() => count(page)).toBe(1);
    await page.getByRole('button', { name: '中断して結果を見る', exact: true }).click(); await page.getByRole('button', { name: 'メニューへ', exact: true }).click();
    await page.evaluate(() => { window.touchTest.now = 250; }); const box = page.getByRole('checkbox'); const initial = await box.isChecked();
    await page.locator('.pattern-choice').tap(); const checked = await box.isChecked(); expect(checked).toBe(!initial);
    await touch(page.locator('.pattern-choice')); expect(await box.isChecked()).toBe(checked);
    const summary = page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' });
    await page.evaluate(() => { window.touchTest.now = 500; }); await touch(summary); await touch(summary);
    await expect(summary.locator('..')).toHaveAttribute('open', '');
    // 通常mouse clickはtouch cooldownで抑止しない。
    await page.getByRole('button', { name: '選択を解除', exact: true }).click(); await expect(box).not.toBeChecked();
});
