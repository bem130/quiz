import { captureMenuUi, restoreMenuUi } from './menu-ui-state.ts';

type Position = Readonly<{ top: number; left: number; anchors: readonly string[]; offset: number }>;
export type MenuReloadState = Readonly<{
    version: 1; href: string; userId: string; details: readonly (readonly [string, boolean])[];
    scroll: readonly (readonly [string, Position])[]; windowX: number; windowY: number;
}>;
const KEY = 'quizMenuReload';
function object(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function key(value: unknown): value is string { return typeof value === 'string' && value.length <= 4096; }
function coordinate(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 10_000_000; }

/** history.stateは外部境界。入力・focus等の追加フィールドは読み取らない。 */
export function readMenuReload(state: unknown, href: string): MenuReloadState | null {
    const value = object(state) ? state[KEY] : null;
    if (!object(value) || value['version'] !== 1 || value['href'] !== href || !key(value['userId']) ||
        !coordinate(value['windowX']) || !coordinate(value['windowY'])) return null;
    const detailInput: unknown = value['details']; const scrollInput: unknown = value['scroll'];
    if (!Array.isArray(detailInput) || detailInput.length > 256 || !Array.isArray(scrollInput) || scrollInput.length > 32) return null;
    const details: [string, boolean][] = []; const scroll: [string, Position][] = [];
    for (const item of detailInput) {
        if (!Array.isArray(item) || item.length !== 2 || !key(item[0]) || typeof item[1] !== 'boolean') return null;
        details.push([item[0], item[1]]);
    }
    for (const item of scrollInput) {
        if (!Array.isArray(item) || item.length !== 2 || !key(item[0]) || !object(item[1])) return null;
        const position = item[1]; const anchors: unknown = position['anchors'];
        if (!coordinate(position['top']) || !coordinate(position['left']) || !coordinate(position['offset']) ||
            !Array.isArray(anchors) || anchors.length > 4 || !anchors.every(key)) return null;
        scroll.push([item[0], { top: position['top'], left: position['left'], offset: position['offset'], anchors }]);
    }
    return { version: 1, href, userId: value['userId'], details, scroll, windowX: value['windowX'], windowY: value['windowY'] };
}

/** 現在の履歴項目だけに保存する。別タブや共有URLへ転記するstorageは使わない。 */
export function checkpointMenuReload(root: HTMLElement, href: string, userId: string): void {
    const captured = captureMenuUi(root);
    const value: MenuReloadState = { version: 1, href, userId, details: [...captured.details], scroll: [...captured.scroll],
        windowX: captured.windowX, windowY: captured.windowY };
    // Historyの容量制約や無効document等で失敗しても通常操作を継続する。
    if (JSON.stringify(value).length > 64_000 || readMenuReload({ [KEY]: value }, href) === null) return;
    try { const state: unknown = history.state; history.replaceState({ ...(object(state) ? state : {}), [KEY]: value }, ''); }
    catch { /* optional UI checkpoint */ }
}

export function clearMenuReload(): void {
    const state: unknown = history.state;
    if (!object(state) || !Object.hasOwn(state, KEY)) return;
    const next = { ...state }; delete next[KEY];
    try { history.replaceState(next, ''); } catch { /* optional UI checkpoint */ }
}

export function restoreMenuReload(root: HTMLElement, saved: MenuReloadState | null, userId: string): void {
    if (saved === null || saved.userId !== userId) return;
    restoreMenuUi(root, { details: new Map(saved.details), scroll: new Map(saved.scroll), fields: new Map(),
        focus: null, focusOwner: null, windowX: saved.windowX, windowY: saved.windowY });
}
