/** 描画済みsafe SVGだけを拡大する。通信・数式/分子の再解析・回答処理を持たない。 */
export function createFigureZoom(): Readonly<{
    attach(svg: SVGSVGElement, controls: HTMLElement, label: string): void;
    reset(): void;
    isOpen(): boolean;
}> {
    const figures = new Map<SVGSVGElement, HTMLButtonElement>();
    const roots = new Map<HTMLElement, SVGSVGElement>();
    let active: Readonly<{ dialog: HTMLDialogElement; dismiss(restore: boolean): void }> | null = null;
    let serial = 0;
    const pending = new Set<SVGSVGElement>();
    let visibilityFrame: number | null = null;
    const updateButtons = (): void => {
        visibilityFrame = null;
        const changes: [HTMLButtonElement, boolean][] = [];
        for (const svg of pending) {
            const button = figures.get(svg); if (!button || !svg.isConnected) continue;
            const box = svg.viewBox.baseVal; const shown = svg.getBoundingClientRect();
            const small = shown.width < box.width * .98 || shown.height < box.height * .98 ||
                [...svg.querySelectorAll('text')].some(text => {
                    // 定義用の文字は直接表示されないため、拡大判定に使わない。
                    if (text.closest('defs,symbol,clipPath,marker')) return false;
                    const height = text.getBoundingClientRect().height; return height > 0 && height < 16;
                });
            const hidden = !small || shown.width <= 0 || shown.height <= 0;
            if (button.hidden !== hidden) changes.push([button, hidden]);
        }
        pending.clear();
        for (const [button, hidden] of changes) button.hidden = hidden;
    };
    // ボタンの出現でスクロールバーが増えると、観測中の図の幅も変わる。
    // 通知中は配置を変えず、次のフレームで全図の計測を終えてから表示を切り替える。
    const resize = new ResizeObserver(entries => {
        for (const entry of entries) if (entry.target instanceof SVGSVGElement) pending.add(entry.target);
        if (visibilityFrame === null && pending.size > 0) visibilityFrame = requestAnimationFrame(updateButtons);
    });
    const open = (svg: SVGSVGElement, opener: HTMLButtonElement, label: string): void => {
        if (active || !svg.isConnected || opener.hidden) return;
        const sourceRoot = svg.parentElement;
        const copy = svg.cloneNode(true); if (!(copy instanceof SVGSVGElement)) return;
        const nodes = [copy, ...copy.querySelectorAll('*')]; const ids = new Map<string, string>();
        const prefix = `figure-zoom-${++serial}-`;
        for (const [index, node] of nodes.entries()) if (node.id) ids.set(node.id, `${prefix}${index}`);
        for (const node of nodes) for (const attribute of [...node.attributes]) {
            if (attribute.name === 'id') node.id = ids.get(attribute.value) ?? attribute.value;
            else if (['href', 'fill', 'stroke', 'clip-path', 'marker-start', 'marker-mid', 'marker-end'].includes(attribute.localName)) {
                const href = attribute.localName === 'href' ? ids.get(attribute.value.slice(1)) : undefined;
                const value = href ? `#${href}` : attribute.value.replace(/url\(#([^)]*)\)/gu, (whole: string, id: string) => {
                    const target = ids.get(id); return target ? `url(#${target})` : whole;
                });
                if (value !== attribute.value) node.setAttributeNS(attribute.namespaceURI, attribute.name, value);
            }
        }
        const dialog = document.createElement('dialog'); dialog.className = 'figure-zoom-dialog'; dialog.setAttribute('aria-label', label);
        const header = document.createElement('div'); header.className = 'figure-zoom-header';
        const title = document.createElement('h2'); title.textContent = label;
        const close = document.createElement('button'); close.type = 'button'; close.textContent = '拡大を閉じる';
        header.append(title, close);
        const toolbar = document.createElement('div'); toolbar.className = 'figure-zoom-toolbar';
        const less = document.createElement('button'); less.type = 'button'; less.textContent = '縮小';
        const more = document.createElement('button'); more.type = 'button'; more.textContent = '拡大';
        const fit = document.createElement('button'); fit.type = 'button'; fit.textContent = '画面に合わせる';
        const labelNode = document.createElement('label'); labelNode.textContent = '拡大率（画面基準） ';
        const range = document.createElement('input'); range.type = 'range'; range.min = '100'; range.max = '400'; range.step = '25'; range.value = '100'; range.setAttribute('aria-label', '図の拡大率');
        const value = document.createElement('output'); value.textContent = '100%'; labelNode.append(range, value);
        toolbar.append(less, more, fit, labelNode);
        const frame = document.createElement('div'); frame.className = 'figure-zoom-frame'; frame.tabIndex = 0; frame.setAttribute('aria-label', '拡大した図のスクロール領域');
        // 図の中心を自前で保持し、ブラウザーのscroll anchoringと競合させない。
        frame.style.overflowAnchor = 'none';
        const canvas = document.createElement('div'); canvas.className = 'figure-zoom-canvas diagram'; canvas.append(copy); frame.append(canvas);
        const help = document.createElement('p'); help.className = 'figure-zoom-help'; help.textContent = '倍率を上げると図をスクロールできる。この画面の操作では解答しない。';
        dialog.append(header, toolbar, help, frame);
        const width = svg.viewBox.baseVal.width; const height = svg.viewBox.baseVal.height;
        let scale = 100;
        let center = { x: .5, y: .5 };
        let geometry = { width: 0, height: 0, viewportWidth: 0, viewportHeight: 0 };
        const rememberCenter = (): void => {
            if (geometry.width <= 0 || geometry.height <= 0) return;
            // 画面回転によるlayout/clamp後のscroll通知で、変更前の中心を失わない。
            if (frame.clientWidth !== geometry.viewportWidth || frame.clientHeight !== geometry.viewportHeight) return;
            center = {
                x: (frame.scrollLeft + Math.min(geometry.width, geometry.viewportWidth) / 2) / geometry.width,
                y: (frame.scrollTop + Math.min(geometry.height, geometry.viewportHeight) / 2) / geometry.height
            };
        };
        const update = (reset = false): void => {
            const fitWidth = Math.min(width, frame.clientWidth, frame.clientHeight * width / height);
            const displayWidth = Math.max(1, fitWidth * scale / 100); const displayHeight = displayWidth * height / width;
            copy.style.width = `${displayWidth}px`; copy.style.height = `${displayHeight}px`; copy.style.maxWidth = 'none'; copy.style.maxHeight = 'none';
            canvas.style.width = `${displayWidth}px`; canvas.style.height = `${displayHeight}px`;
            // CSSOMのscroll範囲へ明示的にclampする。余白も図の一部として扱う。
            frame.scrollLeft = reset ? 0 : Math.max(0, Math.min(frame.scrollWidth - frame.clientWidth, center.x * displayWidth - Math.min(displayWidth, frame.clientWidth) / 2));
            frame.scrollTop = reset ? 0 : Math.max(0, Math.min(frame.scrollHeight - frame.clientHeight, center.y * displayHeight - Math.min(displayHeight, frame.clientHeight) / 2));
            geometry = { width: displayWidth, height: displayHeight, viewportWidth: frame.clientWidth, viewportHeight: frame.clientHeight };
            rememberCenter();
            range.value = String(scale); range.setAttribute('aria-valuetext', `${scale}%`); value.value = `${scale}%`; less.disabled = scale === 100; more.disabled = scale === 400;
        };
        const change = (next: number): void => { rememberCenter(); scale = Math.max(100, Math.min(400, next)); update(); };
        frame.addEventListener('scroll', rememberCenter, { passive: true });
        range.addEventListener('input', () => change(Number(range.value)));
        less.addEventListener('click', () => change(scale - 25)); more.addEventListener('click', () => change(scale + 25));
        fit.addEventListener('click', () => { scale = 100; center = { x: .5, y: .5 }; update(true); });
        let layoutFrame: number | null = null;
        const observer = new ResizeObserver(() => {
            if (layoutFrame === null && (geometry.viewportWidth !== frame.clientWidth || geometry.viewportHeight !== frame.clientHeight)) {
                layoutFrame = requestAnimationFrame(() => { layoutFrame = null; update(); });
            }
        });
        observer.observe(frame);
        const dismiss = (restore: boolean): void => {
            if (active?.dialog !== dialog) return;
            if (layoutFrame !== null) cancelAnimationFrame(layoutFrame);
            active = null; observer.disconnect(); if (dialog.open) dialog.close(); dialog.remove();
            if (restore && opener.isConnected && !opener.hidden) opener.focus({ preventScroll: true });
            else if (restore && sourceRoot?.isConnected) {
                const currentSvg = sourceRoot instanceof HTMLElement ? roots.get(sourceRoot) : undefined;
                const currentButton = currentSvg ? figures.get(currentSvg) : undefined;
                if (currentButton && !currentButton.hidden) { currentButton.focus({ preventScroll: true }); return; }
                const fallback = sourceRoot.closest<HTMLElement>('.choice,.question-text');
                if (fallback) { const hadIndex = fallback.hasAttribute('tabindex'); if (!hadIndex) fallback.tabIndex = -1; fallback.focus({ preventScroll: true }); if (!hadIndex) fallback.removeAttribute('tabindex'); }
            }
        };
        close.addEventListener('click', () => dismiss(true));
        dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(true); });
        dialog.addEventListener('close', () => dismiss(true));
        dialog.addEventListener('keydown', event => {
            if (event.key !== 'Tab') return;
            const controls = [...dialog.querySelectorAll<HTMLElement>('button,input,[tabindex="0"]')].filter(node => !node.hasAttribute('disabled') && !node.hidden);
            const first = controls.at(0); const last = controls.at(-1);
            if (!first || !last) return;
            const outside = !dialog.contains(document.activeElement);
            if (event.shiftKey && (document.activeElement === first || outside)) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && (document.activeElement === last || outside)) { event.preventDefault(); first.focus(); }
        });
        active = { dialog, dismiss };
        // 同じhostに置き、既存touch activation guardを通す。native modalが背景をinertにする。
        (opener.closest('#app') ?? document.body).append(dialog); dialog.showModal(); update(); close.focus();
    };
    return {
        attach(svg, controls, label): void {
            const old = figures.get(svg); if (old) return;
            const root = svg.parentElement; if (!(root instanceof HTMLElement)) return;
            const previous = roots.get(root);
            if (previous) { resize.unobserve(previous); pending.delete(previous); figures.get(previous)?.remove(); figures.delete(previous); }
            const button = document.createElement('button'); button.type = 'button'; button.className = 'figure-zoom-open'; button.textContent = `${label}を拡大`; button.hidden = true;
            const alt = svg.getAttribute('aria-label') ?? '図'; const description = `${label}：${alt}`;
            button.setAttribute('aria-label', `${description}を拡大`);
            button.addEventListener('click', () => open(svg, button, description));
            controls.append(button); figures.set(svg, button); roots.set(root, svg); resize.observe(svg);
        },
        reset(): void {
            if (visibilityFrame !== null) cancelAnimationFrame(visibilityFrame);
            visibilityFrame = null; pending.clear();
            active?.dismiss(false); resize.disconnect(); figures.clear(); roots.clear();
        },
        isOpen: () => active !== null
    };
}
