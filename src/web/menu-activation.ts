/** pattern checkboxのnative Space clickが完了するまで、同じmenuのDOM交換を保留する。 */
export function installMenuActivationBoundary(host: HTMLElement, enabled: () => boolean, settled: () => void): Readonly<{
    isActive(): boolean; reset(): void;
}> {
    let active = false;
    let control: HTMLInputElement | null = null;
    let generation = 0;
    const release = (): void => {
        if (!active) return;
        const current = ++generation;
        requestAnimationFrame(() => {
            if (generation !== current) return;
            active = false;
            control = null;
            settled();
        });
    };
    host.addEventListener('keydown', event => {
        if (event.key !== ' ' || event.repeat || event.isComposing || !enabled()) return;
        const target = event.target;
        if (!(target instanceof HTMLInputElement) || target.type !== 'checkbox' || !target.hasAttribute('data-pattern-id')) return;
        generation += 1;
        control = target;
        active = true;
    }, { capture: true });
    // focusが別の要素へ移っても、キーを放したら保留を解除する。
    window.addEventListener('keyup', event => { if (event.key === ' ') release(); }, { capture: true });
    const cancel = (): void => {
        if (!active) return;
        // windowを離れたSpace操作はcancel扱い。非表示中のRAF再開を待たない。
        generation += 1;
        active = false;
        control = null;
        settled();
    };
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') cancel(); });
    host.addEventListener('click', event => {
        if (!active || event.target === control) return;
        const target = event.target;
        cancel();
        // 別controlへの切替では最新menuを先に確定し、交換で失効した旧callbackを呼ばない。
        if (target instanceof Node && !target.isConnected) { event.preventDefault(); event.stopImmediatePropagation(); }
    }, { capture: true });
    return { isActive: () => active, reset() { generation += 1; active = false; control = null; } };
}
