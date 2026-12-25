import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

declare global { interface Window { resultListTest: { pause: boolean; pending: (() => void)[]; copied: string; oldList: Element | null } } }
async function open(page: Page, count: number, pause = false): Promise<void> {
    await page.addInitScript(value => {
        window.resultListTest = { pause: value, pending: [], copied: '', oldList: null };
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string): Promise<void> => { window.resultListTest.copied = text; return Promise.resolve(); } } });
        const original = window.requestAnimationFrame.bind(window);
        // 描画taskの待機境界だけを止める。出題・保存・結果は実アプリ/実IndexedDBを使う。
        window.requestAnimationFrame = callback => original(time => {
            if (window.resultListTest.pause && document.querySelector('.result-list')) window.resultListTest.pending.push(() => callback(time));
            else callback(time);
        });
    }, pause);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200"><circle cx="200" cy="100" r="90"/><text x="100" y="100">図の文字</text></svg>';
    await page.route('**/quiz/entry.json', route => route.fulfill({ json: { version: 3, files: ['./result-long.json'] } }));
    await page.route('**/quiz/result-long.json', route => route.fulfill({ json: {
        version: 3, title: '長い結果', description: 'fixture',
        table: Array.from({ length: count }, (_, index) => ({ id: `row-${index}`, prompt: `[設問/せつもん]{${index}/注記}${index}`, answer: `解答${index}`, formula: `$\\frac{x^{${index + 1}}}{\\sqrt{1+x^2}}$`, figure: { type: 'svg', value: svg, alt: '確認図' }, molecule: { type: 'smiles', value: 'CCO' } })),
        patterns: [{ id: 'p', tokens: [{ type: 'key', field: 'prompt' }, { type: 'key', field: 'formula' }, { type: 'key', field: 'figure' }, { type: 'key', field: 'molecule' }, { type: 'hide', id: 'h', value: [{ type: 'key', field: 'answer' }], answer: { mode: 'choice_from_entities' } }] }]
    } }));
    await page.goto('./'); await page.getByRole('checkbox').check();
    await expect(page.getByRole('button', { name: 'クイズを開始', exact: true })).toBeEnabled();
    if (page.viewportSize()?.width === 320) {
        const summary = page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' });
        if (await summary.locator('..').getAttribute('open') === null) await summary.click();
        await page.getByRole('button', { name: 'UIスケール 170%', exact: true }).click();
    }
    await page.getByLabel('学習・テスト', { exact: true }).selectOption('test'); await page.getByLabel('問題数', { exact: true }).fill(String(count));
    await page.getByRole('button', { name: 'クイズを開始', exact: true }).click();
    await page.evaluate(async total => {
        const wait = async (predicate: () => boolean): Promise<void> => {
            const started = performance.now();
            while (!predicate()) { if (performance.now() - started > 60_000) throw new Error('回答画面の待機timeout'); await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); }
        };
        const click = (name: string): void => { const button = [...document.querySelectorAll('button')].find(node => node.textContent === name); if (!button) throw new Error(`${name}がない`); button.click(); };
        for (let index = 0; index < total; index += 1) {
            await wait(() => document.querySelector('.choice:not(:disabled)') !== null);
            click('分からない'); await wait(() => [...document.querySelectorAll('button')].some(node => node.textContent === '近い選択肢を選ばずスキップ')); click('近い選択肢を選ばずスキップ');
            await wait(() => [...document.querySelectorAll('button')].some(node => node.textContent === '次の問題' && !node.disabled)); click('次の問題');
        }
    }, count);
    await expect(page.getByRole('heading', { name: '結果', exact: true })).toBeVisible();
}

