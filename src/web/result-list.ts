/** 表現を省略せず、長い結果一覧のDOM生成だけを短いtaskへ分ける。 */
export function appendResultList<T>(parent: HTMLElement, entries: readonly T[], render: (entry: T) => HTMLLIElement): () => void {
    const list = document.createElement('ol'); list.className = 'result-list';
    parent.append(list);
    if (entries.length <= 10) { for (const entry of entries) list.append(render(entry)); return () => {}; }
    const progress = document.createElement('div'); progress.className = 'result-list-progress';
    const status = document.createElement('span'); status.setAttribute('role', 'status'); status.textContent = '結果の詳細を準備中…';
    const all = document.createElement('button'); all.type = 'button'; all.textContent = 'すべて表示';
    progress.append(status, all); list.before(progress); list.setAttribute('aria-busy', 'true');
    const lifetime = new AbortController();
    let index = 0; let frame: number | null = null; let task: number | null = null;
    const cancelScheduled = (): void => {
        if (frame !== null) cancelAnimationFrame(frame); if (task !== null) clearTimeout(task);
        frame = null; task = null;
    };
    const append = (limit: number, budget: number): void => {
        const start = performance.now(); const fragment = document.createDocumentFragment();
        while (index < entries.length && index < limit) {
            const entry = entries[index]; if (entry === undefined) break;
            fragment.append(render(entry)); index += 1;
            // 単一回答の描画は分割しない。複雑な一問だけで予算を超える場合がある。
            if (performance.now() - start >= budget) break;
        }
        list.append(fragment);
        if (index === entries.length) {
            list.setAttribute('aria-busy', 'false'); status.textContent = `${entries.length}件の詳細を表示した。`;
            // 明示操作後のfocusと、後続項目の追加前後のscroll位置を保つ。
            all.setAttribute('aria-disabled', 'true'); all.textContent = 'すべて表示済み';
        }
    };
    const flush = (): void => {
        if (lifetime.signal.aborted || !list.isConnected || index === entries.length) return;
        cancelScheduled(); append(entries.length, Infinity);
    };
    const schedule = (): void => {
        frame = requestAnimationFrame(() => {
            frame = null; if (lifetime.signal.aborted) return;
            task = window.setTimeout(() => {
                task = null; if (lifetime.signal.aborted || !list.isConnected) return;
                append(entries.length, 8); if (index < entries.length) schedule();
            }, 0);
        });
    };
    all.addEventListener('click', flush, { signal: lifetime.signal });
    window.addEventListener('beforeprint', flush, { signal: lifetime.signal });
    window.addEventListener('keydown', event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') flush(); }, { signal: lifetime.signal });
    append(10, Infinity); schedule();
    return () => { lifetime.abort(); cancelScheduled(); };
}
