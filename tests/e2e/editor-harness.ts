import { openQuizStorage } from '../../src/web/storage/database.ts';
import { mountDraftEditor } from '../../src/web/editor.ts';
import type { EditorController, EditorStorage } from '../../src/web/editor.ts';
import { none, some } from '../../src/core/result.ts';
import type { Option } from '../../src/core/result.ts';

export type EditorHarness = Readonly<{
    ready: boolean;
    setText(text: string): void;
    getText(): string;
    showMarkdownHelp(): Promise<void>;
    isDirty(): boolean;
    savedText(id: string): Promise<string>;
    updateExternally(id: string, text: string): Promise<void>;
    setFailure(value: boolean): void;
    setFontFailure(read: boolean, write: boolean): void;
    delayFontSave(value: boolean): void;
    setStoredFont(value: string): Promise<void>;
    storedFont(): Promise<string>;
    inputState(): Promise<Readonly<{ text: string; start: number; end: number; fontSize: string; modelId: string }>>;
    moveToEnd(): Promise<void>;
    flush(): Promise<boolean>;
    reopen(): Promise<void>;
}>;
declare global { interface Window { editorHarness: EditorHarness } }

const opened = await openQuizStorage('quiz-editor-e2e');
if (!opened.ok) throw new Error(opened.error.message);
const storage = opened.value;
const existing = await storage.listDrafts();
if (!existing.ok) throw new Error(existing.error.message);
if (existing.value.length === 0) {
    for (const path of ['a.json', 'b.json']) {
        const text = JSON.stringify({ title: path, description: 'テスト', table: [{ id: 'a', term: 'A' }, { id: 'b', term: 'B' }],
            patterns: [{ id: 'p', tokens: [{ type: 'hide', id: 'h', value: [{ type: 'key', field: 'term' }], answer: { mode: 'choice_from_entities' } }] }] });
        const saved = await storage.saveDraft({ id: path, text, expectedVersion: 0, updatedAt: 0 });
        if (!saved.ok) throw new Error(saved.error.message);
    }
}
let fail = false;
let fontReadFailure = false; let fontWriteFailure = false; let fontDelay = false;
let releaseFont: Option<() => void> = none;
let controller: Option<EditorController> = none;
let monaco: Option<typeof import('../../src/web/monaco.ts')> = none;
const adapter: EditorStorage = {
    listDrafts: () => storage.listDrafts(),
    saveDraft: (value) => fail ? Promise.resolve({ ok: false, error: { kind: 'request', message: '保存失敗を再現' } }) : storage.saveDraft(value),
    moveDraft: (...args) => storage.moveDraft(...args), deleteDraft: (...args) => storage.deleteDraft(...args),
    moveDraftTree: (...args) => storage.moveDraftTree(...args), deleteDraftTree: (...args) => storage.deleteDraftTree(...args),
    getSetting: (id) => fontReadFailure && id === 'editor.fontSizePx' ? Promise.resolve({ ok: false, error: { kind: 'request', message: '文字設定読取失敗' } }) : storage.getSetting(id),
    async setSetting(value) {
        if (value.id === 'editor.fontSizePx') {
            if (fontDelay) await new Promise<void>(resolve => { releaseFont = some(resolve); });
            if (fontWriteFailure) return { ok: false, error: { kind: 'request', message: '文字設定保存失敗' } };
        }
        return storage.setSetting(value);
    },
    getAsset: (id) => storage.getAsset(id), saveAsset: (value) => storage.saveAsset(value)
};
const host = document.getElementById('editor-host');
if (host === null) throw new Error('検証用hostがない');
const mount = async (): Promise<void> => {
    const mounted = await mountDraftEditor(host, adapter, {
        onSaved: () => { host.dataset['saved'] = 'true'; },
        onClose: () => { host.dataset['closed'] = 'true'; return Promise.resolve(); }
    });
    if (!mounted.ok) throw new Error(mounted.error.detail);
    controller = some(mounted.value);
    if (host.querySelector('.monaco-editor') !== null) monaco = some(await import('../../src/web/monaco.ts'));
};
await mount();
window.editorHarness = {
    ready: true,
    setText(text): void {
        const input = host.querySelector('textarea[data-draft-input]');
        if (input instanceof HTMLTextAreaElement) { input.value = text; input.dispatchEvent(new Event('input', { bubbles: true })); return; }
        const model = monaco.kind === 'some' ? monaco.value.editor.getModels().at(0) : undefined; if (model === undefined) throw new Error('編集modelがない');
        model.setValue(text);
    },
    getText(): string { const input = host.querySelector('textarea[data-draft-input]'); return input instanceof HTMLTextAreaElement ? input.value : monaco.kind === 'some' ? monaco.value.editor.getModels().at(0)?.getValue() ?? '' : ''; },
    async showMarkdownHelp(): Promise<void> {
        if (monaco.kind === 'none') throw new Error('Monacoが起動していない');
        const editor = monaco.value.editor.getEditors().at(0);
        const action = editor?.getAction('editor.action.showHover');
        if (!editor || !action) throw new Error('ホバー表示が使えない');
        const provider = monaco.value.languages.registerHoverProvider('json', {
            provideHover: () => ({ contents: [{ value: '**題庫の説明** <span title="凡例">見出し</span><input value="補足">', supportHtml: true }] })
        });
        editor.focus();
        editor.setPosition({ lineNumber: 1, column: 4 });
        editor.onDidDispose(() => provider.dispose());
        await action.run();
    },
    isDirty(): boolean { return controller.kind === 'some' && controller.value.isDirty(); },
    async savedText(id): Promise<string> {
        const entries = await storage.listDrafts(); if (!entries.ok) throw new Error(entries.error.message);
        return entries.value.find((entry) => entry.id === id)?.text ?? '';
    },
    async updateExternally(id, text): Promise<void> {
        const entries = await storage.listDrafts(); if (!entries.ok) throw new Error(entries.error.message);
        const record = entries.value.find((entry) => entry.id === id); if (record === undefined) throw new Error('草稿がない');
        const saved = await storage.saveDraft({ id, text, expectedVersion: record.version, updatedAt: Date.now() });
        if (!saved.ok) throw new Error(saved.error.message);
    },
    setFailure(value): void { fail = value; },
    setFontFailure(read, write): void { fontReadFailure = read; fontWriteFailure = write; },
    delayFontSave(value): void { fontDelay = value; if (!value && releaseFont.kind === 'some') { releaseFont.value(); releaseFont = none; } },
    async setStoredFont(value): Promise<void> { const saved = await storage.setSetting({ id: 'editor.fontSizePx', value }); if (!saved.ok) throw new Error(saved.error.message); },
    async storedFont(): Promise<string> { const setting = await storage.getSetting('editor.fontSizePx'); if (!setting.ok) throw new Error(setting.error.message); return setting.value.kind === 'some' ? setting.value.value : ''; },
    async inputState() {
        const input = host.querySelector('textarea[data-draft-input]');
        if (input instanceof HTMLTextAreaElement) return { text: input.value, start: input.selectionStart, end: input.selectionEnd, fontSize: getComputedStyle(input).fontSize, modelId: 'native' };
        const library = await import('../../src/web/monaco.ts'); monaco = some(library);
        const editor = library.editor.getEditors().at(0); const model = editor?.getModel(); const selection = editor?.getSelection();
        if (!editor || !model || !selection) throw new Error('編集modelがない');
        return { text: model.getValue(), start: model.getOffsetAt(selection.getStartPosition()), end: model.getOffsetAt(selection.getEndPosition()), fontSize: `${editor.getOption(library.editor.EditorOption.fontSize)}px`, modelId: model.id };
    },
    async moveToEnd(): Promise<void> {
        const input = host.querySelector('textarea[data-draft-input]');
        if (input instanceof HTMLTextAreaElement) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); return; }
        const library = await import('../../src/web/monaco.ts'); monaco = some(library);
        const editor = library.editor.getEditors().at(0); const model = editor?.getModel(); if (!editor || !model) throw new Error('編集modelがない');
        editor.setPosition(model.getPositionAt(model.getValueLength())); editor.focus();
    },
    async flush(): Promise<boolean> { return controller.kind === 'some' && (await controller.value.flush()).ok; },
    async reopen(): Promise<void> {
        if (controller.kind === 'some') {
            const saved = await controller.value.flush(); if (!saved.ok) throw new Error(saved.error.detail);
            controller.value.dispose();
        }
        await mount();
    }
};
