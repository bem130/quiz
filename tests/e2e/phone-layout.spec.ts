import { expect, test } from '@playwright/test';
import type { Locator } from '@playwright/test';

function definition(): string {
    const table = Array.from({ length: 4 }, (_, index) => ({ id: `row${index}`, figure: { type: 'svg',
        value: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 400"><rect width="800" height="400" fill="white"/><text x="100" y="200" font-size="30">figure ${index}</text></svg>`, alt: `図${index}` } }));
    return JSON.stringify({ version: 3, title: '図4択と長い解説', description: 'スクロールして解説を読む', table,
        patterns: [{ id: 'p', tokens: ['図を選ぶ ', { type: 'hide', id: 'h', value: [{ type: 'key', field: 'figure' }], answer: { mode: 'choice_from_entities' } }],
            tips: [{ id: 'explanation', tokens: ['解説先頭 ', '構造式を識別するための説明。'.repeat(40), ' 解説末尾'] }] }] });
}

async function hitLastLine(target: Locator): Promise<void> {
    await target.evaluate(async () => { await document.fonts.ready; });
    await target.scrollIntoViewIfNeeded();
    // 複数行のインライン要素全体を囲む矩形には、折り返し前後の空白も含まれる。
    // 最後の行で実際に文字が描画された矩形を使い、隠れていないことを確かめる。
    await expect.poll(() => target.evaluate(node => {
        const range = document.createRange();
        range.selectNodeContents(node);
        const rect = [...range.getClientRects()].filter(box => box.width > 0 && box.height > 0).at(-1);
        if (!rect) return false;
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return hit !== null && (node === hit || node.contains(hit));
    })).toBe(true);
}

for (const config of [{ width: 320, height: 568, scale: 100 }, { width: 320, height: 568, scale: 170 }, { width: 390, height: 844, scale: 140 }]) {
    test(`縦持ち${config.width}x${config.height}/${config.scale}%の図4択後も解説末尾と履歴へ届く`, async ({ page }) => {
        await page.setViewportSize(config);
        await page.route('**/quiz/entry.json', route => route.fulfill({ json: { version: 3, files: ['./phone.json'] } }));
        await page.route('**/quiz/phone.json', route => route.fulfill({ contentType: 'application/json', body: definition() }));
        await page.goto('./');
        await page.getByRole('checkbox').check();
        await expect(page.getByRole('button', { name: 'クイズを開始', exact: true })).toBeEnabled();
        await page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' }).click();
        await page.getByRole('button', { name: `UIスケール ${config.scale}%`, exact: true }).click();
        await page.getByLabel('学習・テスト', { exact: true }).selectOption('test');
        await page.getByLabel('問題数', { exact: true }).fill('1');
        await page.getByRole('button', { name: 'クイズを開始', exact: true }).click();
        const choices = page.locator('.choice');
        await expect(choices.locator('svg')).toHaveCount(4);
        for (let i = 0; i < 4; i += 1) await choices.nth(i).click({ trial: true });
        // 誤答を確実に作り、展開した履歴も検証する。正答の位置は乱数へ依存する。
        await page.getByRole('button', { name: '分からない', exact: true }).click();
        await page.getByRole('button', { name: '近い選択肢を選ばずスキップ', exact: true }).click();
        await expect(page.getByRole('button', { name: '次の問題', exact: true })).toBeEnabled();
        const body = page.locator('.explanation-section .side-section-body');
        expect(await body.evaluate(node => node.clientHeight)).toBeGreaterThan(24);
        // 最後のtokenだけを辿り、外側をscrollして末尾が実際に見えることを調べる。
        const last = body.locator(':scope > .token-content > .rich-text').last();
        await expect(last).toContainText('解説末尾');
        await hitLastLine(last);
        expect(await body.evaluate(node => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);
        await page.getByRole('button', { name: '開く', exact: true }).click();
        const history = page.locator('.mistake-list');
        await expect(history.locator('li')).toHaveCount(1);
        expect(await history.evaluate(node => node.clientHeight)).toBeGreaterThan(24);
        expect(await history.evaluate(node => node.clientHeight)).toBeLessThanOrEqual(config.height * 0.4 + 1);
        await page.getByRole('button', { name: '閉じる', exact: true }).click();
        await expect(history).toHaveCount(0);
        await page.getByRole('button', { name: '次の問題', exact: true }).click();
        await expect(page.getByRole('heading', { name: '結果', exact: true })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(config.width);
    });
}
