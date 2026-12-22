/** 最初のtouch clickは即時。250ms内の後続touchだけを抑止し、抑止しても期限を延ばさない。 */
export function installTouchActivationGuard(host: HTMLElement): void {
    let deadline = -Infinity;
    let pointer: { id: number; x: number; y: number; moved: boolean } | null = null;
    let completed: { target: Element; at: number } | null = null;
    let forward: HTMLInputElement | null = null;
    let canceled = false; let lastTouch = false;
    host.addEventListener('pointerdown', event => {
        completed = null; forward = null;
        canceled = false; lastTouch = event.pointerType === 'touch';
        pointer = event.pointerType === 'touch' ? { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false } : null;
    }, { capture: true, passive: true });
    host.addEventListener('pointermove', event => {
        if (pointer?.id === event.pointerId && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 12) pointer.moved = true;
    }, { capture: true, passive: true });
    host.addEventListener('pointercancel', () => { canceled = lastTouch; pointer = null; completed = null; forward = null; }, { capture: true, passive: true });
    host.addEventListener('pointerup', event => {
        if (pointer?.id === event.pointerId) {
            canceled = pointer.moved;
            if (!pointer.moved && event.target instanceof Element) completed = { target: event.target, at: performance.now() };
        }
        pointer = null;
    }, { capture: true, passive: true });
    host.addEventListener('click', event => {
        if (!(event.target instanceof Element)) return;
        const target = event.target;
        const nativeTouch = typeof PointerEvent !== 'undefined' && event instanceof PointerEvent && event.pointerType === 'touch';
        if (event.detail === 0 && !nativeTouch) return;
        // Safari等のMouseEvent clickは、完了したtouch pointer列と対象を照合する。
        const touch = nativeTouch || (completed !== null && performance.now() - completed.at < 1000 &&
            (completed.target === target || completed.target.contains(target) || target.contains(completed.target)));
        if ((!touch && !(lastTouch && canceled)) || !target.closest('button, input[type=checkbox], input[type=radio], summary, a, label')) return;
        if (canceled) { event.preventDefault(); event.stopImmediatePropagation(); return; }
        if (forward === target) { forward = null; return; }
        if (performance.now() < deadline) { event.preventDefault(); event.stopImmediatePropagation(); return; }
        deadline = performance.now() + 250;
        const label = target.closest('label'); forward = label?.control instanceof HTMLInputElement && label.control !== target ? label.control : null;
    }, { capture: true });
}
