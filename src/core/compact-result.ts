import type { PackageId, PackageSource, Revision } from './identity.ts';
import { parseRecordKey } from './identity.ts';
import { plainText } from './content.ts';
import { getRowValue } from './model.ts';
import type { Row, RowValue, Token } from './model.ts';
import type { AnswerResult } from './records.ts';
import type { SessionState } from './session.ts';
import { err, ok } from './result.ts';
import type { Result } from './result.ts';

/** Content matching identifies a commit containing the data, not a Pages deployment. */
export type CompactGit = Readonly<{ kind: 'unknown' }> | Readonly<{
    kind: 'verified'; repository: string; commit: string; verification: 'pinned-url' | 'content-matches-commit';
}>;
export type CompactSourceInput = Readonly<{ packageId: PackageId; revision: Revision; source: PackageSource; git: CompactGit }>;
export type CompactResult = Readonly<{
    format: 'quiz-result'; version: 2;
    sources: readonly Readonly<{ file: string; source: string; kind: 'remote' | 'draft'; git: CompactGit }>[];
    answers: readonly Readonly<{
        /** sourceだけはsourcesの0-based index。他の番号と選択位置は1-based。 */
        source: number; number: number; rowId: string; patternId: string; rowNumber: number;
        question: string; choices: readonly string[]; selected: number | null; correct: number; nearby: number | null;
        result: AnswerResult; answerMs: number;
    }>[];
}>;
export type CompactResultError = Readonly<{ kind: 'snapshot' | 'source' | 'text-budget' | 'output-budget' | 'unsupported'; detail: string }>;
const UNKNOWN: CompactGit = Object.freeze({ kind: 'unknown' });
const MAX_OUTPUT = 1_000_000;
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('ja', { granularity: 'grapheme' }) : undefined;
function object(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function matrix(value: RowValue): value is readonly (readonly Token[])[] { return Array.isArray(value) && value.every((item: unknown) => Array.isArray(item)); }
function list(value: RowValue): value is readonly Token[] { return Array.isArray(value) && value.every((item: unknown) => !Array.isArray(item)); }
function tokenObject(value: RowValue): value is Exclude<Token, string> { return typeof value === 'object' && !Array.isArray(value); }
function failure(kind: CompactResultError['kind'], detail: string): Result<never, CompactResultError> { return err({ kind, detail }); }
function short(text: string, maximum: number): Result<string, CompactResultError> {
    if (!segmenter) return failure('unsupported', 'このブラウザーは書記素の区切り判定に対応していないため、短い結果JSONを作成できない。対応ブラウザーで再試行する。');
    let output = ''; let count = 0;
    for (const part of segmenter.segment(text)) {
        if (count === maximum) break;
        // A single grapheme can contain arbitrarily many combining marks. Never split it.
        if (output.length + part.segment.length > 4096) return failure('text-budget', '表示文字の結合列が長すぎる。');
        output += part.segment; count += 1;
    }
    return ok(output);
}
function project(tokens: readonly Token[], row: Row, maximum: number, question: boolean): Result<string, CompactResultError> {
    if (!segmenter) return failure('unsupported', 'このブラウザーは書記素の区切り判定に対応していないため、短い結果JSONを作成できない。対応ブラウザーで再試行する。');
    let prefix = ''; let visits = 0; let limited = false; let complete = false;
    const append = (value: string, markup = true): void => {
        if (complete || limited) return;
        const text = markup ? plainText(value) : value;
        for (let start = 0; start < text.length;) {
            let end = Math.min(start + 1024, text.length);
            // Do not mistake half a surrogate pair for a completed grapheme boundary.
            const last = text.charCodeAt(end - 1);
            if (end < text.length && last >= 0xd800 && last <= 0xdbff) end += 1;
            prefix = (prefix + text.slice(start, end)).replace(/\s+/gu, ' ').trimStart();
            start = end;
            let count = 0;
            for (const part of segmenter.segment(prefix)) {
                if (count === maximum) {
                    const code = part.segment.charCodeAt(0);
                    if (part.index === prefix.length - 1 && code >= 0xd800 && code <= 0xdbff) break;
                    prefix = prefix.slice(0, part.index); complete = true; return;
                }
                if (part.segment.length > 4096) { limited = true; return; }
                count += 1;
            }
        }
    };
    const value = (entry: RowValue, depth: number): void => {
        if (matrix(entry)) {
            for (const [index, item] of entry.entries()) { if (index > 0) append(' / ', false); walk(item, depth + 1); if (limited || complete) break; }
        } else if (list(entry)) walk(entry, depth + 1);
        else if (tokenObject(entry)) walk([entry], depth + 1);
        else append(String(entry));
    };
    const walk = (entries: readonly Token[], depth: number): void => {
        if (depth > 64) { limited = true; return; }
        for (const token of entries) {
            if (complete) return;
            visits += 1; if (visits > 65_536 || limited) { limited = true; return; }
            if (typeof token === 'string') { append(token); continue; }
            switch (token.type) {
                case 'key': { const field = getRowValue(row, token.field); if (field.kind === 'some') value(field.value, depth); break; }
                case 'listkey': {
                    const field = getRowValue(row, token.field);
                    if (field.kind === 'some' && Array.isArray(field.value)) {
                        for (const [index, item] of field.value.entries()) {
                            if (!Array.isArray(item)) continue;
                            if (index > 0) walk(token.separatorTokens, depth + 1);
                            walk(item, depth + 1); if (limited || complete) break;
                        }
                    }
                    break;
                }
                case 'ruby': walk(token.base, depth + 1); break;
                case 'hide': if (question) append('＿＿＿', false); else walk(token.value, depth + 1); break;
                case 'svg': append(token.alt); break; // Never read SVG source, even for the budget or cache key.
                case 'smiles': case 'katex': {
                    if (token.type === 'smiles') append('化学構造: ', false);
                    if (token.source.kind === 'literal') append(token.source.value, false);
                    else { const field = getRowValue(row, token.source.field); if (field.kind === 'some' && typeof field.value === 'string') append(field.value, false); }
                    break;
                }
                case 'br': case 'hr': append(' ', false); break;
            }
        }
    };
    walk(tokens, 0);
    return limited ? failure('text-budget', '問題文の表示用投影が処理上限を超える。') : short(prefix.trimEnd(), maximum);
}
function git(input: CompactGit): CompactGit {
    if (input.kind !== 'verified' || input.repository.length > 2048 || !/^[a-f\d]{40}$/iu.test(input.commit) ||
        !/^(?:https:\/\/github\.com\/)?[a-z\d_.-]+\/[a-z\d_.-]+$/iu.test(input.repository) ||
        !['pinned-url', 'content-matches-commit'].includes(input.verification)) return UNKNOWN;
    return { kind: 'verified', repository: input.repository, commit: input.commit, verification: input.verification };
}
function sourceOf(id: PackageId): Result<PackageSource, CompactResultError> {
    const parts = parseRecordKey(id); const kind = parts.ok ? parts.value[0] : undefined; const source = parts.ok ? parts.value[1] : undefined;
    return typeof source === 'string' && kind === 'remote' ? ok({ kind, url: source }) : typeof source === 'string' && kind === 'draft' ? ok({ kind, id: source }) : failure('source', '題庫の出典を取得できない。');
}

export function buildCompactResult(history: SessionState['history'], metadata: readonly CompactSourceInput[]): Result<CompactResult, CompactResultError> {
    if (history.length > 10_000 || metadata.length > 10_000) return failure('output-budget', '結果または出典の件数が多すぎる。');
    const inputs = new Map<PackageId, Map<Revision, CompactSourceInput | null>>();
    for (const input of metadata) {
        const revisions = inputs.get(input.packageId) ?? new Map<Revision, CompactSourceInput | null>();
        // Ambiguous claims are discarded instead of choosing the last alleged commit.
        if (revisions.has(input.revision)) revisions.set(input.revision, null); else revisions.set(input.revision, input);
        inputs.set(input.packageId, revisions);
    }
    const rows = new Map<Revision, ReadonlyMap<string, number>>(); let snapshotUnits = 0;
    const sources: CompactResult['sources'][number][] = []; const answers: CompactResult['answers'][number][] = []; let outputUnits = 128;
    const sourceIndices = new Map<PackageId, Map<Revision, number>>();
    for (const [index, entry] of history.entries()) {
        const q = entry.question;
        let numbers = rows.get(q.revision);
        if (!numbers) {
            snapshotUnits += q.revision.length; if (snapshotUnits > 16_777_216) return failure('snapshot', '出題時snapshotの処理上限を超える。');
            let snapshot: unknown; try { snapshot = JSON.parse(q.revision); } catch { return failure('snapshot', '出題時snapshotを解釈できない。'); }
            if (!object(snapshot) || !Array.isArray(snapshot['table'])) return failure('snapshot', '出題時の行番号を取得できない。');
            const found = new Map<string, number>();
            for (const [position, item] of snapshot['table'].entries()) {
                if (!object(item) || typeof item['id'] !== 'string' || found.has(item['id'])) return failure('snapshot', '出題時snapshotの行IDが不正である。');
                found.set(item['id'], position + 1);
            }
            rows.set(q.revision, found); numbers = found;
        }
        const rowNumber = numbers.get(q.row.id); if (rowNumber === undefined) return failure('snapshot', '出題時の行がsnapshotに存在しない。');
        if (q.row.id.length > 4096 || q.pattern.id.length > 4096) return failure('output-budget', '問題識別子が長すぎる。省略せず出力を中止した。');
        const revisions = sourceIndices.get(q.packageId) ?? new Map<Revision, number>();
        let source = revisions.get(q.revision);
        if (source === undefined) {
            const known = inputs.get(q.packageId)?.get(q.revision); const fallback = sourceOf(q.packageId); if (!fallback.ok) return fallback;
            const original = fallback.value; // The identity is authoritative; metadata cannot replace it.
            const location = original.kind === 'remote' ? original.url : original.id;
            if (location.length > 8192) return failure('source', '出典が長すぎる。省略せず出力を中止した。');
            const supplied = known?.source; const consistent = supplied?.kind === original.kind && (supplied.kind === 'remote' ? supplied.url : supplied.id) === location;
            const path = original.kind === 'remote' ? location.split(/[?#]/u)[0] ?? location : location;
            const filename = path.split('/').at(-1) || path;
            let decoded = filename; try { if (original.kind === 'remote') decoded = decodeURIComponent(filename); } catch { /* Keep malformed URL escapes as a display name. */ }
            const file = short(decoded, 64); if (!file.ok) return file;
            source = sources.length; sources.push({ file: file.value, source: location, kind: original.kind, git: consistent && known ? git(known.git) : UNKNOWN });
            outputUnits += JSON.stringify(sources.at(-1)).length + 1;
            if (outputUnits > MAX_OUTPUT) return failure('output-budget', '短い結果の出力上限を超える。');
            revisions.set(q.revision, source); sourceIndices.set(q.packageId, revisions);
        }
        const question = project(q.pattern.tokens, q.row, 24, true); if (!question.ok) return question;
        const choices: string[] = [];
        for (const option of q.options) { const text = project(option.tokens, option.row, 12, false); if (!text.ok) return text; choices.push(text.value); }
        const selectedIndex = entry.selection.kind === 'option' ? q.options.findIndex(option => entry.selection.kind === 'option' && option.id === entry.selection.optionId) : -1;
        const nearbyIndex = entry.selection.kind === 'idk' && entry.selection.nearestOptionId.kind === 'some' ? q.options.findIndex(option => entry.selection.kind === 'idk' && entry.selection.nearestOptionId.kind === 'some' && option.id === entry.selection.nearestOptionId.value) : -1;
        const correct = q.options.findIndex(option => option.id === q.correctOptionId); if (correct < 0) return failure('snapshot', '正答の位置を取得できない。');
        answers.push({ source, number: index + 1, rowId: q.row.id, patternId: q.pattern.id, rowNumber, question: question.value, choices,
            selected: selectedIndex < 0 ? null : selectedIndex + 1, nearby: nearbyIndex < 0 ? null : nearbyIndex + 1, correct: correct + 1, result: entry.attempt.result, answerMs: entry.attempt.answerMs });
        outputUnits += JSON.stringify(answers.at(-1)).length + 1;
        if (outputUnits > MAX_OUTPUT) return failure('output-budget', '短い結果の出力上限を超える。');
    }
    const output: CompactResult = { format: 'quiz-result', version: 2, sources, answers };
    return JSON.stringify(output).length <= MAX_OUTPUT ? ok(output) : failure('output-budget', '短い結果の出力上限を超える。');
}
export function formatCompactResult(value: CompactResult): Result<string, CompactResultError> {
    const text = JSON.stringify(value, null, 2);
    return text.length <= MAX_OUTPUT ? ok(text) : failure('output-budget', '短い結果の出力上限を超える。');
}
