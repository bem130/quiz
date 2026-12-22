type Field = HTMLInputElement | HTMLTextAreaElement;
type FieldState = Readonly<{ value: string; selection: readonly [number, number, 'forward' | 'backward' | 'none'] | null }>;
type ScrollState = Readonly<{ top: number; left: number; anchors: readonly string[]; offset: number }>;
export type MenuUiState = Readonly<{ details: ReadonlyMap<string, boolean>; fields: ReadonlyMap<string, FieldState>;
    scroll: ReadonlyMap<string, ScrollState>; focus: string | null; focusOwner: string | null; windowX: number; windowY: number }>;

function key(node: Element): string | null {
    const own = node.getAttribute('data-ui-key') ?? node.getAttribute('data-focus-key') ?? node.getAttribute('aria-label');
    const value = own ?? (node instanceof HTMLDetailsElement ? node.querySelector(':scope > summary')?.textContent :
        node instanceof HTMLButtonElement ? node.textContent : null);
    if (!value) return null;
    const owner = node.parentElement?.closest('[data-ui-key]')?.getAttribute('data-ui-key') ?? '';
    return JSON.stringify([owner, node.tagName, value]);
}
function elements(root: HTMLElement): readonly Element[] { return Array.from(root.querySelectorAll('[data-ui-key], [data-focus-key], [aria-label], details, button')); }
function field(node: Element): node is Field {
    return node instanceof HTMLTextAreaElement || (node instanceof HTMLInputElement && !['checkbox', 'radio', 'file', 'button', 'submit'].includes(node.type));
}
export function captureMenuUi(root: HTMLElement): MenuUiState {
    const details = new Map<string, boolean>(); const fields = new Map<string, FieldState>(); const scroll = new Map<string, ScrollState>();
    for (const node of elements(root)) {
        const id = key(node); if (id === null) continue;
        if (node instanceof HTMLDetailsElement) details.set(id, node.open);
        if (field(node)) {
            const start = node.selectionStart; const end = node.selectionEnd;
            fields.set(id, { value: node.value, selection: start === null || end === null ? null : [start, end, node.selectionDirection ?? 'none'] });
        }
        if (node instanceof HTMLElement && node.hasAttribute('data-menu-scroll')) {
            const box = node.getBoundingClientRect();
            const children = Array.from(node.querySelectorAll('[data-menu-anchor]'));
            const index = children.findIndex(child => child.getBoundingClientRect().bottom > box.top); const anchor = index < 0 ? undefined : children.at(index);
            const neighbors = index < 0 ? [] : [...children.slice(index, index + 3), ...(index > 0 ? [children[index - 1]] : [])];
            const anchors = neighbors.flatMap(child => { const id = child === undefined ? null : key(child); return id === null ? [] : [id]; });
            scroll.set(id, { top: node.scrollTop, left: node.scrollLeft, anchors, offset: anchor === undefined ? 0 : anchor.getBoundingClientRect().top - box.top });
        }
    }
    const active = document.activeElement;
    const owner = active instanceof Element && root.contains(active) ? active.closest('[data-menu-scroll]') : null;
    return { details, fields, scroll, focus: active instanceof Element && root.contains(active) ? key(active) : null, focusOwner: owner === null ? null : key(owner), windowX: window.scrollX, windowY: window.scrollY };
}
export function restoreMenuUi(root: HTMLElement, state: MenuUiState): void {
    const nodes = new Map<string, Element>();
    for (const node of elements(root)) { const id = key(node); if (id !== null) nodes.set(id, node); }
    for (const [id, open] of state.details) { const node = nodes.get(id); if (node instanceof HTMLDetailsElement) node.open = open; }
    for (const [id, saved] of state.fields) {
        const node = nodes.get(id); if (!node || !field(node)) continue;
        if (!node.hasAttribute('data-ui-controlled')) node.value = saved.value;
        // Controlled values come from the application. Restore their caret only
        // when the freshly rendered value still matches the captured buffer.
        if (saved.selection !== null && node.value === saved.value) node.setSelectionRange(...saved.selection);
    }
    const focused = state.focus === null ? undefined : nodes.get(state.focus);
    if (focused instanceof HTMLElement && !('disabled' in focused && focused.disabled === true)) focused.focus({ preventScroll: true });
    else if (state.focus !== null && state.focusOwner !== null) {
        const owner = nodes.get(state.focusOwner);
        if (owner instanceof HTMLElement) { owner.setAttribute('tabindex', '-1'); owner.focus({ preventScroll: true }); }
    }
    restoreScroll(nodes, state);
}

/** Scroll correction never restores fields, disclosures or focus. */
export function restoreMenuScroll(root: HTMLElement, state: MenuUiState): void {
    const nodes = new Map<string, Element>();
    for (const node of elements(root)) { const id = key(node); if (id !== null) nodes.set(id, node); }
    restoreScroll(nodes, state);
}

function restoreScroll(nodes: ReadonlyMap<string, Element>, state: MenuUiState): void {
    for (const [id, saved] of state.scroll) {
        const node = nodes.get(id); if (!(node instanceof HTMLElement)) continue;
        node.scrollTop = saved.top; node.scrollLeft = saved.left;
        const anchor = saved.anchors.map(id => nodes.get(id)).find(candidate => candidate instanceof HTMLElement && node.contains(candidate));
        if (anchor instanceof HTMLElement && node.contains(anchor)) node.scrollTop += anchor.getBoundingClientRect().top - node.getBoundingClientRect().top - saved.offset;
    }
    if (window.scrollX !== state.windowX || window.scrollY !== state.windowY) window.scrollTo(state.windowX, state.windowY);
}
