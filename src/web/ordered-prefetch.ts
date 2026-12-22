import { err, ok } from '../core/result.ts';
import type { Result } from '../core/result.ts';

async function settled<T>(operation: () => Promise<T>): Promise<Result<T, unknown>> {
    try { return ok(await operation()); } catch (error) { return err(error); }
}

/** 取得だけを先行し、消費は入力順。先頭を消費する間も結果の保持は最大2件にする。 */
export async function orderedPrefetch<T, R>(items: readonly T[], retrieve: (item: T) => Promise<R>, consume: (result: R) => Promise<void>, current: () => boolean): Promise<void> {
    const iterator = items.values();
    const pending: { result: Promise<Result<R, unknown>> }[] = [];
    const fill = (): void => {
        while (pending.length < 2 && current()) {
            const item = iterator.next();
            if (item.done) break;
            pending.push({ result: settled(() => retrieve(item.value)) });
        }
    };
    fill();
    while (pending.length > 0) {
        const next = pending.shift(); if (next === undefined) return;
        const result = await next.result;
        if (!current()) return;
        if (!result.ok) throw result.error;
        await consume(result.value);
        if (!current()) return;
        fill();
    }
}
