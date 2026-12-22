import type { CompactGit, CompactSourceInput } from '../core/compact-result.ts';
import { packageIdentity } from '../core/identity.ts';
import { parseQuizJson, serializeQuiz } from '../core/schema.ts';

const UNKNOWN: CompactGit = { kind: 'unknown' };
const SHA = /^[a-f\d]{40}$/iu;
const MAX_SOURCES = 32;
const MAX_RAW_BYTES = 5_000_000;
const MAX_BATCH_BYTES = 10_000_000;
type Candidate = Readonly<{ repository: string; path: string; commit: string | null }>;
export type ProvenanceOptions = Readonly<{
    fetch?: (url: string, options: RequestInit) => Promise<Response>;
    /** UIやテスト側から短くできるが、上限は5秒。 */
    timeoutMs?: number;
}>;

function candidate(source: CompactSourceInput): Candidate | null {
    if (source.source.kind !== 'remote') return null;
    const identity = packageIdentity(source.source);
    if (!identity.ok || identity.value !== source.packageId) return null;
    try {
        const url = new URL(source.source.url);
        if (url.protocol !== 'https:' || url.port || url.username || url.password || url.search || url.hash) return null;
        const parts = url.pathname.slice(1).split('/').map(decodeURIComponent);
        if (parts.some(part => !part || part === '.' || part === '..' || /[/\\?#\p{Cc}]/u.test(part))) return null;
        if (url.hostname === 'raw.githubusercontent.com') {
            const [owner, repo, commit, ...file] = parts;
            if (!owner || !/^[a-z\d-]+$/iu.test(owner) || !repo || !/^[a-z\d_.-]+$/iu.test(repo) || !commit || !SHA.test(commit) || !file.length) return null;
            return { repository: `${owner}/${repo}`, commit: commit.toLowerCase(), path: file.join('/') };
        }
        const owner = /^([a-z\d-]+)\.github\.io$/iu.exec(url.hostname)?.at(1);
        const [repo, ...file] = parts;
        if (!owner || !repo || !/^[a-z\d_.-]+$/iu.test(repo) || !file.length || repo.toLowerCase() === `${owner}.github.io`) return null;
        return { repository: `${owner}/${repo}`, commit: null, path: file.join('/') };
    } catch { return null; }
}

/** 任意呼出しの背景照合。結果は一致commitへの参照であり、Pagesのdeploy元を証明しない。
 * 永続cacheは持たず、revision全文をmoduleのkeyへ保持しない。失敗は常にunknownへ落とす。 */
export async function resolveResultProvenance(sources: readonly CompactSourceInput[], options: ProvenanceOptions = {}): Promise<readonly CompactSourceInput[]> {
    const output = sources.map(source => ({ ...source, git: UNKNOWN }));
    const controller = new AbortController();
    const fetcher = options.fetch ?? globalThis.fetch;
    const duration = options.timeoutMs;
    const timeoutMs = duration !== undefined && Number.isFinite(duration) ? Math.max(0, Math.min(5000, duration)) : 5000;
    const expiresAt = Date.now() + timeoutMs;
    const expired = (): boolean => controller.signal.aborted || Date.now() >= expiresAt;
    let bytes = 0;
    let nextIndex = 0;
    const heads = new Map<string, Promise<string | null>>();
    async function read(url: string, limit: number): Promise<string | null> {
        if (expired() || bytes >= MAX_BATCH_BYTES) return null;
        try {
            const response = await fetcher(url, { credentials: 'omit', cache: 'no-store', redirect: 'error', signal: controller.signal });
            if (!response.ok || expired() || !response.body) return null;
            const reader = response.body.getReader();
            const decoder = new TextDecoder('utf-8', { fatal: true });
            let text = ''; let size = 0; let complete = false;
            try {
                for (;;) {
                    const chunk = await reader.read();
                    if (chunk.done) { complete = true; return text + decoder.decode(); }
                    size += chunk.value.byteLength; bytes += chunk.value.byteLength;
                    if (expired() || size > limit || bytes > MAX_BATCH_BYTES) return null;
                    text += decoder.decode(chunk.value, { stream: true });
                }
            } finally {
                if (!complete) reader.cancel().catch(() => undefined);
                reader.releaseLock();
            }
        } catch { return null; }
    }
    function head(repository: string): Promise<string | null> {
        const cacheKey = repository.toLowerCase();
        const existing = heads.get(cacheKey); if (existing) return existing;
        // sha省略時はdefault branch。全題庫で同じrepositoryの問い合わせを一度だけ共有する。
        const task = read(`https://api.github.com/repos/${repository.split('/').map(encodeURIComponent).join('/')}/commits?per_page=1`, 64_000).then(text => {
            if (text === null) return null;
            try {
                const value: unknown = JSON.parse(text);
                const first: unknown = Array.isArray(value) ? value.at(0) : undefined;
                return typeof first === 'object' && first !== null && 'sha' in first && typeof first.sha === 'string' && SHA.test(first.sha) ? first.sha.toLowerCase() : null;
            } catch { return null; }
        });
        heads.set(cacheKey, task); return task;
    }
    async function worker(): Promise<void> {
        while (!expired() && nextIndex < Math.min(MAX_SOURCES, sources.length)) {
            const index = nextIndex++; const source = sources.at(index); if (!source) return;
            const target = candidate(source); if (!target) continue;
            // pinned URLでも、backup由来のrevisionがURLの本文と同じとは限らない。
            const commit = target.commit ?? await head(target.repository); if (commit === null || expired()) continue;
            const url = `https://raw.githubusercontent.com/${target.repository}/${commit}/${target.path.split('/').map(encodeURIComponent).join('/')}`;
            const text = await read(url, MAX_RAW_BYTES); if (text === null || expired()) continue;
            const parsed = parseQuizJson(text);
            if (!parsed.ok || serializeQuiz(parsed.value) !== source.revision || expired()) continue;
            output[index] = { ...source, git: { kind: 'verified', repository: target.repository, commit,
                verification: target.commit === null ? 'content-matches-commit' : 'pinned-url' } };
        }
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<void>(resolve => { timer = setTimeout(() => { controller.abort(); resolve(); }, timeoutMs); });
    try { await Promise.race([Promise.all([worker(), worker()]), deadline]); }
    finally { if (timer !== undefined) clearTimeout(timer); controller.abort(); }
    // Abortを無視する外部fetch実装が遅れて完了しても、返却配列を書き換えない。
    return output.slice();
}
