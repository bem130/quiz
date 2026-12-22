import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';

const fixture = JSON.stringify({ version: 3, title: 'リロードの位置確認', description: '保存対象は位置と展開だけ',
    table: [{ id: 'a', term: 'A' }, { id: 'b', term: 'B' }],
    patterns: Array.from({ length: 60 }, (_, index) => ({ id: `p${index}`, label: `出題パターン ${index}`, tokens: [
        { type: 'hide', id: 'h', value: [{ type: 'key', field: 'term' }], answer: { mode: 'choice_from_entities' } }] })) });
const settings = 'ユーザー・表示・問題一覧';
const backup = 'バックアップ・復元';
async function settled(page: Page): Promise<void> {
    await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
}
async function ready(page: Page): Promise<void> {
    await expect(page.getByRole('checkbox')).toHaveCount(60);
    await expect(page.getByRole('button', { name: 'クイズを開始', exact: true })).toBeEnabled();
    await settled(page);
}
function detail(page: Page, label: string) { return page.locator('summary').filter({ hasText: label }).locator('..'); }
async function expand(page: Page, label: string): Promise<void> {
    const node = detail(page, label); if (await node.getAttribute('open') === null) await node.locator(':scope > summary').click();
}
async function position(page: Page) {
    return page.locator('[data-menu-scroll]').evaluateAll(nodes => nodes.map(node => {
        const box = node.getBoundingClientRect();
        const anchor = Array.from(node.querySelectorAll('[data-menu-anchor]')).find(child => child.getBoundingClientRect().bottom > box.top);
        return { key: node.getAttribute('data-ui-key'), top: node.scrollTop, left: node.scrollLeft,
            anchor: anchor?.getAttribute('data-ui-key') ?? null,
            offset: anchor === undefined ? null : anchor.getBoundingClientRect().top - box.top,
            height: node.clientHeight, scrollHeight: node.scrollHeight };
    }));
}
async function arrange(page: Page, mobile = false): Promise<void> {
    await expand(page, settings); await expand(page, backup);
    await page.getByLabel('新しいユーザー名', { exact: true }).fill('非保存の入力秘密');
    await page.evaluate(mobile => {
        for (const [key, top] of mobile ? [['menu-layout', 420]] : [['menu-scope', 420], ['menu-controls', 100]]) {
            const node = document.querySelector(`[data-ui-key="${key}"]`);
            if (node instanceof HTMLElement && typeof top === 'number') node.scrollTop = top;
        }
    }, mobile);
    await settled(page);
}
test.beforeEach(async ({ page, context }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await context.route('**/quiz/entry.json', route => route.fulfill({ json: { version: 3, files: ['./reload.json'] } }));
    await context.route('**/quiz/reload.json', route => route.fulfill({ contentType: 'application/json', body: fixture }));
});

for (const width of [1280, 390]) test(`${width}pxのリロードで展開とscrollだけを復元し、入力・focusは復元しない`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 }); await page.goto('./'); await ready(page);
    await expand(page, settings); await page.getByRole('button', { name: 'UIスケール 140%', exact: true }).click();
    await arrange(page, width < 900);
    await expect(page.getByLabel('新しいユーザー名', { exact: true })).toBeFocused();
    // Screenshot preparation also waits for fonts/layout. Measure after that on
    // both sides, so a pending native caret reveal is not mistaken for restore drift.
    await page.screenshot({ path: test.info().outputPath('before-reload.png') });
    const before = await position(page); expect(before.some(node => node.top > 0)).toBe(true);
    await page.reload(); await ready(page);
    await expect(detail(page, settings)).toHaveAttribute('open', ''); await expect(detail(page, backup)).toHaveAttribute('open', '');
    await page.screenshot({ path: test.info().outputPath('after-reload.png') });
    const after = await position(page);
    for (const previous of before) {
        const restored = after.find(node => node.key === previous.key);
        expect(Math.abs((restored?.top ?? -1) - previous.top)).toBeLessThanOrEqual(2);
        if (previous.anchor !== null && previous.offset !== null) {
            expect(restored?.anchor).toBe(previous.anchor);
            expect(Math.abs((restored?.offset ?? Infinity) - previous.offset)).toBeLessThanOrEqual(2);
        }
    }
    await expect(page.getByLabel('新しいユーザー名', { exact: true })).toHaveValue('');
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('BODY');
    expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--text-scale'))).toBe('0.84');
    const state: unknown = await page.evaluate((): unknown => history.state);
    expect(JSON.stringify(state)).not.toContain('非保存の入力秘密'); expect(JSON.stringify(state)).not.toContain('focus');
    await writeFile(test.info().outputPath('positions.json'), JSON.stringify({ before, after }), 'utf8');
});

