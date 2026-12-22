/** 公開静的資産の失敗情報だけを扱う。例外message/stackや利用者データを含めない。 */
export type PrecacheStage = 'cache-open' | 'fetch' | 'http' | 'mime' | 'body' | 'integrity' | 'cache-put';
const NAMES = ['Error', 'TypeError', 'RangeError', 'AbortError', 'SecurityError', 'QuotaExceededError', 'InvalidStateError', 'DataError', 'NetworkError', 'NotSupportedError', 'UnknownError', 'OperationError', 'NotReadableError', 'DataCloneError', 'OtherError'] as const;
export type PrecacheErrorName = typeof NAMES[number];
export type PrecacheDiagnostic = Readonly<{
    type: 'QUIZ_PRECACHE_FAILURE'; version: string; stage: PrecacheStage;
    /** manifest内のscope相対path。cache-openでは空文字。 */
    asset: string; status: number; name: PrecacheErrorName;
}>;
const STAGES: readonly string[] = ['cache-open', 'fetch', 'http', 'mime', 'body', 'integrity', 'cache-put'];
export function precacheErrorName(error: unknown): PrecacheErrorName {
    try {
        const name: unknown = typeof error === 'object' && error !== null && 'name' in error ? error.name : '';
        return NAMES.find(allowed => allowed === name) ?? 'OtherError';
    } catch { return 'OtherError'; }
}
export function isPrecacheDiagnostic(value: unknown): value is PrecacheDiagnostic {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const fields = Object.keys(value).sort().join(',');
    if (fields !== 'asset,name,stage,status,type,version' || !('type' in value) || value.type !== 'QUIZ_PRECACHE_FAILURE' ||
        !('version' in value) || typeof value.version !== 'string' || !/^[a-z\d_.-]{1,96}$/iu.test(value.version) ||
        !('stage' in value) || typeof value.stage !== 'string' || !STAGES.includes(value.stage) ||
        !('asset' in value) || typeof value.asset !== 'string' || value.asset.length > 1024 ||
        !('status' in value) || typeof value.status !== 'number' || !Number.isInteger(value.status) || (value.status !== 0 && (value.status < 100 || value.status > 599)) ||
        !('name' in value) || !NAMES.some(name => name === value.name)) return false;
    if (value.stage === 'cache-open') return value.asset === '' && value.status === 0;
    if (!value.asset || /[\\?#\p{Cc}]/u.test(value.asset)) return false;
    try { return value.asset.split('/').every(part => { const decoded = decodeURIComponent(part); return decoded !== '' && decoded !== '.' && decoded !== '..' && !/[/\\?#\p{Cc}]/u.test(decoded); }); }
    catch { return false; }
}
