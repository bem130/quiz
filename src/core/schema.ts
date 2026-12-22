import { domainError, err, none, ok, some } from './result.ts';
import type { Revision } from './identity.ts';
import type { DomainError, DomainErrorCode, Option, Result } from './result.ts';
import { getRowValue } from './model.ts';
import type {
    EntryFile, HideToken, JsonObject, JsonValue, Palette, PaletteColor, Pattern, QuizFile, Row, RowValue, Style,
    SvgSource, TextSource, TipBlock, Token
} from './model.ts';

const MAX_DEPTH = 64;
/** 各row×patternのhideを完全列挙できる範囲。超過を切り捨てて出題しない。 */
export const MAX_ANSWER_VARIANTS = 1024;
export const MAX_EXPANDED_TOKEN_VISITS = 65_536;
export const MAX_EXPANDED_TEXT_UNITS = 1_000_000;

class SchemaFailure extends Error {
    readonly issue: DomainError;
    constructor(issue: DomainError) {
        super(issue.code);
        this.issue = issue;
    }
}
function fail(code: DomainErrorCode, path: string, detail: string): never {
    throw new SchemaFailure(domainError(code, path, detail));
}
function isArray(value: unknown): value is readonly unknown[] { return Array.isArray(value); }
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !isArray(value);
}
function object(value: unknown, path: string): Readonly<Record<string, unknown>> {
    if (!isRecord(value)) fail('expected-object', path, 'object required');
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) fail('expected-object', path, 'plain object required');
    return value;
}
function array(value: unknown, path: string): readonly unknown[] {
    if (!isArray(value)) fail('expected-array', path, 'array required');
    return value;
}
function text(value: unknown, path: string, nonempty = true): string {
    if (typeof value !== 'string') fail('expected-string', path, 'string required');
    if (nonempty && !value.trim()) fail('invalid-value', path, 'nonempty string required');
    if (value.length > MAX_EXPANDED_TEXT_UNITS) fail('invalid-value', path, `text exceeds ${MAX_EXPANDED_TEXT_UNITS} UTF-16 source text units`);
    return value;
}
function optionalText(value: unknown, path: string, fallback: string): string {
    return value === undefined ? fallback : text(value, path, false);
}
function keys(value: Readonly<Record<string, unknown>>, allowed: readonly string[], path: string): void {
    for (const key of Object.keys(value)) {
        if (!allowed.includes(key)) fail('unsupported-field', `${path}.${key}`, key);
    }
}
function depth(value: number, path: string): void {
    if (value > MAX_DEPTH) fail('too-deep', path, 'maximum token nesting exceeded');
}
function optionalNumber(value: unknown, path: string): Option<number> {
    if (value === undefined) return none;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) fail('invalid-value', path, 'positive finite number required');
    return some(value);
}
function styles(value: unknown, path: string): readonly Style[] {
    if (value === undefined) return [];
    const result: Style[] = [];
    for (const [index, item] of array(value, path).entries()) {
        const style = text(item, `${path}[${index}]`);
        if (style === 'bold' || style === 'italic' || style === 'sans' || style === 'serif') {
            if (!result.includes(style)) result.push(style);
        }
        // v3の拡張スタイルは文字列なら無視する。非文字列は構造不正である。
    }
    return result;
}
function tokenList(value: unknown, path: string, allowHide: boolean, level: number): readonly Token[] {
    depth(level, path);
    return array(value, path).map((item, index) => token(item, `${path}[${index}]`, allowHide, level + 1));
}
function subTokens(value: unknown, path: string, level: number): readonly Token[] {
    return isArray(value) ? tokenList(value, path, false, level) : [token(value, path, false, level)];
}
function source(value: Readonly<Record<string, unknown>>, path: string): TextSource {
    const hasValue = Object.hasOwn(value, 'value');
    const hasField = Object.hasOwn(value, 'field');
    if (hasValue === hasField) fail('invalid-value', path, 'exactly one of value or field is required');
    return hasValue
        ? { kind: 'literal', value: text(value['value'], `${path}.value`, false) }
        : { kind: 'field', field: text(value['field'], `${path}.field`) };
}
function svgSource(value: Readonly<Record<string, unknown>>, path: string): SvgSource {
    const fields = ['value', 'src', 'field'].filter(key => Object.hasOwn(value, key));
    if (fields.length !== 1) fail('invalid-value', path, 'exactly one SVG source is required');
    if (Object.hasOwn(value, 'value')) return { kind: 'inline', value: text(value['value'], `${path}.value`) };
    if (Object.hasOwn(value, 'src')) return { kind: 'file', src: text(value['src'], `${path}.src`) };
    return { kind: 'field', field: text(value['field'], `${path}.field`) };
}
function token(value: unknown, path: string, allowHide: boolean, level: number): Token {
    depth(level, path);
    if (typeof value === 'string') return value;
    const data = object(value, path);
    const type = text(data['type'], `${path}.type`);
    const decoration = styles(data['styles'], `${path}.styles`);
    switch (type) {
        case 'key':
            keys(data, ['type', 'field', 'styles'], path);
            return { type, field: text(data['field'], `${path}.field`), styles: decoration };
        case 'listkey':
            keys(data, ['type', 'field', 'separatorTokens', 'styles'], path);
            return {
                type, field: text(data['field'], `${path}.field`), styles: decoration,
                separatorTokens: data['separatorTokens'] === undefined ? [] : tokenList(data['separatorTokens'], `${path}.separatorTokens`, false, level + 1)
            };
        case 'ruby':
            keys(data, ['type', 'base', 'ruby', 'styles'], path);
            return {
                type, styles: decoration,
                base: subTokens(data['base'], `${path}.base`, level + 1),
                ruby: subTokens(data['ruby'], `${path}.ruby`, level + 1)
            };
        case 'katex':
            keys(data, ['type', 'value', 'field', 'styles'], path);
            return { type, styles: decoration, source: source(data, path) };
        case 'smiles':
            keys(data, ['type', 'value', 'field', 'styles', 'maxHeightEm', 'maxHeightPx', 'zoomPadding'], path);
            return {
                type, styles: decoration, source: source(data, path),
                maxHeightEm: optionalNumber(data['maxHeightEm'], `${path}.maxHeightEm`),
                maxHeightPx: optionalNumber(data['maxHeightPx'], `${path}.maxHeightPx`),
                zoomPadding: optionalNumber(data['zoomPadding'], `${path}.zoomPadding`)
            };
        case 'svg':
            keys(data, ['type', 'value', 'src', 'field', 'alt', 'styles'], path);
            return { type, styles: decoration, source: svgSource(data, path), alt: text(data['alt'], `${path}.alt`) };
        case 'hide': {
            if (!allowHide) fail('nested-hide', path, 'hide is only allowed directly in pattern tokens');
            keys(data, ['type', 'id', 'value', 'display', 'answer', 'styles'], path);
            const display = data['display'] === undefined ? 'inline' : data['display'];
            if (display !== 'inline' && display !== 'none') fail('invalid-value', `${path}.display`, 'inline or none required');
            const answerData = object(data['answer'], `${path}.answer`);
            let answer: HideToken['answer'];
            if (answerData['mode'] === 'choice_from_entities') {
                keys(answerData, ['mode', 'distractorSource'], `${path}.answer`);
                let groupField: Option<string> = none;
                if (answerData['distractorSource'] !== undefined) {
                    const distractor = object(answerData['distractorSource'], `${path}.answer.distractorSource`);
                    keys(distractor, ['groupField'], `${path}.answer.distractorSource`);
                    if (distractor['groupField'] !== undefined) groupField = some(text(distractor['groupField'], `${path}.answer.distractorSource.groupField`));
                }
                answer = { mode: 'choice_from_entities', groupField };
            } else if (answerData['mode'] === 'choice_from_field') {
                keys(answerData, ['mode', 'field'], `${path}.answer`);
                answer = { mode: 'choice_from_field', field: text(answerData['field'], `${path}.answer.field`) };
            } else {
                fail('invalid-value', `${path}.answer.mode`, 'choice_from_entities or choice_from_field required');
            }
            const values = tokenList(data['value'], `${path}.value`, false, level + 1);
            if (!values.length) fail('invalid-value', `${path}.value`, 'hide value must contain tokens');
            return { type, id: text(data['id'], `${path}.id`), value: values, display, answer, styles: decoration };
        }
        case 'br': case 'hr':
            keys(data, ['type', 'styles'], path);
            return { type, styles: decoration };
        default:
            return fail('unsupported-token', `${path}.type`, type);
    }
}
function rowValue(value: unknown, path: string): RowValue {
    if (typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) fail('invalid-value', path, 'finite number required');
        return value;
    }
    if (isArray(value)) {
        if (value.some(isArray)) {
            if (!value.every(isArray)) fail('invalid-value', path, 'mixed token list and matrix');
            return value.map((entry, index) => tokenList(entry, `${path}[${index}]`, false, 0));
        }
        return tokenList(value, path, false, 0);
    }
    return token(value, path, false, 0);
}
function row(value: unknown, path: string): Row {
    const data = object(value, path);
    const id = text(data['id'], `${path}.id`);
    const concept = data['conceptId'] === undefined ? none : some(text(data['conceptId'], `${path}.conceptId`));
    const fields: Record<string, RowValue> = {};
    for (const key of Object.keys(data)) {
        if (key === 'id' || key === 'conceptId') continue;
        Object.defineProperty(fields, key, { value: rowValue(data[key], `${path}.${key}`), enumerable: true });
    }
    return { id, conceptId: concept, fields };
}
function tips(value: unknown, path: string): readonly TipBlock[] {
    if (value === undefined) return [];
    const ids = new Set<string>();
    return array(value, path).map((item, index) => {
        const current = `${path}[${index}]`;
        const data = object(item, current);
        keys(data, ['id', 'when', 'tokens'], current);
        const id = text(data['id'], `${current}.id`);
        if (ids.has(id)) fail('duplicate-id', `${current}.id`, id);
        ids.add(id);
        const when = data['when'] === undefined ? 'after_answer' : data['when'];
        if (when !== 'after_answer' && when !== 'after_correct' && when !== 'after_incorrect') fail('invalid-value', `${current}.when`, 'invalid tip timing');
        return { id, when, tokens: tokenList(data['tokens'], `${current}.tokens`, false, 0) };
    });
}
function pattern(value: unknown, path: string): Pattern {
    const data = object(value, path);
    keys(data, ['id', 'label', 'description', 'tokens', 'tips'], path);
    const id = text(data['id'], `${path}.id`);
    const tokens = tokenList(data['tokens'], `${path}.tokens`, true, 0);
    if (tokens.filter(item => typeof item !== 'string' && item.type === 'hide').length !== 1) {
        fail('hide-count', `${path}.tokens`, 'exactly one top-level hide is required');
    }
    return { id, label: optionalText(data['label'], `${path}.label`, id), description: optionalText(data['description'], `${path}.description`, ''), tokens, tips: tips(data['tips'], `${path}.tips`) };
}
function unique<T extends Readonly<{ id: string }>>(items: readonly T[], path: string): void {
    const ids = new Set<string>();
    for (const [index, item] of items.entries()) {
        if (ids.has(item.id)) fail('duplicate-id', `${path}[${index}].id`, item.id);
        ids.add(item.id);
    }
}
function isToken(value: RowValue): value is Token { return typeof value === 'string' || (!isArray(value) && typeof value === 'object'); }
function isTokenArray(value: RowValue): value is readonly Token[] { return isArray(value) && !value.some(isArray); }
function isTokenMatrix(value: RowValue): value is readonly (readonly Token[])[] { return isArray(value) && value.every(isArray); }

