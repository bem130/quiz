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
    signal?: AbortSignal;
}>;
export type ResultProvenanceResolver = Readonly<{
    resolve(sources: readonly CompactSourceInput[], options?: ProvenanceOptions): Promise<readonly CompactSourceInput[]>;
}>;
type Cached = Readonly<{ git: CompactGit; expiresAt: number }>;

function candidate(source: CompactSourceInput): Candidate | null {
    if (source.source.kind !== 'remote') return null;
    if (source.source.url.length > 8192) return null;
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

/** アプリinstance専用の小さなLRU。digestは同内容の識別子であり、Gitやdeployの証明ではない。 */
export function createResultProvenanceResolver(): ResultProvenanceResolver {
    const cache = new Map<string, Cached>();
    return { resolve: (sources, options = {}) => resolve(sources, options, cache) };
}

/** standalone互換API。繰り返すUIはfactoryを保持する。 */
export function resolveResultProvenance(sources: readonly CompactSourceInput[], options: ProvenanceOptions = {}): Promise<readonly CompactSourceInput[]> {
    return createResultProvenanceResolver().resolve(sources, options);
}

async function resolve(sources: readonly CompactSourceInput[], options: ProvenanceOptions, cache: Map<string, Cached>): Promise<readonly CompactSourceInput[]> {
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
    const keys = new Map<number, string>();
    let cancel: (() => void) | undefined;
    const cancelled = new Promise<void>(done => { cancel = () => { controller.abort(); done(); }; });
    const abort = (): void => { cancel?.(); };
    options.signal?.addEventListener('abort', abort, { once: true });
    if (options.signal?.aborted) abort();
    async function read(url: string, limit: number): Promise<string | null> {
        if (expired() || bytes >= MAX_BATCH_BYTES) return null;
        try {
            const response = await fetcher(url, { credentials: 'omit', cache: 'no-store', redirect: 'error', signal: controller.signal });
            if (!response.ok || expired() || !response.body) {
                if (response.body) response.body.cancel().catch(() => undefined);
                return null;
            }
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
            let key: string;
            try {
                const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(source.revision));
                if (expired()) return;
                key = `${source.source.kind === 'remote' ? source.source.url : ''}\n${Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')}`;
            } catch { continue; }
            keys.set(index, key);
            const cached = cache.get(key);
            if (cached && cached.expiresAt > Date.now()) {
                output[index] = { ...source, git: cached.git };
                continue;
            }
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
    try { await Promise.race([Promise.all([worker(), worker()]), deadline, cancelled]); }
    finally {
        if (timer !== undefined) clearTimeout(timer);
        controller.abort(); options.signal?.removeEventListener('abort', abort);
    }
    // Explicit navigation cancellation never poisons or refreshes cache entries.
    // Staging until the batch settles also prevents abort-ignoring late tasks from writing it.
    if (!options.signal?.aborted) {
        for (const [index, key] of keys) {
            const item = output[index]; if (!item) continue;
            const previous = cache.get(key);
            const cached: Cached = previous && previous.expiresAt > Date.now() ? previous : {
                git: item.git, expiresAt: item.git.kind === 'unknown' ? Date.now() + 30_000 : Infinity
            };
            cache.delete(key); cache.set(key, cached);
            while (cache.size > MAX_SOURCES) { const oldest = cache.keys().next(); if (oldest.done) break; cache.delete(oldest.value); }
        }
    }
    // Abortを無視する外部fetch実装が遅れて完了しても、返却配列を書き換えない。
    return output.slice();
}
