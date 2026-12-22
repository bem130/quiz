import type { AnswerResult } from '../core/records.ts';
import type { FinishReason, Selection } from '../core/session.ts';

const ANSWERS = {
    strong: '正解', weak: '正解（復習推奨）', wrong: '不正解', idk: '分からない', timeout: '時間切れ'
} satisfies Readonly<Record<AnswerResult, string>>;
const FINISH = {
    target: '指定した問題数に到達', time: '制限時間に到達', drained: '今取り組める問題がなくなった',
    exhausted: '今回の出題候補を使い切った', interrupted: '中断した'
} satisfies Readonly<Record<FinishReason, string>>;
export function finishReasonLabel(reason: FinishReason): string { return FINISH[reason]; }
export function resultLabel(result: AnswerResult, selection: Selection): string {
    if (result === 'idk' && selection.kind === 'idk') return selection.nearestOptionId.kind === 'some' ?
        '分からない（近い選択肢を記録・正誤判定なし）' : '分からない（選択肢を選ばずスキップ）';
    return ANSWERS[result];
}
