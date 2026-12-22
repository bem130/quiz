import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';

declare global { interface Window { zoomReleaseLock: boolean } }
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 400"><defs><linearGradient id="g"><stop offset="0" stop-color="white"/><stop offset="1" stop-color="blue"/></linearGradient><path id="p" d="M10 10H790V390H10Z"/></defs><use href="#p" fill="url(#g)"/><text x="100" y="180" font-size="18">NH2 small text</text></svg>';
async function open(page: Page, kind: 'svg' | 'smiles' | 'text' | 'file' | 'small' = 'svg'): Promise<void> {
    const figure = kind === 'text' ? '文字だけ' : kind === 'smiles' ? { type: 'smiles', value: 'C1=CC=CC=C1O' } : kind === 'file' ? { type: 'svg', src: './zoom.svg', alt: 'file構造図' } : kind === 'small' ? { type: 'svg', value: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><defs><text id="unused">not visible</text></defs><circle cx="12" cy="12" r="10"/></svg>', alt: '小さい円' } : { type: 'svg', value: svg, alt: '細かい構造図' };
    const otherFigure = typeof figure === 'string' ? '別の文字' : kind === 'file' || kind === 'small' ? figure : kind === 'smiles' ? { type: 'smiles', value: 'C1=CC=CC=C1N' } : { ...figure, value: svg.replace('NH2 small text', 'OH small text') };
    const body = JSON.stringify({ version: 3, title: '図の拡大', description: '独立操作', table: [{ id: 'a', term: 'A', figure }, { id: 'b', term: 'B', figure: otherFigure }],
        patterns: [{ id: 'p', tokens: [{ type: 'key', field: 'figure' }, { type: 'hide', id: 'h', value: [{ type: 'key', field: 'term' }], answer: { mode: 'choice_from_entities' } }] },
            { id: 'figures', tokens: ['図を選ぶ ', { type: 'hide', id: 'h', value: [{ type: 'key', field: 'figure' }], answer: { mode: 'choice_from_entities' } }] }] });
    await page.route('**/quiz/entry.json', route => route.fulfill({ json: { version: 3, files: ['./zoom.json'] } }));
    await page.route('**/quiz/zoom.json', route => route.fulfill({ contentType: 'application/json', body }));
    await page.goto('./'); await expect(page.getByRole('button', { name: 'クイズを開始', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: '選択を解除', exact: true }).click();
    await page.locator('.pattern-choice').first().getByRole('checkbox').check();
    await page.getByLabel('学習・テスト', { exact: true }).selectOption('test');
    await page.getByLabel('問題数', { exact: true }).fill('1');
}
async function attempts(page: Page): Promise<number> {
    return storeCount(page, 'attempts');
}
async function storeCount(page: Page, store: string): Promise<number> {
    return page.evaluate(name => new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('bem130-quiz-web-v1'); open.onerror = () => reject(new Error('DBを開けない'));
        open.onsuccess = () => { const db = open.result; const read = db.transaction(name).objectStore(name).count(); read.onsuccess = () => { db.close(); resolve(read.result); }; read.onerror = () => { db.close(); reject(new Error('履歴を読めない')); }; };
    }), store);
}
test.use({ viewport: { width: 320, height: 568 }, hasTouch: true });

test('問題文の図を拡大しても回答せず、倍率・回転・Escape・focusを保持する', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'ダークテーマ', exact: true }).click();
    await page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' }).click();
    await page.getByRole('button', { name: 'UIスケール 170%', exact: true }).click();
    await page.getByRole('button', { name: 'クイズを開始', exact: true }).click();
    const original = page.locator('.question-text svg'); await expect(original).toBeVisible();
    const oldWidth = await original.evaluate(node => node.getBoundingClientRect().width);
    const opener = page.getByRole('button', { name: /問題文の図：細かい構造図を拡大/u });
    await opener.tap();
    const openedAt = await page.evaluate(() => performance.now());
    const dialog = page.getByRole('dialog', { name: '問題文の図：細かい構造図', exact: true }); await expect(dialog).toBeVisible();
    await opener.evaluate(node => { if (!(node instanceof HTMLButtonElement)) throw new Error('拡大buttonがない'); node.click(); node.click(); }); await expect(page.locator('.figure-zoom-dialog')).toHaveCount(1);
    await page.keyboard.press('1'); expect(await attempts(page)).toBe(0);
    const range = dialog.getByLabel('図の拡大率', { exact: true }); await range.focus(); await range.press('End'); await expect(range).toHaveValue('400');
    expect(await dialog.locator('svg').evaluate(node => node.getBoundingClientRect().width)).toBeGreaterThan(oldWidth);
    expect(await page.evaluate(() => { const ids = [...document.querySelectorAll('[id]')].map(n => n.id); return new Set(ids).size === ids.length; })).toBe(true);
    expect(await dialog.locator('use').getAttribute('href')).not.toBe(await original.locator('use').getAttribute('href'));
    await page.setViewportSize({ width: 568, height: 320 }); await expect(range).toHaveValue('400');
    for (let index = 0; index < 9; index += 1) { await page.keyboard.press('Tab'); expect(await dialog.evaluate(node => node.contains(document.activeElement))).toBe(true); }
    await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0); await expect(opener).toBeFocused(); expect(await attempts(page)).toBe(0);
    // 回転やキー操作の所要時間に依存せず、誤連打防止の250msを過ぎてから独立した解答を行う。
    await page.waitForFunction(start => performance.now() - start >= 250, openedAt);
    await page.locator('.choice').first().tap(); await expect(page.getByRole('button', { name: '次の問題', exact: true })).toBeEnabled(); expect(await attempts(page)).toBe(1);
});