test('別タブ・別共有URLと別ユーザーへ前のメニュー位置を転記しない', async ({ page }) => {
    await page.goto('./'); await ready(page); await arrange(page);
    // The same browser event used by a reload records this history entry only.
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
    const state: unknown = await page.evaluate((): unknown => history.state);
    expect(state).toHaveProperty('quizMenuReload');
    const opened = page.waitForEvent('popup'); await page.evaluate(() => { window.open(location.href, '_blank'); });
    const other = await opened; await ready(other);
    await expect(detail(other, settings)).not.toHaveAttribute('open', '');
    expect((await position(other)).every(node => node.top === 0)).toBe(true);
    // Even an explicitly carried history object must not cross URL boundaries.
    await other.evaluate(state => history.replaceState(state, '', '?entry=https%3A%2F%2Fexample.invalid%2Fother.json'), state);
    await other.route('https://example.invalid/other.json', route => route.fulfill({ status: 404, body: 'not found' }));
    await other.reload(); await ready(other);
    await expect(detail(other, settings)).not.toHaveAttribute('open', '');
    await expand(other, settings); await other.getByLabel('新しいユーザー名', { exact: true }).fill('別の利用者');
    await other.getByRole('button', { name: 'ユーザーを追加', exact: true }).click();
    await expect(other.getByRole('option', { name: '別の利用者', exact: true })).toHaveCount(1);
    await expect(page.getByRole('option', { name: '別の利用者', exact: true })).toHaveCount(0);
    await page.reload(); await ready(page);
    await expect(detail(page, settings)).not.toHaveAttribute('open', '');
    expect((await position(page)).every(node => node.top === 0)).toBe(true);
});

for (const action of ['restore', 'reset'] as const) test(`${action}成功時はreload用の位置も破棄する`, async ({ page }) => {
    await page.goto('./'); await ready(page); await arrange(page);
    let bytes: Buffer | undefined;
    if (action === 'restore') {
        const download = page.waitForEvent('download');
        await page.getByRole('button', { name: '完全バックアップをダウンロード', exact: true }).click();
        const path = await (await download).path(); if (!path) throw new Error('backup missing'); bytes = await readFile(path);
    }
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
    page.once('dialog', async dialog => { await dialog.accept(); });
    if (bytes) await page.getByLabel('復元するバックアップ', { exact: true }).setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: bytes });
    else await page.getByRole('button', { name: '新サイトの全データを削除', exact: true }).click();
    await expect(page.getByRole('status')).toContainText(action === 'restore' ? 'バックアップを復元した' : '新サイトの全保存データを削除した');
    expect(await page.evaluate(() => { const state: unknown = history.state; return typeof state === 'object' && state !== null && Object.hasOwn(state, 'quizMenuReload'); })).toBe(false);
    await expect(detail(page, settings)).not.toHaveAttribute('open', '');
    await page.reload(); await ready(page);
    await expect(detail(page, settings)).not.toHaveAttribute('open', '');
    expect((await position(page)).every(node => node.top === 0)).toBe(true);
});

test('不正なhistory stateは通常起動を妨げず無視する', async ({ page }) => {
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => history.replaceState({ quizMenuReload: { version: 1, href: location.href, userId: 'unknown',
        details: [['broken', true]], scroll: [['broken', { top: 'wrong', left: 0, anchors: [], offset: 0 }]], windowX: 0, windowY: 0 } }, ''));
    await page.goto('./'); await ready(page); expect(errors).toEqual([]);
    await expect(detail(page, settings)).not.toHaveAttribute('open', '');
});

test('再読み込み後の通信中に利用者が操作した新しい位置と展開を旧snapshotへ戻さない', async ({ page }) => {
    await page.goto('./'); await ready(page); await arrange(page);
    let release = (): void => undefined; let requested = (): void => undefined;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const pending = new Promise<void>(resolve => { requested = resolve; });
    await page.route('**/quiz/entry.json', async route => {
        requested(); await gate; await route.fulfill({ json: { version: 3, files: ['./reload.json'] } });
    });
    try {
        await page.reload({ waitUntil: 'domcontentloaded' }); await pending;
        await expect(page.getByRole('button', { name: 'クイズを開始', exact: true })).toBeDisabled();
        await expand(page, settings);
        const scope = page.locator('[data-ui-key=menu-scope]');
        const chosen = await scope.evaluate(node => { node.scrollTop = 80; return node.scrollTop; });
        expect(chosen).toBeGreaterThan(0);
        release(); await ready(page);
        // アンカーの相対位置を復元する際のサブピクセル丸めは通常の再読込と同じ許容幅とする。
        expect(Math.abs(await scope.evaluate(node => node.scrollTop) - chosen)).toBeLessThanOrEqual(2);
        await expect(detail(page, settings)).toHaveAttribute('open', '');
        await expect(detail(page, backup)).not.toHaveAttribute('open', '');
    } finally { release(); }
});
