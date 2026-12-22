import { isPrecacheDiagnostic } from '../core/precache-diagnostic.ts';

/** 利用者向けの既存案内は維持し、開発者consoleだけへ限定した診断情報を表示する。 */
export function installPrecacheDiagnostics(workerUrl: URL): void {
    if (!('serviceWorker' in navigator)) return;
    try {
        navigator.serviceWorker.addEventListener('message', event => {
            try {
                const data: unknown = event.data;
                if (!(event.source instanceof ServiceWorker) || event.source.scriptURL !== workerUrl.href || !isPrecacheDiagnostic(data)) return;
                console.warn('Quiz precache failure', data);
            } catch { /* 診断の不備によって通常の画面操作を妨げない。 */ }
        });
    } catch { /* opaque origin等でgetterが拒否されても通常の起動処理を継続する。 */ }
}
