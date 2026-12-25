import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { createServer } from 'node:http';

function quiz(title: string): string {
    return JSON.stringify({ version: 3, title, description: '一覧更新の確認', table: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }],
        patterns: [{ id: 'p', tokens: [{ type: 'hide', id: 'h', value: [{ type: 'key', field: 'text' }], answer: { mode: 'choice_from_entities' } }] }] });
}
async function openSettings(page: Page): Promise<void> {
    const summary = page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' });
    if (await summary.locator('..').getAttribute('open') === null) await summary.click();
}
async function ready(page: Page, title: string): Promise<void> {
    await expect(page.getByRole('status')).toContainText(title);
    await expect(page.getByRole('button', { name: 'クイズを開始', exact: true })).toBeEnabled();
}

test('登録済みと共有された一覧を一度ずつ取得し、変更のない題庫へ書き戻さない', async ({ page, baseURL }) => {
    const bundled = new URL('entry.json', baseURL).href;
    const external = new URL('extra/entry.json', baseURL).href;
    const files = Array.from({ length: 10 }, (_, i) => `./q${i}.json`);
    const counts = new Map<string, number>();
    let version = 1;
    await page.addInitScript(() => {
        const counts = { getAll: 0, put: 0 };
        Object.defineProperty(window, 'entryMeasurements', { value: counts });
        for (const method of ['getAll', 'put'] as const) {
            const original: unknown = Object.getOwnPropertyDescriptor(IDBObjectStore.prototype, method)?.value;
            if (typeof original !== 'function') throw new Error('IDB測定を開始できない');
            Object.defineProperty(IDBObjectStore.prototype, method, { configurable: true, value(this: IDBObjectStore, ...args: unknown[]) {
                if (this.name === 'packages') counts[method] += 1;
                const result: unknown = Reflect.apply(original, this, args);
                return result;
            } });
        }
    });
    await page.route('**/quiz/**/*.json', async route => {
        const url = route.request().url();
        counts.set(url, (counts.get(url) ?? 0) + 1);
        if (url === bundled) await route.fulfill({ json: { version: 3, label: '同梱', files: ['./sample.json'] } });
        else if (url === external) await route.fulfill({ json: { version: 3, label: '追加の一覧', files } });
        else if (url === new URL('sample.json', baseURL).href) await route.fulfill({ contentType: 'application/json', body: quiz('同梱の問題') });
        else if (url.startsWith(new URL('extra/q', baseURL).href)) {
            const file = new URL(url).pathname.split('/').at(-1);
            await route.fulfill({ contentType: 'application/json', body: file === 'q0.json' && version === 3 ? '{}' : quiz(file === 'q0.json' ? `先頭の版${version}` : `問題 ${file}`) });
        } else await route.continue();
    });
    const measurements = () => page.evaluate((): unknown => Reflect.get(window, 'entryMeasurements'));
    const url = `./?${new URLSearchParams({ entry: external, entries: JSON.stringify([external]) }).toString()}`;
    await page.goto(url); await ready(page, '追加の一覧');
    await expect(page.locator('.quiz-card')).toHaveCount(11);
    await expect(page.getByText('選択範囲: 20問', { exact: true })).toBeVisible();
    expect(await measurements()).toEqual({ getAll: 3, put: 11 });
    counts.clear();
    await page.reload(); await ready(page, '追加の一覧');
    await expect(page.getByText('選択範囲: 20問', { exact: true })).toBeVisible();
    await expect(page.locator('.quiz-card').filter({ hasText: '同梱の問題' }).getByRole('checkbox')).not.toBeChecked();
    for (const file of [bundled, external, ...files.map(file => new URL(file, external).href)]) expect(counts.get(file), file).toBe(1);
    expect(await measurements()).toEqual({ getAll: 3, put: 0 });
    await openSettings(page);
    const update = page.getByRole('button', { name: '更新', exact: true });
    version = 2; await update.click();
    await expect(page.locator('.quiz-card').filter({ hasText: '先頭の版2' })).toHaveCount(1);
    await ready(page, '追加の一覧');
    expect(await measurements()).toEqual({ getAll: 4, put: 1 });
    version = 3; await update.click();
    await ready(page, '1ファイルを取得・検証できなかった');
    await expect(page.locator('.quiz-card').filter({ hasText: '先頭の版2' })).toHaveCount(1);
    expect(await measurements()).toEqual({ getAll: 5, put: 1 });
    expect(counts.get(external)).toBe(3);
    counts.clear();
    await page.goto(`./?${new URLSearchParams({ entries: JSON.stringify([external, bundled]) }).toString()}`);
    await ready(page, '1ファイルを取得・検証できなかった');
    await expect(page.getByText('選択範囲: 20問', { exact: true })).toBeVisible();
    await expect(page.locator('.quiz-card').filter({ hasText: '同梱の問題' }).getByRole('checkbox')).toBeChecked();
    expect(counts.get(bundled)).toBe(1); expect(counts.get(external)).toBe(1);
});

test('別名が同じURLにリダイレクトされるとき、逆順に取得しても一覧の後の項目が残る', async ({ page }) => {
    // two が最終 URL に到達するまで one のリダイレクトを保留し、通信の到着順を固定する。
    let releaseFirst: () => void = () => {};
    const secondArrived = new Promise<void>(resolve => { releaseFirst = resolve; });
    let received = 0;
    const server = createServer((request, response) => {
        response.setHeader('Access-Control-Allow-Origin', '*');
        response.setHeader('Cache-Control', 'no-store');
        const redirect = (): void => { response.writeHead(302, { Location: '/target.json' }).end(); };
        if (request.url === '/one.json') secondArrived.then(redirect).catch(() => { response.destroy(); });
        else if (request.url === '/two.json') redirect();
        else if (request.url === '/target.json') {
            const title = ++received === 1 ? '先着した一覧の2番目' : '後着した一覧の1番目';
            response.writeHead(200, { 'Content-Type': 'application/json' }).end(quiz(title));
            releaseFirst();
        } else response.writeHead(404).end();
    });
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    try {
        const address = server.address(); if (!address || typeof address === 'string') throw new Error('HTTP fixtureの起動に失敗');
        const files = ['one', 'two'].map(name => `http://127.0.0.1:${address.port}/${name}.json`);
        await page.route('**/quiz/entry.json', route => route.fulfill({ json: { version: 3, label: 'リダイレクト', files } }));
        await page.goto('./'); await expect(page.getByRole('status')).toContainText('リダイレクト');
        expect(received).toBe(2);
        await expect(page.locator('.quiz-card')).toHaveCount(1);
        await expect(page.locator('.quiz-card')).toContainText('先着した一覧の2番目');
        await expect(page.locator('.quiz-card')).toContainText(`http://127.0.0.1:${address.port}/target.json`);
        await page.locator('.quiz-card').getByRole('checkbox').check();
        await expect(page.getByRole('button', { name: 'クイズを開始', exact: true })).toBeEnabled();
        await expect(page.getByText('選択範囲: 2問', { exact: true })).toBeVisible();
    } finally {
        releaseFirst();
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
});