test.use({ viewport: { width: 390, height: 844 } });
test('10問は全表示し、100問も自動追加後に全表現と順番を保つ', async ({ page }) => {
    await open(page, 10); await expect(page.locator('.result-item')).toHaveCount(10); await expect(page.getByRole('button', { name: 'すべて表示', exact: true })).toHaveCount(0);
    await page.goto('about:blank'); await open(page, 100); await expect(page.locator('.result-item')).toHaveCount(100); await expect(page.locator('.result-list')).toHaveAttribute('aria-busy', 'false');
    await expect(page.locator('.result-item .katex')).toHaveCount(100); await expect(page.locator('.result-item ruby')).toHaveCount(100); await expect(page.locator('.result-item .gloss')).toHaveCount(100);
    await expect(page.locator('.result-item svg')).toHaveCount(300, { timeout: 30_000 });
    await page.getByRole('button', { name: '結果JSONをコピー', exact: true }).click();
    const rows = await page.evaluate((): string[] => { const raw: unknown = JSON.parse(window.resultListTest.copied); if (!raw || typeof raw !== 'object' || !('answers' in raw) || !Array.isArray(raw.answers)) throw new Error('結果JSONがない'); return raw.answers.map((answer: unknown) => { if (!answer || typeof answer !== 'object' || !('rowNumber' in answer) || typeof answer.rowNumber !== 'number') throw new Error('行番号がない'); return String(answer.rowNumber - 1); }); });
    const displayed = await page.locator('.result-item .gloss-base').allTextContents(); expect(displayed).toEqual(rows);
    await page.getByRole('button', { name: 'ダークテーマ', exact: true }).click(); await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark'); await expect(page.locator('.result-item')).toHaveCount(100);
});

test('準備中の全体copy・keyboard全表示は履歴とfocusと出典を維持する', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await open(page, 30, true); await expect(page.locator('.result-item')).toHaveCount(10); await expect(page.locator('.result-list')).toHaveAttribute('aria-busy', 'true');
    await page.getByRole('button', { name: '結果JSONをコピー', exact: true }).click(); expect(await page.evaluate(() => { const value: unknown = JSON.parse(window.resultListTest.copied); return typeof value === 'object' && value !== null && 'answers' in value && Array.isArray(value.answers) ? value.answers.length : -1; })).toBe(30);
    const all = page.getByRole('button', { name: 'すべて表示', exact: true }); expect(await all.evaluate(node => node.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    await all.focus(); const scroll = await page.evaluate(() => window.scrollY); await all.press('Enter'); await expect(page.locator('.result-item')).toHaveCount(30);
    await expect(page.getByRole('button', { name: 'すべて表示済み', exact: true })).toBeFocused(); expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const last = page.locator('.result-item').last(); await last.locator('summary').click(); await last.getByRole('button', { name: '出典をコピー', exact: true }).first().click(); expect(await page.evaluate(() => window.resultListTest.copied)).toContain('result-long.json');
    await page.getByRole('button', { name: '間違えた問題を再挑戦', exact: true }).click(); await expect(page.locator('.question-text')).toBeVisible();
});

for (const mode of ['beforeprint', 'Control+f', 'Meta+f', '離脱'] as const) test(`${mode}で全表示または中断し、既定動作を抑止しない`, async ({ page }) => {
    await open(page, 30, true); await expect(page.locator('.result-item')).toHaveCount(10);
    if (mode === '離脱') {
        await page.evaluate(() => { window.resultListTest.oldList = document.querySelector('.result-list'); }); await page.getByRole('button', { name: 'メニューへ', exact: true }).click();
        await expect(page.getByRole('button', { name: 'クイズを開始', exact: true })).toBeVisible();
        await page.evaluate(() => { window.resultListTest.pause = false; for (const callback of window.resultListTest.pending.splice(0)) callback(); });
        expect(await page.evaluate(() => window.resultListTest.oldList?.children.length)).toBe(10); await expect(page.locator('.result-item')).toHaveCount(0);
    } else {
        const prevented = await page.evaluate(value => { const event = value === 'beforeprint' ? new Event('beforeprint', { cancelable: true }) : new KeyboardEvent('keydown', { key: 'f', ctrlKey: value.startsWith('Control'), metaKey: value.startsWith('Meta'), cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; }, mode);
        expect(prevented).toBe(false); await expect(page.locator('.result-item')).toHaveCount(30); await expect(page.locator('.result-list')).toHaveAttribute('aria-busy', 'false');
    }
});
