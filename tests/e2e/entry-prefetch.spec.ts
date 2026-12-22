import { expect, test } from '@playwright/test';
import { createServer } from 'node:http';

function quiz(title: string): string {
    return JSON.stringify({ version: 3, title, description: '並行取得の境界', table: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }],
        patterns: [{ id: 'p', tokens: [{ type: 'hide', id: 'h', value: [{ type: 'key', field: 'text' }], answer: { mode: 'choice_from_entities' } }] }] });
}

test('遅い先頭を待つ間の取得は2本までで、逆順応答も一覧順に保存する', async ({ page }) => {
    const requested: string[] = []; let release: () => void = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/quiz/entry.json', route => route.fulfill({ json: { version: 3, label: '2本の取得', files: ['./q0.json', './q1.json', './q2.json', 'file:///invalid'] } }));
    await page.route('**/quiz/q*.json', async route => {
        const file = new URL(route.request().url()).pathname.split('/').at(-1) ?? '';
        requested.push(file); if (file === 'q0.json') await gate;
        await route.fulfill({ contentType: 'application/json', body: quiz(file) });
    });
    await page.addInitScript(() => {
        const saved: string[] = []; Object.defineProperty(window, 'prefetchSaved', { value: saved });
        const put: unknown = Object.getOwnPropertyDescriptor(IDBObjectStore.prototype, 'put')?.value;
        if (typeof put !== 'function') throw new Error('put not available');
        Object.defineProperty(IDBObjectStore.prototype, 'put', { configurable: true, value(this: IDBObjectStore, value: unknown, ...args: unknown[]) {
            if (this.name === 'packages' && typeof value === 'object' && value !== null && 'source' in value && typeof value.source === 'string') saved.push(value.source);
            const result: unknown = Reflect.apply(put, this, [value, ...args]);
            return result;
        } });
    });
    await page.goto('./');
    await expect.poll(() => requested.length).toBe(2);
    expect([...requested].sort()).toEqual(['q0.json', 'q1.json']);
    expect(await page.evaluate((): unknown => Reflect.get(window, 'prefetchSaved'))).toEqual([]);
    release();
    await expect(page.getByRole('status')).toContainText('1ファイルを取得・検証できなかった');
    await expect(page.locator('.quiz-card')).toHaveCount(3);
    expect(await page.evaluate((): unknown => Reflect.get(window, 'prefetchSaved'))).toEqual(['q0.json', 'q1.json', 'q2.json'].map(file => new URL(file, page.url()).href));
});

test('従来の5MB直前の本文を受理し、上限超過の更新で既存版を失わない', async ({ page }) => {
    let oversized = false;
    await page.route('**/quiz/entry.json', route => route.fulfill({ json: { version: 3, label: '本文上限', files: ['./large.json', './small.json'] } }));
    await page.route('**/quiz/large.json', route => route.fulfill({ contentType: 'application/json', body: `${' '.repeat(oversized ? 5_000_001 : 4_990_000)}${quiz('大きい正常版')}` }));
    await page.route('**/quiz/small.json', route => route.fulfill({ contentType: 'application/json', body: quiz('小さい正常版') }));
    await page.goto('./'); await expect(page.getByRole('status')).toContainText('本文上限 を読み込んだ');
    await expect(page.locator('.quiz-card')).toHaveCount(2);
    oversized = true;
    const summary = page.locator('summary').filter({ hasText: 'ユーザー・表示・問題一覧' });
    if (await summary.locator('..').getAttribute('open') === null) await summary.click();
    await page.getByRole('button', { name: 'サンプルを再読込', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('1ファイルを取得・検証できなかった');
    await expect(page.locator('.quiz-card').filter({ hasText: '大きい正常版' })).toHaveCount(1);
    await expect(page.locator('.quiz-card')).toHaveCount(2);
});

test('削除済みの直接URLは取得せず、別名redirectの最終URLも再保存しない', async ({ page }) => {
    const requested: string[] = [];
    const server = createServer((request, response) => {
        response.setHeader('Access-Control-Allow-Origin', '*'); response.setHeader('Cache-Control', 'no-store');
        if (request.url === '/alias.json') { response.writeHead(302, { Location: '/q0.json' }).end(); return; }
        const file = request.url?.slice(1) ?? '';
        requested.push(file); response.writeHead(200, { 'Content-Type': 'application/json' }).end(quiz(file));
    });
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    try {
        const address = server.address(); if (!address || typeof address === 'string') throw new Error('HTTP fixtureの起動に失敗');
        const files = ['q0.json', 'alias.json', 'q1.json'].map(file => `http://127.0.0.1:${address.port}/${file}`);
        await page.route('**/quiz/entry.json', route => route.fulfill({ json: { version: 3, label: '削除済み', files } }));
        await page.goto('./'); await expect(page.getByRole('status')).toContainText('削除済み を読み込んだ');
        await expect(page.locator('.quiz-card')).toHaveCount(2);
        page.on('dialog', dialog => dialog.accept());
        await page.locator('.quiz-card').filter({ hasText: 'q0.json' }).getByRole('button', { name: 'この題庫を削除', exact: true }).click();
        await expect(page.locator('.quiz-card')).toHaveCount(1);
        requested.length = 0;
        await page.reload(); await expect(page.getByRole('status')).toContainText('削除済み を読み込んだ');
        await expect(page.locator('.quiz-card')).toHaveCount(1);
        expect(requested.filter(file => file === 'q0.json')).toHaveLength(1);
        expect(requested.filter(file => file === 'q1.json')).toHaveLength(1);
        await expect(page.locator('.quiz-card')).toContainText('q1.json');
    } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});
