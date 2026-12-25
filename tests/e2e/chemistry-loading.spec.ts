import { expect, test } from '@playwright/test';

test('ordinary quizzes load without RDKit; SMILES loads it on demand and remains reusable', async ({ page }) => {
    const requested: string[] = [];
    page.on('request', request => { if (/rdkit|chemistry\.ts/iu.test(request.url())) requested.push(request.url()); });
    await page.goto('./');
    await expect(page.locator('.quiz-card')).toHaveCount(3);
    await expect(page.getByRole('checkbox').first()).toBeEnabled();
    expect(requested).toEqual([]);
    await page.goto('tests/e2e/svg.html');
    await page.waitForFunction(() => Boolean(window.svgTest));
    const first = await page.evaluate(() => window.svgTest.smiles('CC(=O)OC1=CC=CC=C1C(=O)O'));
    expect(first).toEqual({ ok: true, detail: '' });
    await expect(page.getByRole('img', { name: /^化学構造:/ })).toBeVisible();
    // Vite's ?import&url module exports a URL string; only count the WASM binary.
    const binary = (url: string): boolean => new URL(url).pathname.endsWith('.wasm') && !new URL(url).searchParams.has('import');
    const wasm = requested.filter(binary);
    expect(wasm).toHaveLength(1);
    const repeated = await page.evaluate(() => window.svgTest.smiles('CC(=O)OC1=CC=CC=C1C(=O)O'));
    expect(repeated).toEqual({ ok: true, detail: '' });
    expect(requested.filter(binary)).toEqual(wasm);
    await expect(page.locator('.graphic-error')).toHaveCount(0);
});
