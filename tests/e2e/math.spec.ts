import { expect, test } from '@playwright/test';
import type {} from './math-harness.ts';

test.beforeEach(async ({ page }) => {
    await page.goto('tests/e2e/math.html'); await page.waitForFunction(() => Boolean(window.mathTest));
});

test('同じTeXの反復は再parseせず、MathMLと独立DOMとinline/displayを保持する', async ({ page }) => {
    const result = await page.evaluate(() => {
        const tex = String.raw`\frac{x^2+1}{y}`;
        const html = window.mathTest.render(tex); const first = document.querySelector('#fixture > span');
        if (!first) throw new Error('No math'); first.textContent = 'caller mutation';
        for (let index = 0; index < 90; index += 1) {
            if (window.mathTest.render(tex) !== html) throw new Error('Cached DOM mutated');
            if (index === 0) { const cachedCaller = document.querySelector('#fixture > span:last-child'); if (cachedCaller) cachedCaller.textContent = 'another caller mutation'; }
        }
        const inline = window.mathTest.stats(); window.mathTest.render(tex, true); window.mathTest.render(tex, true);
        return { inline, after: window.mathTest.stats(), html };
    });
    expect(result.inline.renders).toBe(2); expect(result.inline.hits).toBe(89);
    expect(result.after.renders).toBe(4); expect(result.after.entries).toBe(2);
    await expect(page.locator('.katex-display')).toHaveCount(2);
    await expect(page.locator('math')).toHaveCount(91);
    await expect(page.locator('math annotation').first()).toHaveAttribute('encoding', 'application/x-tex');
    await page.evaluate(() => { for (let index = 0; index < 3; index += 1) window.mathTest.fresh(String.raw`\frac{x^2+1}{y}`); });
    await page.locator('#fixture > span').nth(2).evaluate(node => { node.setAttribute('style', 'font-size:16px'); });
    await page.locator('#fixture > span').nth(3).evaluate(node => { node.setAttribute('style', 'font-size:32px'); });
    await page.locator('.fresh-math').nth(0).evaluate(node => { node.setAttribute('style', 'font-size:16px'); });
    await page.locator('.fresh-math').nth(1).evaluate(node => { node.setAttribute('style', 'font-size:32px'); });
    await page.evaluate(async () => { void document.body.offsetHeight; await document.fonts.ready; });
    const widths = await page.locator('#fixture > span').evaluateAll(nodes => [nodes[2]?.getBoundingClientRect().width ?? 0, nodes[3]?.getBoundingClientRect().width ?? 0]);
    const freshWidths = await page.locator('.fresh-math').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().width));
    expect(widths[0]).toBeGreaterThan(0); expect(widths[1]).toBeGreaterThan(widths[0] ?? 0);
    expect(widths[0]).toBeCloseTo(freshWidths[0] ?? 0, 1); expect(widths[1]).toBeCloseTo(freshWidths[1] ?? 0, 1);
    const sizes = await page.locator('#fixture > span').evaluateAll(nodes => [nodes[2], nodes[3]].map(node => Number.parseFloat(getComputedStyle(node ?? document.body).fontSize)));
    expect(sizes).toEqual([16, 32]);
    const inherited = page.locator('#fixture > span').nth(4);
    const initial = await inherited.evaluate(node => Number.parseFloat(getComputedStyle(node).fontSize));
    expect(await inherited.evaluate(node => node.getBoundingClientRect().width)).toBeCloseTo(freshWidths[2] ?? 0, 1);
    await page.evaluate(() => document.documentElement.style.setProperty('--text-scale', '2'));
    const enlarged = await inherited.evaluate(node => Number.parseFloat(getComputedStyle(node).fontSize));
    expect(enlarged).toBeCloseTo(initial * 2, 1);
    expect(await inherited.evaluate(node => node.getBoundingClientRect().width)).toBeCloseTo(await page.locator('.fresh-math').nth(2).evaluate(node => node.getBoundingClientRect().width), 1);
});

test('不正TeXから回復し、危険commandとmacroの呼出し間漏れを防ぐ', async ({ page }) => {
    await page.evaluate(() => {
        window.mathTest.render(String.raw`\frac{`); window.mathTest.render('x+1');
        for (const tex of [String.raw`\href{javascript:alert(1)}{x}`, String.raw`\includegraphics{https://evil.test/a.svg}`, String.raw`\htmlId{injected}{x}`]) window.mathTest.render(tex);
        window.mathTest.render(String.raw`\gdef\privateMacro{x}\privateMacro`); window.mathTest.render(String.raw`\privateMacro`);
    });
    await expect(page.locator('#fixture > span').nth(0).locator('.katex-error')).toHaveCount(1);
    await expect(page.locator('#fixture > span').nth(1).locator('math')).toHaveCount(1);
    await expect(page.locator('#fixture a, #fixture img, #fixture script, #injected')).toHaveCount(0);
    await expect(page.locator('#fixture > span').last().locator('.katex-html')).toContainText(String.raw`\privateMacro`);
});

test('LRUと保持node/text予算を超えず、巨大式を省略せず非cacheで描画する', async ({ page }) => {
    const stats = await page.evaluate(() => {
        for (let index = 0; index < 140; index += 1) { window.mathTest.render(`x_{${index}}`); window.mathTest.render(`x_{${index}}`); }
        const bounded = window.mathTest.stats(); window.mathTest.render('x_{139}'); const hit = window.mathTest.stats();
        window.mathTest.render('x_{0}'); const evicted = window.mathTest.stats();
        window.mathTest.reset(); window.mathTest.render(String.raw`\frac{x}{y}+`.repeat(600)); window.mathTest.render(String.raw`\frac{x}{y}+`.repeat(600));
        return { bounded, hit, evicted, large: window.mathTest.stats() };
    });
    expect(stats.bounded.entries).toBeLessThanOrEqual(128); expect(stats.bounded.nodes).toBeLessThanOrEqual(20_000); expect(stats.bounded.units).toBeLessThanOrEqual(262_144);
    expect(stats.bounded.seenEntries).toBeLessThanOrEqual(128); expect(stats.bounded.seenUnits).toBeLessThanOrEqual(16_384);
    expect(stats.hit.hits).toBe(stats.bounded.hits + 1); expect(stats.evicted.renders).toBe(stats.hit.renders + 1);
    expect(stats.large.entries).toBe(0); await expect(page.locator('math')).toHaveCount(2);
});

test('KaTeXのnative例外を当該式へ隔離し、全文を安全に示して次の式を描画する', async ({ page, browserName }) => {
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    const tex = `\\text{${'x'.repeat(140_000)}}`;
    await page.evaluate(({ tex, actual }) => {
        window.mathTest.render('a+1');
        if (actual) window.mathTest.render(tex); else window.mathTest.fail(tex);
        window.mathTest.render('b+2');
    }, { tex, actual: browserName === 'chromium' });
    await expect(page.locator('.math-error')).toContainText('数式を表示できない');
    await expect(page.locator('.math-error code')).toHaveText(tex);
    await expect(page.locator('math')).toHaveCount(2); expect(errors).toEqual([]);
    expect(await page.evaluate(() => window.mathTest.stats().entries)).toBe(0);
});
