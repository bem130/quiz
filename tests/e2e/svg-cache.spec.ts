import { expect, test } from '@playwright/test';

declare global { interface Window { svgParseCalls: number } }
const source = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><defs><linearGradient id="shade"><stop offset="0" stop-color="red"/></linearGradient><path id="shape" class="shape" d="M0 0 L10 10"/></defs><use href="#shape" stroke="url(#shade)"/></svg>';

test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
        window.svgParseCalls = 0;
        const original: unknown = Object.getOwnPropertyDescriptor(DOMParser.prototype, 'parseFromString')?.value;
        if (typeof original !== 'function') throw new Error('DOMParser unavailable');
        DOMParser.prototype.parseFromString = function (...args: Parameters<DOMParser['parseFromString']>): Document {
            window.svgParseCalls += 1;
            const parsed: unknown = Reflect.apply(original, this, args);
            if (!(parsed instanceof Document)) throw new Error('DOMParser returned no document');
            return parsed;
        };
    });
    await page.goto('tests/e2e/svg.html');
    await page.waitForFunction(() => Boolean(window.svgTest));
});

test('validated SVG reuse avoids parsing while isolating IDs, local references, alt and caller mutations', async ({ page }) => {
    expect(await page.evaluate(value => window.svgTest.append(value, '一枚目'), source)).toEqual({ ok: true, detail: '' });
    await page.locator('#fixture svg path').evaluate(node => { node.setAttribute('d', 'M20 20'); });
    expect(await page.evaluate(value => window.svgTest.append(value, '[二枚目/にまいめ]'), source)).toEqual({ ok: true, detail: '' });
    expect(await page.evaluate(() => window.svgParseCalls)).toBe(1);
    const state = await page.locator('#fixture svg').evaluateAll(figures => figures.map(figure => ({
        ids: Array.from(figure.querySelectorAll('[id]'), node => node.id),
        href: figure.querySelector('use')?.getAttribute('href'), stroke: figure.querySelector('use')?.getAttribute('stroke'),
        path: figure.querySelector('path')?.getAttribute('d'), alt: figure.getAttribute('aria-label')
    })));
    expect(state[0]?.path).toBe('M20 20'); expect(state[1]?.path).toBe('M0 0 L10 10');
    expect(state[0]?.alt).toBe('一枚目'); expect(state[1]?.alt).toBe('二枚目');
    expect(new Set(state.flatMap(figure => figure.ids)).size).toBe(4);
    for (const figure of state) { expect(figure.href).toBe(`#${figure.ids[1]}`); expect(figure.stroke).toBe(`url(#${figure.ids[0]})`); }
    expect((await page.evaluate(value => window.svgTest.append(value, ''), source)).ok).toBe(false);
    expect((await page.evaluate(value => window.svgTest.append(value.replace('</svg>', '<script>alert(1)</script></svg>'), '改変'), source)).ok).toBe(false);
    expect(await page.evaluate(() => window.svgParseCalls)).toBe(2);
});

test('SVG cache distinguishes palettes by value and never retains the mutable caller palette', async ({ page }) => {
    const picture = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0 L10 10" stroke="ink"/></svg>';
    const result = await page.evaluate(value => {
        const palette = { ink: { light: '#112233', dark: '#445566' } };
        window.svgTest.append(value, '最初', palette);
        palette.ink.light = '#aabbcc';
        window.svgTest.append(value, '変更後', palette);
        window.svgTest.append(value, '同値', { ink: { light: '#112233', dark: '#445566' } });
        return { calls: window.svgParseCalls, colors: Array.from(document.querySelectorAll('#fixture svg path'), node => getComputedStyle(node).stroke) };
    }, picture);
    expect(result).toEqual({ calls: 2, colors: ['rgb(17, 34, 51)', 'rgb(170, 187, 204)', 'rgb(17, 34, 51)'] });
});

test('many distinct SVGs evict old working-set entries instead of retaining the entire quiz', async ({ page }) => {
    const calls = await page.evaluate(() => {
        const picture = (n: number): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="${n}" cy="0" r="1"/></svg>`;
        for (let n = 0; n < 80; n += 1) window.svgTest.mount(picture(n), '個別の図');
        const before = window.svgParseCalls;
        window.svgTest.mount(picture(79), '直近の図'); const hot = window.svgParseCalls;
        window.svgTest.mount(picture(0), '古い図'); return { before, hot, old: window.svgParseCalls };
    });
    expect(calls).toEqual({ before: 80, hot: 80, old: 81 });
});
