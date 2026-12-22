import { isRevision, parseQuizJson } from '../../core/schema.ts';
import { prepareQuiz } from '../../core/quiz-engine.ts';
import { conceptId, parsePackageId, patternId } from '../../core/identity.ts';
import type { PackageId, Revision } from '../../core/identity.ts';
import { none, some } from '../../core/result.ts';
import type { Option } from '../../core/result.ts';

export type ReplayIndex = Readonly<{
    packageId: PackageId; revision: Revision;
    patterns: ReadonlySet<string>; concepts: ReadonlySet<string>;
    /** available question ID → scoped pattern ID。両者は検証済み題庫から導出する。 */
    questions: ReadonlyMap<string, string>;
}>;
type Entry = Readonly<{ index: ReplayIndex; bytes: number }>;

/** 接続内だけの派生索引。未知値や可変のsession/replayメタデータは保存しない。 */
export class ReplayValidationCache {
    private readonly packages = new Map<PackageId, Map<string, Entry>>();
    private readonly recent = new Map<Entry, true>();
    private readonly maxEntries: number;
    private readonly maxBytes: number;
    private bytes = 0;

    constructor(maxEntries = 32, maxBytes = 8 * 1024 * 1024) {
        if (!Number.isSafeInteger(maxEntries) || !Number.isSafeInteger(maxBytes) || maxEntries < 0 || maxBytes < 0) throw new RangeError('Invalid replay cache limits');
        this.maxEntries = maxEntries; this.maxBytes = maxBytes;
    }

    get usage(): Readonly<{ entries: number; estimatedBytes: number }> { return { entries: this.recent.size, estimatedBytes: this.bytes }; }
    clear(): void { this.packages.clear(); this.recent.clear(); this.bytes = 0; }

    read(id: unknown, revision: unknown): Option<ReplayIndex> {
        const packageId = parsePackageId(id);
        if (!packageId.ok || typeof revision !== 'string') return none;
        const known = this.packages.get(packageId.value)?.get(revision);
        if (known !== undefined) {
            this.recent.delete(known); this.recent.set(known, true);
            return some(known.index);
        }
        // 文字列の全文一致だけを再利用する。別revisionは必ずcanonical検証を通る。
        if (!isRevision(revision)) return none;
        const quiz = parseQuizJson(revision); if (!quiz.ok) return none;
        const prepared = prepareQuiz(quiz.value, packageId.value, revision);
        const patterns = new Set(quiz.value.patterns.map(pattern => String(patternId(packageId.value, pattern.id))));
        const concepts = new Set(quiz.value.table.map(row => String(conceptId(packageId.value, row.conceptId.kind === 'some' ? row.conceptId.value : row.id))));
        const questions = new Map(prepared.candidates.map(candidate => [String(candidate.id), String(candidate.patternId)]));
        const index: ReplayIndex = { packageId: packageId.value, revision, patterns, concepts, questions };
        // UTF-16文字列と索引要素の管理領域を課金する。実heap byte数の測定値ではない。
        let bytes = 256 + 2 * (packageId.value.length + revision.length);
        for (const key of patterns) bytes += 64 + 2 * key.length;
        for (const key of concepts) bytes += 64 + 2 * key.length;
        for (const [key, value] of questions) bytes += 64 + 2 * (key.length + value.length);
        if (this.maxEntries === 0 || bytes > this.maxBytes) return some(index);
        const entry: Entry = { index, bytes };
        const revisions = this.packages.get(packageId.value) ?? new Map<string, Entry>();
        revisions.set(revision, entry); this.packages.set(packageId.value, revisions);
        this.recent.set(entry, true); this.bytes += bytes;
        while (this.recent.size > this.maxEntries || this.bytes > this.maxBytes) {
            const oldest = this.recent.keys().next(); if (oldest.done) break;
            this.recent.delete(oldest.value); this.bytes -= oldest.value.bytes;
            const group = this.packages.get(oldest.value.index.packageId);
            group?.delete(oldest.value.index.revision);
            if (group?.size === 0) this.packages.delete(oldest.value.index.packageId);
        }
        return some(index);
    }
}
