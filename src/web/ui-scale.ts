export const SCALE_PRESETS = [50, 65, 80, 100, 120, 140, 170] as const;
const MIN = 50;
const MAX = 170;

export function validScale(value: unknown): value is number {
    return typeof value === 'number' && value >= MIN / 100 && value <= MAX / 100;
}

/** ラベルと調整用の入力自体は小さくせず、見本だけを変更する。 */
export function createScaleControl(apply: (scale: number) => void): Readonly<{
    button: HTMLButtonElement;
    sync(scale: number, enabled: boolean): void;
    isOpen(): boolean;
}> {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'ui-scale-open'; button.setAttribute('aria-haspopup', 'dialog');
    let current = 100;
    let active: HTMLDialogElement | null = null;
    button.addEventListener('click', () => {
        if (active || button.disabled) return;
        const dialog = document.createElement('dialog'); dialog.className = 'ui-scale-dialog';
        const title = document.createElement('h2'); title.id = 'ui-scale-title'; title.textContent = '表示サイズ';
        dialog.setAttribute('aria-labelledby', title.id);
        const preview = document.createElement('p'); preview.className = 'ui-scale-preview'; preview.textContent = '問題文の表示例　x² + 1';
        const controls = document.createElement('div'); controls.className = 'ui-scale-inputs';
        const slider = document.createElement('input'); slider.type = 'range'; slider.setAttribute('aria-label', '表示サイズの調整');
        const number = document.createElement('input'); number.type = 'number'; number.inputMode = 'numeric'; number.required = true;
        number.setAttribute('aria-label', '表示サイズ（%）');
        for (const input of [slider, number]) { input.min = String(MIN); input.max = String(MAX); input.step = '1'; }
        const actions = document.createElement('div'); actions.className = 'ui-scale-actions';
        const reset = document.createElement('button'); reset.type = 'button'; reset.textContent = '100%に戻す';
        const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'キャンセル';
        const submit = document.createElement('button'); submit.type = 'submit'; submit.textContent = '適用';
        const form = document.createElement('form');
        controls.append(slider, number, '%'); actions.append(reset, cancel, submit);
        form.append(title, preview, controls, actions); dialog.append(form);
        const show = (percent: number): void => {
            slider.value = String(percent); slider.setAttribute('aria-valuetext', `${percent}%`);
            if (number.valueAsNumber !== percent) number.value = String(percent);
            preview.style.fontSize = `${1.2 * percent / current}rem`;
        };
        show(current);
        slider.addEventListener('input', () => show(slider.valueAsNumber));
        number.addEventListener('input', () => { if (number.validity.valid) show(number.valueAsNumber); });
        reset.addEventListener('click', () => show(100));
        const close = (): void => {
            if (active !== dialog) return;
            active = null;
            if (dialog.open) dialog.close();
            dialog.remove();
            if (!button.disabled) button.focus({ preventScroll: true });
        };
        cancel.addEventListener('click', close);
        dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
        dialog.addEventListener('close', close);
        dialog.addEventListener('keydown', event => {
            if (event.key !== 'Tab') return;
            if (event.shiftKey && document.activeElement === slider) { event.preventDefault(); submit.focus(); }
            else if (!event.shiftKey && document.activeElement === submit) { event.preventDefault(); slider.focus(); }
        });
        form.addEventListener('submit', event => {
            event.preventDefault();
            const percent = number.valueAsNumber;
            if (active !== dialog || !number.validity.valid || !Number.isInteger(percent) || !validScale(percent / 100)) return;
            close(); apply(percent / 100);
        });
        active = dialog;
        // 既存のtouch連打防止と全画面表示の対象に含める。
        (button.closest('#app') ?? document.body).append(dialog);
        dialog.showModal(); slider.focus();
    });
    return {
        button,
        sync(scale, enabled) {
            current = Math.round(scale * 100);
            const label = `表示 ${current}%`;
            if (button.textContent !== label) button.textContent = label;
            button.disabled = !enabled;
            if (!enabled) active?.close();
        },
        isOpen: () => active !== null
    };
}
