import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

function body(name: string, rows: number): string {
    return JSON.stringify({ version: 3, title: `題庫 ${name} ${rows}`, description: '同local IDと0件を確認する',
        table: Array.from({ length: rows }, (_, index) => ({ id: `r${index}`, term: `answer${index}` })),
        patterns: [...Array.from({ length: 40 }, (_, index) => ({ id: `p${index}`, label: `[範囲/はんい]${index}`, tokens: [{ type: 'hide', id: 'h', value: [{ type: 'key', field: 'term' }], answer: { mode: 'choice_from_entities' } }] })),
            { id: 'empty', label: '出題不能', tokens: [{ type: 'hide', id: 'h', value: ['同じ'], answer: { mode: 'choice_from_entities' } }] }]
    });
}
async function setup(page: Page): Promise<() => void> {
    let rows = 40;
    await page.route('**/quiz/entry.json', route => route.fulfill({ json: { version: 3, files: ['./data/menu-probe/a/b/one.json', './data/menu-probe/a/b/two.json'] } }));
    await page.route('**/quiz/data/menu-probe/a/b/one.json', route => route.fulfill({ contentType: 'application/json', body: body('one', rows) }));
    await page.route('**/quiz/data/menu-probe/a/b/two.json', route => route.fulfill({ contentType: 'application/json', body: body('two', 40) }));
    const entry = new URL('./entry.json', test.info().project.use.baseURL).href;
    await page.goto(`./?entry=${encodeURIComponent(entry)}`);
    await expect(page.getByRole('button', { name: 'クイズを開始', exact: true })).toBeEnabled();
    await expect(page.locator('[data-menu-capacity]')).toHaveText('選択範囲: 3200問');
    return () => { rows = 41; };
}
function scope(text: string): string[] {
    const value: unknown = JSON.parse(new URL(text).searchParams.get('scope') ?? 'null');
    if (!Array.isArray(value)) throw new Error('scope配列がない');
    const values: readonly unknown[] = value; const ids: string[] = [];
    for (const id of values) { if (typeof id !== 'string') throw new Error('不正なscope'); ids.push(id); }
    return ids;
}
async function shared(page: Page): Promise<string> {
    await page.getByRole('button', { name: '共有URL・QRを表示', exact: true }).click();
    const url = await page.getByLabel('共有URL', { exact: true }).inputValue();
    await page.getByRole('button', { name: '共有を閉じる', exact: true }).click(); return url;
}
test.use({ viewport: { width: 390, height: 844 } });

test('大きい題庫の件数・順序・別scoped ID・0件・folder・共有と明示scopeを維持する', async ({ page }) => {
    await setup(page);
    const cards = page.locator('.quiz-card'); await expect(cards).toHaveCount(2);
    for (const card of await cards.all()) { await expect(card.getByRole('checkbox')).toHaveCount(41); await expect(card.getByRole('checkbox').last()).toBeDisabled(); await expect(card.getByRole('checkbox').last()).not.toBeChecked(); await expect(card.locator('ruby')).toHaveCount(40); }
    await page.getByRole('button', { name: '選択を解除', exact: true }).click(); await expect(page.getByRole('button', { name: 'クイズを開始', exact: true })).toBeDisabled();
    const first = cards.first().getByRole('checkbox').first(); await first.focus(); await first.press('Space');
    await expect(page.locator('[data-menu-capacity]')).toHaveText('選択範囲: 40問'); await expect(cards.last().getByRole('checkbox').first()).not.toBeChecked(); await expect(first).toBeFocused();
    await cards.first().getByRole('button', { name: 'この題庫を選択', exact: true }).click();
    await expect(page.locator('[data-menu-capacity]')).toHaveText('選択範囲: 1600問');
    const one = await shared(page); expect(scope(one)).toHaveLength(40); expect(new Set(scope(one)).size).toBe(40);
    await page.getByRole('button', { name: 'すべて選択', exact: true }).click();
    const all = await shared(page); const ids = scope(all); expect(ids).toHaveLength(80); expect(ids.slice(0, 40)).toEqual(scope(one)); expect(new Set(ids).size).toBe(80);
    await page.reload(); await expect(page.locator('[data-menu-capacity]')).toHaveText('選択範囲: 3200問');
    // 全範囲のURL文字列は上で検証する。HTTP serverのheader上限に依存しない小scopeで再入する。
    const selected = new URL(all); selected.searchParams.set('scope', JSON.stringify(ids.slice(0, 1)));
    await page.goto(selected.href); await expect(page.locator('.quiz-card input:checked')).toHaveCount(1);
    await expect(page.locator('[data-menu-capacity]')).toHaveText('選択範囲: 40問');
    const empty = new URL(all); empty.searchParams.set('scope', '[]'); await page.goto(empty.href);
    await expect(page.locator('[data-menu-capacity]')).toHaveText('選択範囲: 0問'); await expect(page.locator('.quiz-card input:checked')).toHaveCount(0);
    await page.locator('summary').filter({ hasText: 'フォルダから範囲を選択' }).click();
    const folder = page.locator('details p').filter({ hasText: '/quiz/data/menu-probe/' }).first();
    await folder.getByRole('button', { name: 'このフォルダを選択', exact: true }).click();
    await expect(page.locator('[data-menu-capacity]')).toHaveText('選択範囲: 3200問');
    expect(scope(await shared(page))).toEqual(ids);
});

test('更新したpreparedの件数を使い、明示的な選択解除を復活させない', async ({ page }) => {
    const update = await setup(page); const one = page.locator('.quiz-card').filter({ hasText: '題庫 one' });
    await one.getByRole('button', { name: 'この題庫を選択', exact: true }).click();
    const summary = page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' }); await summary.click(); update();
    await page.getByRole('button', { name: '更新', exact: true }).click();
    await expect(one).toContainText('題庫 one 41'); await expect(page.locator('[data-menu-capacity]')).toHaveText('選択範囲: 1640問');
    await expect(one.locator('.pattern-choice').first()).toContainText('41問');
    await page.getByRole('button', { name: '選択を解除', exact: true }).click();
    await page.getByRole('button', { name: '更新', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('読み込んだ'); await expect(page.locator('[data-menu-capacity]')).toHaveText('選択範囲: 0問');
});
