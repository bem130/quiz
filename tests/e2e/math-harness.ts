import katex from 'katex';
import { createMathRenderer } from '../../src/web/math.ts';
import { richText } from '../../src/web/content.ts';
import '../../src/web/app.css';

type Formula = Readonly<{ tex: string; display: boolean }>;
const host = document.querySelector('#fixture');
if (!(host instanceof HTMLElement)) throw new Error('Missing math fixture');
let renderer = createMathRenderer();
const api = {
    reset: (): void => { renderer = createMathRenderer(); host.replaceChildren(); },
    render: (tex: string, display = false): string => {
        const span = document.createElement('span'); span.className = 'math'; renderer.render(tex, span, display); host.append(span); return span.innerHTML;
    },
    fresh: (tex: string): void => {
        const span = document.createElement('span'); span.className = 'math fresh-math';
        katex.render(tex, span, { output: 'htmlAndMathml', throwOnError: false, trust: false, strict: 'warn', maxExpand: 1000, macros: {} });
        host.append(span);
    },
    stats: () => renderer.statistics(),
    fail: (tex: string): void => {
        const original = katex.render;
        try { katex.render = () => { throw new RangeError('Injected equivalent of KaTeX pushTokens stack overflow'); }; api.render(tex); }
        finally { katex.render = original; }
    },
    rich: (): void => { host.replaceChildren(richText('A {$x^2$/square} [数式/すうしき] A')); },
    benchmark: (formulas: readonly Formula[], repeats: number, cached: boolean) => {
        const fragment = document.createDocumentFragment(); const start = performance.now();
        for (let index = 0; index < repeats; index += 1) for (const formula of formulas) {
            const span = document.createElement('span');
            if (cached) renderer.render(formula.tex, span, formula.display);
            else katex.render(formula.tex, span, { displayMode: formula.display, output: 'htmlAndMathml', throwOnError: false, trust: false, strict: 'warn', maxExpand: 1000, macros: {} });
            fragment.append(span);
        }
        const ms = performance.now() - start; host.replaceChildren(fragment);
        return { ms, count: formulas.length * repeats, cache: renderer.statistics() };
    }
};
declare global { interface Window { mathTest: typeof api } }
window.mathTest = api;
