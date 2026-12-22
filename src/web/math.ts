import katex from 'katex';
import 'katex/dist/katex.min.css';

const MAX_ENTRIES = 128;
const MAX_NODES = 20_000;
const MAX_UNITS = 262_144;
type Entry = Readonly<{ template: HTMLElement; nodes: number; units: number }>;

/** Fixed rendering policy; callers cannot vary trust, macros or output options. */
export function createMathRenderer(): Readonly<{
    render: (tex: string, target: HTMLElement, display?: boolean) => void;
    statistics: () => Readonly<{ entries: number; nodes: number; units: number; hits: number; renders: number; seenEntries: number; seenUnits: number }>;
}> {
    const cache = new Map<string, Entry>();
    const seen = new Map<string, Readonly<{ units: number; oversized: boolean }>>();
    let seenUnits = 0;
    let nodes = 0; let units = 0; let hits = 0; let renders = 0;
    function typeset(tex: string, target: HTMLElement, display: boolean): boolean {
        renders += 1;
        try {
            katex.render(tex, target, { displayMode: display, output: 'htmlAndMathml', throwOnError: false,
                trust: false, strict: 'warn', maxExpand: 1000, macros: {} });
            return true;
        } catch {
            // Even throwOnError:false can throw native errors (e.g. huge macro arguments).
            const error = document.createElement('span'); error.className = 'math-error';
            error.style.whiteSpace = 'pre-wrap'; error.style.overflowWrap = 'anywhere';
            const label = document.createElement('span'); label.textContent = '数式を表示できない。元の式: ';
            const source = document.createElement('code'); source.textContent = tex;
            error.append(label, source); target.replaceChildren(error); return false;
        }
    }
    function remember(key: string, oversized: boolean): void {
        if (key.length > 16_384) return;
        while (seen.size >= MAX_ENTRIES || seenUnits + key.length > 16_384) {
            const oldest = seen.entries().next().value; if (oldest === undefined) break;
            seen.delete(oldest[0]); seenUnits -= oldest[1].units;
        }
        seen.set(key, { units: key.length, oversized }); seenUnits += key.length;
    }
    function render(tex: string, target: HTMLElement, display = false): void {
        const key = JSON.stringify([1, display, tex]);
        let entry = cache.get(key);
        if (entry !== undefined) {
            hits += 1; cache.delete(key); cache.set(key, entry);
        } else {
            const previous = seen.get(key);
            if (previous === undefined || previous.oversized) {
                if (previous === undefined) remember(key, false);
                if (!typeset(tex, target, display)) {
                    const failed = seen.get(key); if (failed !== undefined) { seen.delete(key); seenUnits -= failed.units; }
                }
                return;
            }
            seen.delete(key); seenUnits -= previous.units;
            const template = document.createElement('span');
            if (!typeset(tex, template, display)) { target.replaceChildren(...Array.from(template.childNodes)); return; }
            const weight = key.length + template.innerHTML.length;
            let count = 1;
            const walker = document.createTreeWalker(template, NodeFilter.SHOW_ALL);
            while (walker.nextNode()) count += 1;
            entry = { template, nodes: count, units: weight };
            if (count <= MAX_NODES && weight <= MAX_UNITS) {
                while (cache.size >= MAX_ENTRIES || nodes + count > MAX_NODES || units + weight > MAX_UNITS) {
                    const oldest = cache.entries().next().value;
                    if (oldest === undefined) break;
                    cache.delete(oldest[0]); nodes -= oldest[1].nodes; units -= oldest[1].units;
                }
                cache.set(key, entry); nodes += count; units += weight;
            } else {
                // Oversized output is still rendered in full, but is never retained.
                target.replaceChildren(...Array.from(template.childNodes));
                remember(key, true);
                return;
            }
        }
        // Neither misses nor hits expose the retained template to caller mutation.
        const clone = entry.template.cloneNode(true);
        target.replaceChildren(...Array.from(clone.childNodes));
    }
    return { render, statistics: () => ({ entries: cache.size, nodes, units, hits, renders, seenEntries: seen.size, seenUnits }) };
}
const renderer = createMathRenderer();
export const renderMath = renderer.render;