/** 全参照を辿り、欠損・型違い・行内keyの循環を読み込み時に排除する。 */
type EvaluationMemo = Readonly<{
    references: Map<readonly Token[], Set<number>>;
    counts: Map<readonly Token[], Map<number, number>>;
    singletons: Map<Token, readonly Token[]>;
}>;
function evaluationMemo(): EvaluationMemo {
    return { references: new Map(), counts: new Map(), singletons: new Map() };
}
function singleton(value: Token, memo: EvaluationMemo): readonly Token[] {
    let tokens = memo.singletons.get(value);
    if (tokens === undefined) { tokens = [value]; memo.singletons.set(value, tokens); }
    return tokens;
}
function references(tokens: readonly Token[], currentRow: Row, path: string, active: readonly string[], level: number, memo: EvaluationMemo, cache = false): void {
    depth(level, path);
    if (cache && memo.references.get(tokens)?.has(level)) return;
    function field(name: string): RowValue {
        const found = getRowValue(currentRow, name);
        if (found.kind === 'none') fail('invalid-reference', path, name);
        if (active.includes(name)) fail('cyclic-reference', path, name);
        return found.value;
    }
    for (const item of tokens) {
        if (typeof item === 'string') continue;
        switch (item.type) {
            case 'key': {
                const value = field(item.field);
                if (isArray(value)) {
                    if (!isTokenArray(value)) fail('invalid-reference', path, `key cannot reference matrix: ${item.field}`);
                    references(value, currentRow, path, [...active, item.field], level + 1, memo, true);
                } else if (typeof value === 'string') depth(level + 1, path);
                else if (isToken(value)) references(singleton(value, memo), currentRow, path, [...active, item.field], level + 1, memo, true);
                break;
            }
            case 'listkey': {
                const value = field(item.field);
                if (!isTokenMatrix(value)) fail('invalid-reference', path, `listkey requires token matrix: ${item.field}`);
                for (const entry of value) references(entry, currentRow, path, [...active, item.field], level + 1, memo, true);
                references(item.separatorTokens, currentRow, path, active, level + 1, memo, cache);
                break;
            }
            case 'ruby':
                references(item.base, currentRow, path, active, level + 1, memo, cache);
                references(item.ruby, currentRow, path, active, level + 1, memo, cache);
                break;
            case 'hide':
                references(item.value, currentRow, path, active, level + 1, memo, cache);
                if (item.answer.mode === 'choice_from_field') {
                    const choices = field(item.answer.field);
                    if (!isTokenMatrix(choices)) fail('invalid-reference', path, `choice_from_field requires token matrix: ${item.answer.field}`);
                    if (choices.length < 2 || choices.length > 4) fail('invalid-value', path, 'choice_from_field requires 2 to 4 choices');
                    for (const entry of choices) references(entry, currentRow, path, [...active, item.answer.field], level + 1, memo, true);
                } else if (item.answer.groupField.kind === 'some') {
                    const group = getRowValue(currentRow, item.answer.groupField.value);
                    if (group.kind === 'some' && typeof group.value !== 'string' && typeof group.value !== 'number' && typeof group.value !== 'boolean') {
                        fail('invalid-reference', path, 'group field must be scalar');
                    }
                }
                break;
            case 'katex': case 'smiles': case 'svg':
                if (item.source.kind === 'field' && typeof field(item.source.field) !== 'string') fail('invalid-reference', path, `${item.type} field must be string`);
                break;
            case 'br': case 'hr': break;
        }
    }
    // Reuse only completed successful traversals, at the same absolute depth.
    // A reachable cycle cannot yield a successfully completed traversal.
    if (!cache) return;
    let checked = memo.references.get(tokens);
    if (checked === undefined) { checked = new Set(); memo.references.set(tokens, checked); }
    checked.add(level);
}
function answerVariantCount(tokens: readonly Token[], currentRow: Row, path: string, level: number, memo: EvaluationMemo): number {
    depth(level, path);
    const cached = memo.counts.get(tokens)?.get(level);
    if (cached !== undefined) return cached;
    let product = 1;
    for (const item of tokens) {
        let count = 1;
        if (typeof item !== 'string' && item.type === 'listkey') {
            const value = getRowValue(currentRow, item.field);
            if (value.kind === 'none' || !isTokenMatrix(value.value)) fail('invalid-reference', path, item.field);
            count = 0;
            for (const entry of value.value) {
                count += answerVariantCount(entry, currentRow, path, level + 1, memo);
                if (count > MAX_ANSWER_VARIANTS) fail('too-many-variants', path, String(MAX_ANSWER_VARIANTS));
            }
        } else if (typeof item !== 'string' && item.type === 'key') {
            const value = getRowValue(currentRow, item.field);
            if (value.kind === 'some' && isTokenArray(value.value)) count = answerVariantCount(value.value, currentRow, path, level + 1, memo);
            else if (value.kind === 'some' && typeof value.value !== 'string' && isToken(value.value)) count = answerVariantCount(singleton(value.value, memo), currentRow, path, level + 1, memo);
        }
        product *= count;
        if (product > MAX_ANSWER_VARIANTS) fail('too-many-variants', path, String(MAX_ANSWER_VARIANTS));
    }
    let counts = memo.counts.get(tokens);
    if (counts === undefined) { counts = new Map(); memo.counts.set(tokens, counts); }
    counts.set(level, product);
    return product;
}
type ExpansionCost = Readonly<{ visits: number; units: number }>;
/** Count expanded occurrences, not distinct DAG nodes. Never build the expanded value. */
function expansionBudget(initialRow: Row, memo: EvaluationMemo): Readonly<{
    reset: (row: Row) => void;
    render: (tokens: readonly Token[], path: string) => void;
    answers: (tokens: readonly Token[], path: string) => void;
}> {
    let currentRow = initialRow;
    const values = new Map<string, ExpansionCost>();
    const answerLists = new Map<readonly Token[], ExpansionCost & Readonly<{ variants: number }>>();
    let rootPath = '$';
    const checked = (visits: number, units: number): ExpansionCost => {
        if (visits > MAX_EXPANDED_TOKEN_VISITS || units > MAX_EXPANDED_TEXT_UNITS) {
            fail('invalid-value', rootPath, `expanded resource budget exceeded: ${MAX_EXPANDED_TOKEN_VISITS} token visits / ${MAX_EXPANDED_TEXT_UNITS} UTF-16 source text units per root`);
        }
        return { visits, units };
    };
    const add = (a: ExpansionCost, b: ExpansionCost): ExpansionCost => checked(a.visits + b.visits, a.units + b.units);
    function field(name: string): ExpansionCost {
        const found = getRowValue(currentRow, name);
        if (found.kind === 'none') fail('invalid-reference', rootPath, name);
        const value = found.value;
        if (typeof value === 'string') return checked(1, value.length);
        if (typeof value === 'number' || typeof value === 'boolean') return checked(1, String(value).length);
        const cached = values.get(name); if (cached !== undefined) return cached;
        let result: ExpansionCost;
        if (isTokenMatrix(value)) result = value.reduce((total, list) => add(total, renderCost(list)), checked(0, 0));
        else result = renderCost(isTokenArray(value) ? value : singleton(value, memo));
        values.set(name, result); return result;
    }
    function tokenCost(item: Token): ExpansionCost {
        if (typeof item === 'string') return checked(1, item.length);
        let result: ExpansionCost = { visits: 1, units: 0 };
        switch (item.type) {
            case 'key': return add(result, field(item.field));
            case 'listkey': {
                result = add(result, field(item.field));
                const found = getRowValue(currentRow, item.field);
                const length = found.kind === 'some' && isTokenMatrix(found.value) ? found.value.length : 0;
                if (length < 2) return result;
                const separator = renderCost(item.separatorTokens);
                return add(result, checked(separator.visits * Math.max(0, length - 1), separator.units * Math.max(0, length - 1)));
            }
            case 'ruby': return add(add(result, renderCost(item.base)), renderCost(item.ruby));
            case 'hide': return add(result, renderCost(item.value));
            case 'katex': case 'smiles': case 'svg': {
                const source = item.source;
                if (source.kind === 'field') result = add(result, field(source.field));
                else result = add(result, checked(0, source.kind === 'file' ? source.src.length : source.value.length));
                return item.type === 'svg' ? add(result, checked(0, item.alt.length)) : result;
            }
            case 'br': case 'hr': return result;
        }
    }
    function renderCost(tokens: readonly Token[]): ExpansionCost {
        let visits = 0; let units = 0;
        for (const item of tokens) {
            const cost = tokenCost(item); visits += cost.visits; units += cost.units;
            if (visits > MAX_EXPANDED_TOKEN_VISITS || units > MAX_EXPANDED_TEXT_UNITS) checked(visits, units);
        }
        return checked(visits, units);
    }
    function answerPart(item: Token): ExpansionCost & Readonly<{ variants: number }> {
        if (typeof item !== 'string' && (item.type === 'key' || item.type === 'listkey')) {
            const found = getRowValue(currentRow, item.field);
            if (found.kind === 'some') {
                const value = found.value;
                if (item.type === 'listkey' && isTokenMatrix(value)) {
                    let variants = 0; let visits = 0; let units = 0;
                    for (const entry of value) {
                        const next = answerCost(entry);
                        variants += next.variants; visits += next.visits; units += next.units;
                        if (visits > MAX_EXPANDED_TOKEN_VISITS || units > MAX_EXPANDED_TEXT_UNITS) checked(visits, units);
                    }
                    return { variants, ...checked(visits, units) };
                }
                if (item.type === 'key' && typeof value === 'string') return { variants: 1, ...checked(1, value.length) };
                if (item.type === 'key' && isTokenArray(value)) return answerCost(value);
                if (item.type === 'key' && typeof value !== 'number' && typeof value !== 'boolean' && !isArray(value)) return answerCost(singleton(value, memo));
            }
        }
        return { variants: 1, ...tokenCost(item) };
    }
    function answerCost(tokens: readonly Token[]): ExpansionCost & Readonly<{ variants: number }> {
        const cached = answerLists.get(tokens); if (cached !== undefined) return cached;
        let variants = 1; let visits = 0; let units = 0;
        for (const item of tokens) {
            const part = answerPart(item);
            const next = checked(visits * part.variants + part.visits * variants, units * part.variants + part.units * variants);
            visits = next.visits; units = next.units; variants *= part.variants;
        }
        const result = { variants, visits, units };
        answerLists.set(tokens, result); return result;
    }
    return {
        reset: row => { currentRow = row; values.clear(); answerLists.clear(); },
        render: (tokens, path) => { rootPath = path; renderCost(tokens); },
        answers: (tokens, path) => { rootPath = path; answerCost(tokens); }
    };
}
function boundary<T>(operation: () => T): Result<T, DomainError> {
    try { return ok(operation()); }
    catch (error) {
        return err(error instanceof SchemaFailure ? error.issue : domainError('invalid-value', '$', 'invalid or cyclic input'));
    }
}
function parseText<T>(value: string, parse: (input: unknown) => Result<T, DomainError>): Result<T, DomainError> {
    let decoded: unknown;
    try { decoded = JSON.parse(value); }
    catch { return err(domainError('invalid-json', '$', 'strict JSON required', 'syntax')); }
    return parse(decoded);
}

