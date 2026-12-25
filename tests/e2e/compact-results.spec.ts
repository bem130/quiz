import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';
import { none, some } from '../../src/core/result.ts';
import type { Option } from '../../src/core/result.ts';

declare global { interface Window { compactCopy: { text: string; inClick: boolean; immediate: boolean; reject: boolean; oldStatus: HTMLElement | null; oldButton: HTMLElement | null } } }
const SOURCE = 'https://example-user.github.io/samples/exercise.json';
const COMMIT = 'a'.repeat(40);
const API = 'https://api.github.com/repos/example-user/samples/commits?per_page=1';
const RAW = `https://raw.githubusercontent.com/example-user/samples/${COMMIT}/exercise.json`;
const fixture = JSON.stringify({ version: 3, title: '短い結果の検証', description: 'snapshotと表示用snippet',
    table: ['a', 'b'].map(id => ({ id: `row-${id}`, term: `${id} [漢字/かんじ]{語/meaning} é 👨‍👩‍👧‍👦 ${'長い選択肢'.repeat(20)}`, secret: 'UNUSED-ROW-SECRET' })),
    patterns: [{ id: 'p', tokens: [`[問題/もんだい]{説明/explanation} ${'長い問題文'.repeat(20)}`,
        { type: 'svg', value: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><!--${'SVG-SOURCE-SECRET'.repeat(400)}--><circle cx="5" cy="5" r="3"/></svg>`, alt: '図' },
        { type: 'hide', id: 'h', value: [{ type: 'key', field: 'term' }], answer: { mode: 'choice_from_entities' } }] }] });
function record(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
        window.compactCopy = { text: '', inClick: false, immediate: false, reject: false, oldStatus: null, oldButton: null };
        document.addEventListener('click', () => { window.compactCopy.inClick = true; queueMicrotask(() => { window.compactCopy.inClick = false; }); }, { capture: true });
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string): Promise<void> => {
            window.compactCopy.immediate = window.compactCopy.inClick;
            if (window.compactCopy.reject) return Promise.reject(new Error('permission rejected'));
            window.compactCopy.text = text; return Promise.resolve();
        } } });
    });
    await page.route('**/quiz/entry.json', route => route.fulfill({ json: { version: 3, files: [SOURCE] } }));
    await page.route(SOURCE, route => route.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: fixture }));
});
async function start(page: Page, count = 2): Promise<void> {
    await page.goto('./'); await page.getByRole('checkbox').check();
    await expect(page.getByRole('button', { name: 'クイズを開始', exact: true })).toBeEnabled();
    await page.getByLabel('学習・テスト', { exact: true }).selectOption('test'); await page.getByLabel('問題数', { exact: true }).fill(String(count));
    await page.getByRole('button', { name: 'クイズを開始', exact: true }).click(); await expect(page.locator('.question-text')).toBeVisible();
}
async function finish(page: Page, count = 2): Promise<void> {
    for (let index = 0; index < count; index += 1) {
        await page.locator('.choice').first().click(); await page.getByRole('button', { name: '次の問題', exact: true }).click();
    }
    await expect(page.getByRole('heading', { name: '結果', exact: true })).toBeVisible();
}
async function copy(page: Page): Promise<unknown> {
    // One JS stack makes the capture-listener microtask a deterministic boundary.
    // Trusted browser events may checkpoint microtasks between individual listeners.
    await page.getByRole('button', { name: '結果JSONをコピー', exact: true }).evaluate(node => {
        if (!(node instanceof HTMLButtonElement)) throw new Error('Missing copy button');
        node.click();
    });
    await expect(page.getByRole('status')).toHaveText('結果をコピーした。');
    expect(await page.evaluate(() => window.compactCopy.immediate)).toBe(true);
    const value: unknown = JSON.parse(await page.evaluate(() => window.compactCopy.text)); return value;
}

test('結果を即時compactコピーし、照合後も出題snapshotとsourceを重複なく対応する', async ({ page }) => {
    let pending: Option<Route> = none;
    await page.route(API, route => { pending = some(route); });
    await page.route(RAW, route => route.fulfill({ contentType: 'application/json', body: fixture }));
    await start(page); await finish(page);
    await expect.poll(() => pending.kind).toBe('some');
    await expect(page.locator('.result-copy-status')).toContainText('確認中');
    const early = await copy(page);
    expect(early).toMatchObject({ format: 'quiz-result', version: 2, sources: [{ file: 'exercise.json', source: SOURCE, git: { kind: 'unknown' } }] });
    if (!record(early) || !Array.isArray(early['answers']) || !Array.isArray(early['sources'])) throw new Error('Invalid compact copy');
    expect(early['sources']).toHaveLength(1); expect(early['answers']).toHaveLength(2);
    const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' });
    const answers: readonly unknown[] = early['answers'];
    for (const answer of answers) {
        if (!record(answer) || typeof answer['question'] !== 'string' || !Array.isArray(answer['choices'])) throw new Error('Invalid compact answer');
        expect(answer).toMatchObject({ source: 0, rowNumber: expect.any(Number), rowId: expect.stringMatching(/^row-[ab]$/u), patternId: 'p', selected: 1 });
        expect(Array.from(segmenter.segment(answer['question'])).length).toBeLessThanOrEqual(24);
        const choices: readonly unknown[] = answer['choices'];
        for (const choice of choices) { if (typeof choice !== 'string') throw new Error('Invalid compact choice'); expect(Array.from(segmenter.segment(choice)).length).toBeLessThanOrEqual(12); }
    }
    const text = await page.evaluate(() => window.compactCopy.text);
    for (const absent of ['SVG-SOURCE-SECRET', 'UNUSED-ROW-SECRET', 'replay', 'rubyBuffer', 'history', '"table"']) expect(text).not.toContain(absent);
    const release = async (): Promise<void> => { if (pending.kind !== 'some') throw new Error('No Git request'); await pending.value.fulfill({ json: [{ sha: COMMIT }] }); };
    await release(); await expect(page.locator('.result-copy-status')).toContainText('commit確認 1/1');
    expect(await copy(page)).toMatchObject({ sources: [{ git: { kind: 'verified', repository: 'example-user/samples', commit: COMMIT, verification: 'content-matches-commit' } }] });
});

test('照合中に画面を離れた後は古い結果DOMとcopy callbackを更新しない', async ({ page }) => {
    let pending: Option<Route> = none;
    let rawRequests = 0;
    await page.route(API, route => { pending = some(route); });
    await page.route(RAW, route => { rawRequests += 1; return route.fulfill({ contentType: 'application/json', body: fixture }); });
    await start(page, 1); await finish(page, 1); await expect.poll(() => pending.kind).toBe('some');
    const original = await page.locator('.result-copy-status').textContent();
    await page.locator('.result-copy-status').evaluate(node => { if (node instanceof HTMLElement) window.compactCopy.oldStatus = node; });
    await page.getByRole('button', { name: '結果JSONをコピー', exact: true }).evaluate(node => { if (node instanceof HTMLElement) window.compactCopy.oldButton = node; });
    const aborted = page.waitForEvent('requestfailed', request => request.url() === API);
    await page.getByRole('button', { name: 'メニューへ', exact: true }).click(); await expect(page.locator('.result-copy-status')).toHaveCount(0);
    await aborted;
    const release = async (): Promise<void> => { if (pending.kind !== 'some') throw new Error('No Git request'); await pending.value.fulfill({ json: [{ sha: COMMIT }] }).catch(() => undefined); };
    await release();
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    expect(await page.evaluate(() => window.compactCopy.oldStatus?.textContent)).toBe(original);
    expect(rawRequests).toBe(0);
    await page.evaluate(() => { window.compactCopy.oldButton?.click(); }); expect(await page.evaluate(() => window.compactCopy.text)).toBe('');
});

test('同じsnapshotの再挑戦は背景照合結果を再利用して通信を重複しない', async ({ page }) => {
    let apiRequests = 0; let rawRequests = 0;
    await page.route(API, route => { apiRequests += 1; return route.fulfill({ json: [{ sha: COMMIT }] }); });
    await page.route(RAW, route => { rawRequests += 1; return route.fulfill({ contentType: 'application/json', body: fixture }); });
    await start(page, 1); await finish(page, 1);
    await expect(page.locator('.result-copy-status')).toContainText('commit確認 1/1');
    await page.getByRole('button', { name: '同じ設定で再挑戦', exact: true }).click();
    await finish(page, 1);
    await expect(page.locator('.result-copy-status')).toContainText('commit確認 1/1');
    expect(apiRequests).toBe(1); expect(rawRequests).toBe(1);
    expect(await copy(page)).toMatchObject({ sources: [{ git: { kind: 'verified', commit: COMMIT } }] });
});

test('5秒の照合失敗後もunknownをコピーでき、clipboard拒否を画面へ返す', async ({ page }) => {
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    await page.route(API, () => { /* Leave verification pending until its bounded timeout. */ });
    await start(page, 1); await finish(page, 1);
    await expect(page.getByRole('button', { name: '結果JSONをコピー', exact: true })).toBeEnabled();
    await expect(page.locator('.result-copy-status')).toContainText('commit確認 0/1', { timeout: 10_000 });
    expect(await copy(page)).toMatchObject({ sources: [{ git: { kind: 'unknown' } }] });
    await page.evaluate(() => { window.compactCopy.reject = true; });
    await page.getByRole('button', { name: '結果JSONをコピー', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('結果をコピーできない'); expect(errors).toEqual([]);
});

test('書記素APIが無い環境でも起動・回答を維持し、短いコピーだけ理由を表示する', async ({ page }) => {
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    let verificationRequests = 0;
    await page.addInitScript(() => Object.defineProperty(Intl, 'Segmenter', { configurable: true, value: undefined }));
    await page.route(API, route => { verificationRequests++; return route.fulfill({ json: [{ sha: COMMIT }] }); });
    await page.route(RAW, route => { verificationRequests++; return route.fulfill({ contentType: 'application/json', body: fixture }); });
    await start(page, 1); await finish(page, 1);
    await expect(page.getByRole('button', { name: '結果JSONをコピー', exact: true })).toBeDisabled();
    await expect(page.locator('.result-copy-status')).toContainText('書記素の区切り判定に対応していない');
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve, 0))));
    expect(verificationRequests).toBe(0); expect(errors).toEqual([]);
    await page.getByRole('button', { name: '同じ設定で再挑戦', exact: true }).click();
    await expect(page.locator('.question-text')).toBeVisible();
});
