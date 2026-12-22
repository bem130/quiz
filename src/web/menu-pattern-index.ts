import type { PatternId } from '../core/identity.ts';
import type { PreparedQuiz } from '../core/quiz-engine.ts';

export type MenuPatternIndex = Readonly<{
    patterns: ReadonlyMap<string, Readonly<{ id: PatternId; count: number }>>;
    ids: readonly PatternId[];
}>;

/** prepared値は不変。候補は保持・複製せず、初出順のpattern情報だけを再利用する。 */
export function createMenuPatternIndex(): Readonly<{ get(prepared: PreparedQuiz): MenuPatternIndex }> {
    const cache = new WeakMap<PreparedQuiz, MenuPatternIndex>();
    return { get(prepared) {
        const existing = cache.get(prepared); if (existing) return existing;
        const patterns = new Map<string, { id: PatternId; count: number }>();
        const ids: PatternId[] = [];
        for (const candidate of prepared.candidates) {
            const group = patterns.get(candidate.pattern.id);
            if (group) group.count += 1;
            else { patterns.set(candidate.pattern.id, { id: candidate.patternId, count: 1 }); ids.push(candidate.patternId); }
        }
        const index: MenuPatternIndex = { patterns, ids }; cache.set(prepared, index); return index;
    } };
}
