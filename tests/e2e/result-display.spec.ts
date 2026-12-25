import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
declare global { interface Window { resultDisplayCopy: string } }
const quiz = JSON.stringify({ version: 3, title: '結果表示の確認', description: '正答文字を表示する', table: ['A', 'B', 'C'].map(id => ({ id, term: id })),
    patterns: [{ id: 'p', tokens: ['選ぶ文字: ', { type: 'key', field: 'term' }, { type: 'hide', id: 'h', value: [{ type: 'key', field: 'term' }], answer: { mode: 'choice_from_entities' } }] }] });
test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => { window.resultDisplayCopy = ''; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string): Promise<void> => { window.resultDisplayCopy = text; return Promise.resolve(); } } }); });
    await page.route('**/quiz/entry.json', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ version: 3, files: ['./result-display.json'] }) }));
    await page.route('**/quiz/result-display.json', route => route.fulfill({ contentType: 'application/json', body: quiz }));
});
async function start(page: Page, count: number): Promise<void> {
    await page.goto('./'); await page.getByRole('checkbox').check();
    await expect(page.getByRole('button', { name: 'クイズを開始', exact: true })).toBeEnabled();
    await page.getByLabel('学習・テスト', { exact: true }).selectOption('test'); await page.getByLabel('問題数', { exact: true }).fill(String(count));
    await page.getByRole('button', { name: 'クイズを開始', exact: true }).click(); await expect(page.locator('.question-text')).toBeVisible();
}
async function correct(page: Page): Promise<string> {
    const text = await page.locator('.question-text').textContent(); const value = text?.match(/[ABC]/u)?.[0]; if (!value) throw new Error('正答文字なし'); return value;
}
async function next(page: Page): Promise<void> { await page.getByRole('button', { name: '次の問題', exact: true }).click(); }

test('誤答と分からないの近い選択・スキップは区別して表示し、JSONの記録値は保持する', async ({ page }) => {
    await start(page, 3);
    const answer = await correct(page); const incorrect = ['A', 'B', 'C'].find(value => value !== answer); if (!incorrect) throw new Error('選択肢なし');
    await page.locator('.choice').filter({ hasText: new RegExp(`${incorrect}$`, 'u') }).click(); await next(page);
    const nearest = await correct(page); await page.getByRole('button', { name: '分からない', exact: true }).click();
    await page.locator('.choice').filter({ hasText: new RegExp(`${nearest}$`, 'u') }).click(); await next(page);
    await page.getByRole('button', { name: '分からない', exact: true }).click(); await page.getByRole('button', { name: '近い選択肢を選ばずスキップ', exact: true }).click(); await next(page);
    await expect(page.getByRole('heading', { name: '結果', exact: true })).toBeVisible();
    await expect(page.getByText('終了理由: 指定した問題数に到達', { exact: true })).toBeVisible();
    const outcomes = page.locator('.result-outcome'); await expect(outcomes).toHaveText(['不正解', '分からない（近い選択肢を記録・正誤判定なし）', '分からない（選択肢を選ばずスキップ）']);
    await expect(page.locator('.app-view main')).toContainText('正答 0 / 回答 3'); await expect(page.locator('.app-view main')).toContainText('分からない 2件');
    await expect(page.locator('.result-item').nth(1)).toContainText('近いと思った選択肢（正誤判定なし）:');
    await page.getByRole('button', { name: '結果JSONをコピー', exact: true }).click(); const copy = await page.evaluate(() => window.resultDisplayCopy);
    expect(copy).toContain('"result": "wrong"'); expect(copy.match(/"result": "idk"/gu)).toHaveLength(2);
    const data: unknown = JSON.parse(copy);
    expect(data).toMatchObject({ format: 'quiz-result', version: 2, answers: [
        { result: 'wrong', selected: expect.any(Number), nearby: null },
        { result: 'idk', selected: null, nearby: expect.any(Number) },
        { result: 'idk', selected: null, nearby: null },
    ] });
    expect(copy).not.toContain('nearestOptionId');
    expect(copy).not.toContain('指定した問題数に到達');
});

test('正答の強弱は部分点や誤答にせず、復習推奨を表示し両方を正答へ集計する', async ({ page }) => {
    // Dateだけを固定し、IDB/RAF/保存処理は実物を使う。二問目だけ長い回答時間にする。
    const time = Date.parse('2030-01-01T00:00:00Z'); await page.clock.setFixedTime(new Date(time)); await start(page, 2);
    await page.clock.setFixedTime(new Date(time + 1000)); await page.locator('.choice').filter({ hasText: new RegExp(`${await correct(page)}$`, 'u') }).click(); await next(page);
    await page.clock.setFixedTime(new Date(time + 11000)); await page.locator('.choice').filter({ hasText: new RegExp(`${await correct(page)}$`, 'u') }).click(); await next(page);
    await expect(page.locator('.result-outcome')).toHaveText(['正解', '正解（復習推奨）']);
    await expect(page.locator('.app-view main')).toContainText('正答 2 / 回答 2');
    await page.getByRole('button', { name: '結果JSONをコピー', exact: true }).click(); const copy = await page.evaluate(() => window.resultDisplayCopy);
    expect(copy).toContain('"result": "strong"'); expect(copy).toContain('"result": "weak"');
    expect(copy).not.toContain('復習推奨');
});

test('未回答の中断も生の終了enumを出さず、再挑戦操作を利用できる', async ({ page }) => {
    await start(page, 3); await page.getByRole('button', { name: '中断して結果を見る', exact: true }).click();
    await expect(page.getByText('終了理由: 中断した', { exact: true })).toBeVisible(); await expect(page.locator('.result-outcome')).toHaveCount(0);
    await page.getByRole('button', { name: '同じ設定で再挑戦', exact: true }).click(); await expect(page.locator('.question-text')).toBeVisible();
});