test('選択肢の拡大は回答buttonの外にあり、保存待ちも回答を増やさない', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: '選択を解除', exact: true }).click(); await page.locator('.pattern-choice').last().getByRole('checkbox').check();
    await page.getByRole('button', { name: 'クイズを開始', exact: true }).click();
    const opener = page.getByRole('button', { name: /選択肢1の図：細かい構造図を拡大/u }); await expect(opener).toBeVisible();
    expect(await opener.evaluate(node => node.parentElement?.closest('button') === null)).toBe(true);
    await opener.tap(); await expect(page.getByRole('dialog')).toBeVisible(); expect(await attempts(page)).toBe(0);
    await page.keyboard.press('Escape');
    await page.evaluate(() => new Promise<void>((resolve, reject) => {
        window.zoomReleaseLock = false; const open = indexedDB.open('bem130-quiz-web-v1'); open.onerror = () => reject(new Error('lockを開けない'));
        open.onsuccess = () => { const db = open.result; const tx = db.transaction('attempts', 'readonly'); tx.oncomplete = () => db.close(); let ready = false;
            const read = (): void => { const request = tx.objectStore('attempts').count(); request.onsuccess = () => { if (!ready) { ready = true; resolve(); } if (!window.zoomReleaseLock) read(); }; }; read(); };
    }));
    try {
        await page.locator('.choice').first().click(); await expect(page.locator('.choice').first()).toBeDisabled();
        await opener.click(); await expect(page.getByRole('dialog')).toBeVisible(); await page.keyboard.press('2');
    } finally { await page.evaluate(() => { window.zoomReleaseLock = true; }); }
    await expect(page.getByRole('button', { name: '次の問題', exact: true })).toBeEnabled(); await expect(page.getByRole('dialog')).toHaveCount(0); expect(await attempts(page)).toBe(1);
    await expect(page.getByRole('button', { name: /選択肢1の解説図：細かい構造図を拡大/u })).toBeVisible();
});

test('文字だけでは操作を増やさず、SMILES拡大は描画・通信を繰り返さない', async ({ page }) => {
    await open(page, 'text'); await page.getByRole('button', { name: 'クイズを開始', exact: true }).click(); await expect(page.locator('.figure-zoom-open')).toHaveCount(0);
    await page.getByRole('button', { name: '中断して結果を見る', exact: true }).click(); await page.getByRole('button', { name: 'メニューへ', exact: true }).click();
    await page.reload();
    // 別のfresh pageで同じ実fixture境界を使い、RDKit実描画を検証する。
    const fresh = await page.context().browser()?.newContext({ viewport: { width: 320, height: 568 }, hasTouch: true });
    if (!fresh) throw new Error('検証用browserがない');
    const other = await fresh.newPage(); const requests: string[] = [];
    other.on('request', request => { if (/wasm|chemistry/u.test(request.url())) requests.push(request.url()); });
    await open(other, 'smiles'); await other.getByRole('button', { name: 'クイズを開始', exact: true }).click();
    const opener = other.getByRole('button', { name: /問題文の図：化学構造/u }); await expect(opener).toBeVisible({ timeout: 30_000 });
    const count = requests.length; await opener.click(); await expect(other.getByRole('dialog').locator('svg')).toHaveCount(1); await other.getByRole('button', { name: '拡大', exact: true }).click();
    await other.getByRole('button', { name: '拡大を閉じる', exact: true }).click(); expect(requests.length).toBe(count); expect(await attempts(other)).toBe(0);
    await fresh.close();
});

test('保存済みfile SVGの拡大をoffline相当の取得待ち中にも使え、更新後の操作は重複しない', async ({ page }) => {
    await page.route('**/quiz/zoom.svg', route => route.fulfill({ contentType: 'image/svg+xml', body: svg }));
    await open(page, 'file'); await page.getByRole('button', { name: 'クイズを開始', exact: true }).click();
    await expect(page.getByRole('button', { name: /問題文の図：file構造図を拡大/u })).toBeVisible();
    await expect.poll(() => storeCount(page, 'assets')).toBe(1);
    const pending: Route[] = [];
    await page.route('**/quiz/zoom.svg', route => { pending.push(route); });
    await page.reload(); await expect(page.getByRole('button', { name: 'クイズを開始', exact: true })).toBeEnabled(); await page.getByRole('button', { name: 'クイズを開始', exact: true }).click();
    const opener = page.getByRole('button', { name: /問題文の図：file構造図を拡大/u }); await expect(opener).toBeVisible();
    await expect.poll(() => pending.length).toBeGreaterThan(0);
    await opener.click(); await expect(page.getByRole('dialog').locator('text')).toHaveText('NH2 small text'); await page.keyboard.press('Escape');
    const request = pending.at(0); if (!request) throw new Error('保留したSVG取得がない');
    await request.fulfill({ contentType: 'image/svg+xml', body: svg.replace('NH2 small text', 'REFRESHED') });
    await expect(page.locator('.question-text svg text')).toHaveText('REFRESHED'); await expect(opener).toHaveCount(1);
    await opener.click(); await expect(page.getByRole('dialog').locator('text')).toHaveText('REFRESHED'); expect(await attempts(page)).toBe(0);
});

test('自然寸法で収まる小さな図では拡大操作を表示しない', async ({ page }) => {
    await open(page, 'small'); await page.getByRole('button', { name: 'クイズを開始', exact: true }).click();
    await expect(page.locator('.question-text svg')).toBeVisible();
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => { requestAnimationFrame(() => resolve()); })));
    await expect(page.locator('.figure-zoom-open')).toBeHidden(); expect(await attempts(page)).toBe(0);
});
