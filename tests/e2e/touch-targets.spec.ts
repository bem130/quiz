import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

type ActivationTrace = { type: string; key: string; detail: number; pointerType: string; node: number; focus: number; prevented: boolean };
declare global { interface Window { touchKeyboardTrace: ActivationTrace[] } }

async function openSettings(page: Page): Promise<void> {
    const details = page.locator('details').filter({ has: page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' }) });
    if (await details.getAttribute('open') === null) await details.locator('summary').click();
}

async function area(locator: Locator, minimum: number): Promise<void> {
    const box = await locator.boundingBox();
    expect(box).not.toBeNull();
    expect(box?.width).toBeGreaterThanOrEqual(minimum - 0.1);
    expect(box?.height).toBeGreaterThanOrEqual(minimum - 0.1);
}

test.describe('文字倍率に依存しないtouch操作領域', () => {
    test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

    test('50/100/170%と縦横で選択・設定を操作し、文字倍率を保持する', async ({ page }, testInfo) => {
        await page.addInitScript(() => {
            window.touchKeyboardTrace = [];
            const ids = new WeakMap<Element, number>(); let next = 0;
            const id = (node: EventTarget | null): number => {
                if (!(node instanceof Element)) return 0;
                const known = ids.get(node); if (known !== undefined) return known;
                next += 1; ids.set(node, next); return next;
            };
            for (const type of ['keydown', 'keyup', 'click', 'change', 'focusin', 'focusout']) document.addEventListener(type, event => {
                const record: ActivationTrace = { type, key: event instanceof KeyboardEvent && event.key === ' ' ? 'Space' : '',
                    detail: event instanceof UIEvent ? event.detail : 0, pointerType: event instanceof PointerEvent ? event.pointerType : '',
                    node: id(event.target), focus: id(document.activeElement), prevented: false };
                window.touchKeyboardTrace.push(record); if (window.touchKeyboardTrace.length > 40) window.touchKeyboardTrace.shift();
                queueMicrotask(() => { record.prevented = event.defaultPrevented; });
            }, true);
        });
        await page.goto('./');
        await expect(page.getByRole('checkbox').first()).toBeEnabled();
        await expect(page.getByRole('checkbox').first()).not.toBeChecked();
        expect(await page.evaluate(() => matchMedia('(any-pointer: coarse)').matches)).toBe(true);
        let lastTap = -Infinity;
        for (const viewport of [{ width: 320, height: 700 }, { width: 844, height: 390 }]) {
            await page.setViewportSize(viewport);
            for (const scale of [50, 100, 170]) {
                await openSettings(page);
                await page.getByRole('button', { name: `UIスケール ${scale}%`, exact: true }).click();
                const row = page.locator('.pattern-choice').first();
                await area(row, 44);
                const checkbox = row.locator('input'); const checked = await checkbox.isChecked();
                // 別々の設定を試すタップを連打として送らない。境界値はtouch-activation.specで検査する。
                if (Number.isFinite(lastTap)) await page.waitForFunction(previous => performance.now() - previous >= 250, lastTap);
                await row.tap(); lastTap = await page.evaluate(() => performance.now());
                await expect(checkbox).toBeChecked({ checked: !checked });
                // Keyboard activation still reaches the same native checkbox.
                await page.evaluate(() => { window.touchKeyboardTrace = []; });
                await checkbox.focus(); await page.keyboard.press('Space');
                try { await expect(checkbox).toBeChecked({ checked }); }
                catch (error) {
                    const events = await page.evaluate(() => window.touchKeyboardTrace);
                    console.error('TAP_SPACE_DIAGNOSTIC', JSON.stringify({ viewport, scale, checked, events }));
                    await testInfo.attach(`tap-space-${viewport.width}-${scale}.json`, {
                        body: JSON.stringify(events, null, 2), contentType: 'application/json'
                    });
                    throw error;
                }
                const mode = page.getByLabel('学習・テスト', { exact: true });
                const count = page.getByLabel('問題数', { exact: true });
                await area(mode, 44); await area(count, 44);
                await mode.selectOption('test'); await count.fill('7'); await count.press('Tab');
                await expect(count).toHaveValue('7');
                await area(page.getByRole('button', { name: '全画面', exact: true }), 44);
                expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--text-scale'))).toBe(String(scale / 100 * 0.6));
                expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
                if (scale === 170 || scale === 50) await page.screenshot({ path: testInfo.outputPath(`${viewport.width}-${scale}.png`) });
            }
        }
    });

    test('小さい倍率でも草稿ツリーと短いボタンを押せて編集値を保存する', async ({ page }) => {
        await page.goto('./'); await expect(page.getByRole('button', { name: '草稿を編集', exact: true })).toBeEnabled();
        await openSettings(page);
        await page.getByRole('button', { name: 'UIスケール 50%', exact: true }).click();
        await page.getByRole('button', { name: '草稿を編集', exact: true }).click();
        const path = page.getByLabel('草稿のパス', { exact: true });
        for (const name of ['a.json', 'b.json']) {
            await path.fill(name); await page.getByRole('button', { name: '新規ファイル', exact: true }).click();
            await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
        }
        const source = page.getByLabel('問題JSONの編集', { exact: true });
        await source.fill('{"title":"編集中の文字"}');
        const first = page.getByRole('button', { name: 'a.json', exact: true });
        await area(first, 44); await first.tap();
        // 編集内容の保存とファイルの切替が完了するまでtreeのキー操作は無効。
        await expect(first).toHaveAttribute('aria-current', 'true');
        await expect(path).toHaveValue('a.json'); await expect(source).toBeEditable();
        const second = page.getByRole('button', { name: 'b.json', exact: true });
        await second.focus(); await page.keyboard.press('Enter');
        await expect(second).toHaveAttribute('aria-current', 'true');
        await expect(source).toHaveValue('{"title":"編集中の文字"}');
        for (const name of ['開く', '移動', '削除']) await area(page.getByRole('button', { name, exact: true }), 44);
    });
});

test('fine pointerでは文字を拡大せず選択行と設定に24px下限を確保する', async ({ page }) => {
    await page.goto('./'); await openSettings(page);
    await page.getByRole('button', { name: 'UIスケール 50%', exact: true }).click();
    await area(page.locator('.pattern-choice').first(), 24);
    await area(page.getByLabel('学習・テスト', { exact: true }), 24);
    await area(page.getByLabel('問題数', { exact: true }), 24);
});