const CSS_NAMED_COLORS: ReadonlySet<string> = new Set(['aliceblue', 'antiquewhite', 'aqua', 'aquamarine', 'azure', 'beige', 'bisque', 'black', 'blanchedalmond', 'blue', 'blueviolet', 'brown', 'burlywood', 'cadetblue', 'chartreuse', 'chocolate', 'coral', 'cornflowerblue', 'cornsilk', 'crimson', 'cyan', 'darkblue', 'darkcyan', 'darkgoldenrod', 'darkgray', 'darkgreen', 'darkgrey', 'darkkhaki', 'darkmagenta', 'darkolivegreen', 'darkorange', 'darkorchid', 'darkred', 'darksalmon', 'darkseagreen', 'darkslateblue', 'darkslategray', 'darkslategrey', 'darkturquoise', 'darkviolet', 'deeppink', 'deepskyblue', 'dimgray', 'dimgrey', 'dodgerblue', 'firebrick', 'floralwhite', 'forestgreen', 'fuchsia', 'gainsboro', 'ghostwhite', 'gold', 'goldenrod', 'gray', 'green', 'greenyellow', 'grey', 'honeydew', 'hotpink', 'indianred', 'indigo', 'ivory', 'khaki', 'lavender', 'lavenderblush', 'lawngreen', 'lemonchiffon', 'lightblue', 'lightcoral', 'lightcyan', 'lightgoldenrodyellow', 'lightgray', 'lightgreen', 'lightgrey', 'lightpink', 'lightsalmon', 'lightseagreen', 'lightskyblue', 'lightslategray', 'lightslategrey', 'lightsteelblue', 'lightyellow', 'lime', 'limegreen', 'linen', 'magenta', 'maroon', 'mediumaquamarine', 'mediumblue', 'mediumorchid', 'mediumpurple', 'mediumseagreen', 'mediumslateblue', 'mediumspringgreen', 'mediumturquoise', 'mediumvioletred', 'midnightblue', 'mintcream', 'mistyrose', 'moccasin', 'navajowhite', 'navy', 'oldlace', 'olive', 'olivedrab', 'orange', 'orangered', 'orchid', 'palegoldenrod', 'palegreen', 'paleturquoise', 'palevioletred', 'papayawhip', 'peachpuff', 'peru', 'pink', 'plum', 'powderblue', 'purple', 'rebeccapurple', 'red', 'rosybrown', 'royalblue', 'saddlebrown', 'salmon', 'sandybrown', 'seagreen', 'seashell', 'sienna', 'silver', 'skyblue', 'slateblue', 'slategray', 'slategrey', 'snow', 'springgreen', 'steelblue', 'tan', 'teal', 'thistle', 'tomato', 'turquoise', 'violet', 'wheat', 'white', 'whitesmoke', 'yellow', 'yellowgreen']);
const PALETTE_TOKEN = /^[a-z][a-z0-9-]{0,30}$/;
const PALETTE_COLOR = /^(?:#[0-9a-fA-F]{3,8}|[a-zA-Z]{1,32}|(?:rgb|rgba|hsl|hsla)\([0-9+.,%\s-]+\))$/;
function paletteColor(value: unknown, path: string): string {
    const color = text(value, path);
    if (!PALETTE_COLOR.test(color) || color === 'none' || color === 'transparent' || color.toLowerCase() === 'currentcolor') fail('invalid-value', path, 'palette color must be a concrete color');
    return color;
}
function palette(value: unknown, path: string): Palette {
    const data = object(value, path);
    const names = Object.keys(data);
    if (names.length > 32) fail('invalid-value', path, 'palette has at most 32 tokens');
    const result: Record<string, PaletteColor> = {};
    for (const name of names) {
        if (!PALETTE_TOKEN.test(name) || CSS_NAMED_COLORS.has(name)) fail('invalid-value', `${path}.${name}`, 'palette token must be a lowercase name that is not a CSS color name');
        const entry = object(data[name], `${path}.${name}`);
        keys(entry, ['light', 'dark', 'black'], `${path}.${name}`);
        const color: { light?: string; dark?: string; black?: string } = {};
        if (entry['light'] !== undefined) color.light = paletteColor(entry['light'], `${path}.${name}.light`);
        if (entry['dark'] !== undefined) color.dark = paletteColor(entry['dark'], `${path}.${name}.dark`);
        if (entry['black'] !== undefined) color.black = paletteColor(entry['black'], `${path}.${name}.black`);
        if (color.light === undefined && color.dark === undefined && color.black === undefined) fail('invalid-value', `${path}.${name}`, 'palette token needs at least one theme color');
        Object.defineProperty(result, name, { value: color, enumerable: true });
    }
    return result;
}
export function parseQuiz(value: unknown): Result<QuizFile, DomainError> {
    return boundary(() => {
        const data = object(value, '$');
        keys(data, ['version', 'title', 'description', 'table', 'patterns', 'palette'], '$');
        if (data['version'] !== undefined && data['version'] !== 3) fail('invalid-version', '$.version', 'v3 required');
        const table = array(data['table'], '$.table').map((entry, index) => row(entry, `$.table[${index}]`));
        const patterns = array(data['patterns'], '$.patterns').map((entry, index) => pattern(entry, `$.patterns[${index}]`));
        if (!table.length || !patterns.length) fail('invalid-value', '$', 'table and patterns must be nonempty');
        unique(table, '$.table');
        unique(patterns, '$.patterns');
        const firstRow = table.at(0);
        if (firstRow === undefined) fail('invalid-value', '$.table', 'table must be nonempty');
        const memo = evaluationMemo();
        const budget = expansionBudget(firstRow, memo);
        for (const [rowIndex, current] of table.entries()) {
            memo.references.clear(); memo.counts.clear(); memo.singletons.clear();
            budget.reset(current);
            for (const [patternIndex, item] of patterns.entries()) {
                const path = `$.table[${rowIndex}]:patterns[${patternIndex}]`;
                references(item.tokens, current, path, [], 0, memo);
                for (const tip of item.tips) references(tip.tokens, current, path, [], 0, memo);
                for (const itemToken of item.tokens) {
                    if (typeof itemToken !== 'string' && itemToken.type === 'hide') answerVariantCount(itemToken.value, current, path, 0, memo);
                }
                budget.render(item.tokens, `${path}.tokens`);
                for (const [tipIndex, tip] of item.tips.entries()) budget.render(tip.tokens, `${path}.tips[${tipIndex}]`);
                for (const itemToken of item.tokens) if (typeof itemToken !== 'string' && itemToken.type === 'hide') {
                    budget.answers(itemToken.value, `${path}.answer`);
                    if (itemToken.answer.mode === 'choice_from_field') {
                        const choices = getRowValue(current, itemToken.answer.field);
                        if (choices.kind === 'some' && isTokenMatrix(choices.value)) {
                            for (const [choiceIndex, choice] of choices.value.entries()) budget.render(choice, `${path}.choices[${choiceIndex}]`);
                        }
                    }
                }
            }
        }
        const parsedPalette = data['palette'] === undefined ? undefined : palette(data['palette'], '$.palette');
        return { version: 3, title: text(data['title'], '$.title'), description: text(data['description'], '$.description'), table, patterns,
            ...(parsedPalette === undefined ? {} : { palette: parsedPalette }) };
    });
}
export function parseQuizJson(value: string): Result<QuizFile, DomainError> { return parseText(value, parseQuiz); }
export function parseEntry(value: unknown): Result<EntryFile, DomainError> {
    return boundary(() => {
        const data = object(value, '$');
        keys(data, ['version', 'label', 'files', 'editorBasePath', 'editorFileMap'], '$');
        if (data['version'] !== undefined && data['version'] !== 3) fail('invalid-version', '$.version', 'v3 required');
        const files = array(data['files'], '$.files').map((item, index) => text(item, `$.files[${index}]`));
        if (new Set(files).size !== files.length) fail('duplicate-id', '$.files', 'duplicate file path');
        const editorFileMap: Record<string, string> = {};
        if (data['editorFileMap'] !== undefined) {
            const mapping = object(data['editorFileMap'], '$.editorFileMap');
            for (const key of Object.keys(mapping)) Object.defineProperty(editorFileMap, key, { value: text(mapping[key], `$.editorFileMap.${key}`), enumerable: true });
        }
        return {
            version: 3, label: optionalText(data['label'], '$.label', 'Quiz'), files,
            editorBasePath: data['editorBasePath'] === undefined ? none : some(text(data['editorBasePath'], '$.editorBasePath')),
            editorFileMap
        };
    });
}
export function parseEntryJson(value: string): Result<EntryFile, DomainError> { return parseText(value, parseEntry); }

function sourceJson(value: TextSource): JsonObject {
    return value.kind === 'literal' ? { value: value.value } : { field: value.field };
}
function tokenJson(value: Token): JsonValue {
    if (typeof value === 'string') return value;
    const base = { type: value.type, styles: value.styles };
    switch (value.type) {
        case 'key': return { ...base, field: value.field };
        case 'listkey': return { ...base, field: value.field, separatorTokens: value.separatorTokens.map(tokenJson) };
        case 'ruby': return { ...base, base: value.base.map(tokenJson), ruby: value.ruby.map(tokenJson) };
        case 'katex': return { ...base, ...sourceJson(value.source) };
        case 'smiles': return {
            ...base, ...sourceJson(value.source),
            ...(value.maxHeightEm.kind === 'some' ? { maxHeightEm: value.maxHeightEm.value } : {}),
            ...(value.maxHeightPx.kind === 'some' ? { maxHeightPx: value.maxHeightPx.value } : {}),
            ...(value.zoomPadding.kind === 'some' ? { zoomPadding: value.zoomPadding.value } : {})
        };
        case 'svg': return {
            ...base, alt: value.alt,
            ...(value.source.kind === 'inline' ? { value: value.source.value } : value.source.kind === 'file' ? { src: value.source.src } : { field: value.source.field })
        };
        case 'hide': return {
            ...base, id: value.id, value: value.value.map(tokenJson),
            ...(value.display === 'none' ? { display: value.display } : {}),
            answer: value.answer.mode === 'choice_from_field' ? { mode: value.answer.mode, field: value.answer.field } : {
                mode: value.answer.mode,
                ...(value.answer.groupField.kind === 'some' ? { distractorSource: { groupField: value.answer.groupField.value } } : {})
            }
        };
        case 'br': case 'hr': return base;
    }
}
function valueJson(value: RowValue): JsonValue {
    if (typeof value === 'number' || typeof value === 'boolean') return value;
    if (isTokenMatrix(value)) return value.map(item => item.map(tokenJson));
    if (isTokenArray(value)) return value.map(tokenJson);
    return tokenJson(value);
}
/** 保存domainを外部v3へ戻す。backupはこの値をparseQuizで再検証して復元する。 */
export function quizToJson(value: QuizFile): JsonObject {
    return {
        version: 3, title: value.title, description: value.description,
        ...(value.palette === undefined ? {} : { palette: Object.fromEntries(Object.keys(value.palette).sort().map((name) => {
            const color = value.palette?.[name];
            return [name, { ...(color?.light === undefined ? {} : { light: color.light }), ...(color?.dark === undefined ? {} : { dark: color.dark }), ...(color?.black === undefined ? {} : { black: color.black }) }];
        })) }),
        table: value.table.map(item => ({
            ...Object.fromEntries(Object.entries(item.fields).map(([key, fieldValue]) => [key, valueJson(fieldValue)])),
            id: item.id, ...(item.conceptId.kind === 'some' ? { conceptId: item.conceptId.value } : {})
        })),
        patterns: value.patterns.map(item => ({
            id: item.id, label: item.label, description: item.description, tokens: item.tokens.map(tokenJson),
            tips: item.tips.map(tip => ({ id: tip.id, when: tip.when, tokens: tip.tokens.map(tokenJson) }))
        }))
    };
}
function canonicalQuiz(value: QuizFile): string { return JSON.stringify(quizToJson(value), null, 2); }
export function isRevision(value: unknown): value is Revision {
    if (typeof value !== 'string') return false;
    const parsed = parseQuizJson(value);
    return parsed.ok && canonicalQuiz(parsed.value) === value;
}
export function parseRevision(value: unknown): Result<Revision, DomainError> {
    return isRevision(value) ? ok(value) : err(domainError('invalid-identity', '$.revision', 'revision must be canonical validated v3 JSON', 'identity'));
}
export function serializeQuiz(value: QuizFile): Revision {
    const serialized = canonicalQuiz(value);
    if (isRevision(serialized)) return serialized;
    throw new Error('Cannot serialize an invalid domain QuizFile');
}
