import { Editor, commandsCtx, editorViewCtx, editorViewOptionsCtx, parserCtx, remarkCtx, rootCtx, remarkStringifyOptionsCtx, serializerCtx } from '@milkdown/kit/core';
import type { Ctx } from '@milkdown/kit/ctx';
import { commonmark, createCodeBlockCommand, createCodeBlockInputRule, imageSchema, listItemSchema, syncHeadingIdPlugin, toggleEmphasisCommand, toggleInlineCodeCommand, toggleStrongCommand, docSchema, textSchema, wrapInBlockquoteCommand, wrapInBulletListCommand, wrapInHeadingCommand, wrapInOrderedListCommand } from '@milkdown/kit/preset/commonmark';
import { gfm, remarkGFMPlugin, addRowAfterCommand, addRowBeforeCommand, insertTableCommand, toggleStrikethroughCommand } from '@milkdown/kit/preset/gfm';
import { history } from '@milkdown/kit/plugin/history';
import { closeHistory, redo, undo } from '@milkdown/kit/prose/history';
import { keydownHandler } from '@milkdown/kit/prose/keymap';
import { AllSelection, EditorState, NodeSelection, Selection, TextSelection } from '@milkdown/kit/prose/state';
import { Slice, type Node as DocNode, type ResolvedPos } from '@milkdown/kit/prose/model';
import { toggleMark } from '@milkdown/kit/prose/commands';
import { underline, serializeUnderline } from './underline.js';
import { addColumnAfter, deleteColumn } from '@milkdown/kit/prose/tables';
import { Decoration, DecorationSet, type EditorView } from '@milkdown/kit/prose/view';
import { $node, $prose, $view } from '@milkdown/kit/utils';
import { SHORTCUTS } from '../utils/shortcuts.js';
import { localSrc } from '../utils/markdown.js';
import { closeCodeFence, editableFenceSchema, openCodeFence } from './codeFence.js';
import { frontmatter, math, protectSource, sourceBlock, SourceDocument } from './source.js';
import { selectInlineCode } from './markRange.js';
import { findPlugin, findScope, findStatus, isReplaceKey, refreshFind, replaceAllFind, replaceFind, scopeFind, stepFind, type FindQuery, type FindScopeStatus, type FindStatus } from './find.js';
import { revealSelection } from './reveal.js';
import { trackLiveTab } from './tabs.js';
import { textCaseCommand, type TextCase } from './textCase.js';
import { startTaskDrag, type TaskChange } from '../utils/taskDrag.js';
import { columnCopy, columnKeyDown, columnMouseDown, columnPaste, columnPlugin, columnTextInput, ColumnSelection, domMetrics, replaceColumns, type ColumnOptions } from './column.js';
import { markdownPlainText } from '../utils/wordCount.js';

type Host = {
	editable(): boolean;
	path(): string;
	changed(value: string): void;
	cursor(line: number, column: number): void;
	command(action: string): void;
	/** 편집이나 다시 읽기로 찾은 결과가 바뀌었을 때. 찾는 중일 때만 부른다. */
	found?(status: FindStatus): void;
	/** 찾는 범위가 생기거나 없어졌을 때, 범위로 삼을 선택이 생기거나 없어졌을 때. */
	scope?(status: FindScopeStatus): void;
	/** 단축키를 플랫폼에 맞게 읽는 데 쓴다. 없으면 Windows로 본다. */
	platform?(): 'macos' | 'windows';
};
type Surface = 'live' | 'source';
/** 분할 보기의 어느 쪽 창인지. 같은 탭을 양쪽에 띄우면 창마다 편집기와 스크롤 위치를 따로 가진다. */
type Slot = 'left' | 'right';
type TabEditors = { panes: Map<string, Promise<LiveEditor>>; lastEdit?: { editor: LiveEditor; text: string } };
const pool = new Map<string, TabEditors>();
/** 할 일 체크박스가 속한 목록 항목의 위치. 끌어서 바꾼 상자를 문서에서 찾을 때 쓴다. */
const taskPositions = new WeakMap<HTMLInputElement, () => number | undefined>();

// 원문 편집에서는 전체 선택이나 줄 삭제 후에도 일반 Markdown 입력 규칙이 실행되지 않는다.
const sourceDoc = $node('doc', () => ({ ...docSchema.schema, content: 'source_block' }));

/**
 * 선택에서 실제로 고른 내용의 범위. 고른 것이 없으면 null.
 *
 * 줄 끝까지 끌면 선택 끝이 다음 블록 맨 앞에 걸리고, 줄 앞(체크박스 쪽)에서 끌기 시작하면
 * 선택 시작이 블록 사이나 앞 블록 맨 끝에 놓인다. 그대로 잘라 직렬화하면 글자 하나 없이
 * 걸친 블록이 빈 문단으로 남아 `* [ ] <br />` 같은 빈 항목이 함께 복사되므로,
 * 양 끝을 안쪽의 가장 가까운 내용 위치로 옮긴다.
 */
function selectedContent(doc: DocNode, from: number, to: number): { $from: ResolvedPos; $to: ResolvedPos } | null {
	let $from = doc.resolve(from);
	let $to = doc.resolve(to);
	if (!$from.parent.inlineContent || $from.parentOffset === $from.parent.content.size) {
		const start = $from.parent.inlineContent ? doc.resolve($from.after()) : $from;
		const next = Selection.findFrom(start, 1);
		if (!next) return null;
		$from = next.$from;
	}
	if (!$to.parent.inlineContent || $to.parentOffset === 0) {
		const end = $to.parent.inlineContent ? doc.resolve($to.before()) : $to;
		const previous = Selection.findFrom(end, -1);
		if (!previous) return null;
		$to = previous.$to;
	}
	return $from.pos < $to.pos ? { $from, $to } : null;
}

export function openLiveEditor(id: string, surface: Surface = 'live', slot: Slot = 'left'): Promise<LiveEditor> {
	let group = pool.get(id);
	if (!group) {
		const panes = new Map<string, Promise<LiveEditor>>();
		group = { panes };
		pool.set(id, group);
		trackLiveTab(id, { dispose() {
			pool.delete(id);
			for (const pending of panes.values()) void pending.then(editor => editor.destroy(), () => {});
		} });
	}
	const { panes } = group;
	const key = `${surface}:${slot}`;
	const existing = panes.get(key);
	if (existing) return existing;
	const instance = new LiveEditor(surface, group);
	const pending = instance.create().then(() => instance);
	panes.set(key, pending);
	void pending.catch(() => { if (panes.get(key) === pending) panes.delete(key); });
	return pending;
}

export class LiveEditor {
	readonly root = document.createElement('div');
	private milk = Editor.make();
	private ctx!: Ctx;
	view!: EditorView;
	source!: SourceDocument;
	host?: Host;
	scroll = 0;
	private literal?: boolean;
	private path = '';
	private findQuery: FindQuery = { text: '', caseSensitive: false, wholeWord: false };
	private reportedScope: FindScopeStatus = { scoped: false, available: false };
	private readonly column: ColumnOptions = {
		metrics: view => domMetrics(view),
		editable: () => !!this.host?.editable(),
		platform: () => this.host?.platform?.() ?? 'windows',
	};

	constructor(private readonly surface: Surface, private readonly group: TabEditors) {}

	async create() {
		const keys = Object.fromEntries(SHORTCUTS.filter(s => /^(fmt-|table-|insert-table)/.test(s.id))
			.flatMap(s => s.chords.map(chord => [chord.replaceAll('+', '-').replace(/[A-Z]$/, c => c.toLowerCase()), () => {
				this.host?.command(s.id);
				return true;
			}])));
		const formatting = keydownHandler(keys);
		// 대소문자 변환은 원문 편집에서도 쓴다.
		const cases = keydownHandler(Object.fromEntries(SHORTCUTS.filter(s => s.id.startsWith('case-'))
			.flatMap(s => s.chords.map(chord => [chord.replaceAll('+', '-').replace(/[A-Z]$/, c => c.toLowerCase()), () => {
				this.host?.command(s.id);
				return true;
			}]))));
		const images = $view(imageSchema.node, () => node => {
			const dom = document.createElement('img');
			const url = localSrc(String(node.attrs.src), this.host?.path() ?? this.path);
			if (url) dom.src = url;
			dom.alt = node.attrs.alt || '';
			if (node.attrs.title) dom.title = node.attrs.title;
			return { dom };
		});
		const tasks = $view(listItemSchema.node, () => (node, view, getPos) => {
			const dom = document.createElement('li');
			const contentDOM = document.createElement('div');
			if (typeof node.attrs.checked === 'boolean') {
				dom.className = 'live-task';
				const box = document.createElement('input');
				box.type = 'checkbox';
				box.contentEditable = 'false';
				box.checked = node.attrs.checked;
				box.setAttribute('aria-label', node.textContent || '[ ]');
				box.onchange = () => {
					const pos = getPos();
					if (this.host?.editable() && pos != null) view.dispatch(view.state.tr.setNodeAttribute(pos, 'checked', box.checked));
					else box.checked = node.attrs.checked;
				};
				taskPositions.set(box, getPos);
				// 끌어서 여러 상자를 한 번에 바꾼다. 놓으면 바뀐 상자들을 트랜잭션 하나로 저장해 한 번에 되돌릴 수 있다.
				box.addEventListener('mousedown', event => {
					if (!this.host?.editable()) return;
					startTaskDrag(event, {
						boxes: () => Array.from(view.dom.querySelectorAll<HTMLInputElement>('li.live-task > input[type="checkbox"]')),
						commit: changes => this.setTasks(changes),
					});
				});
				dom.append(box);
			}
			dom.append(contentDOM);
			return { dom, contentDOM, stopEvent: event => event.target instanceof HTMLInputElement };
		});
		this.milk.config(ctx => {
			this.ctx = ctx;
			ctx.set(rootCtx, this.root);
			ctx.update(remarkStringifyOptionsCtx, options => ({
				...options, handlers: { ...options.handlers, underline: serializeUnderline },
			}));
			ctx.set(editorViewOptionsCtx, {
				editable: () => !!this.host?.editable(),
				decorations: state => {
					const { $from } = state.selection;
					if (!$from.parent.isTextblock) return null;
					return DecorationSet.create(state.doc, [Decoration.node($from.before(), $from.after(), { class: 'live-current' })]);
				},
				attributes: { 'aria-label': 'Markdown', 'aria-multiline': 'true' },
				handleKeyDown: (view, event) => {
					if (event.isComposing || view.composing || event.keyCode === 229 || event.getModifierState('AltGraph')) return false;
					const mod = event.ctrlKey || event.metaKey;
					if (event.key === 'Enter' && !mod && !event.altKey && !event.shiftKey && this.host?.editable() &&
						closeCodeFence(view.state, view.dispatch)) return true;
					if (!this.literal && ((mod && event.key.toLowerCase() === 'p' && !event.altKey && !event.shiftKey) || event.key === 'F1')) {
						this.host?.command('command-palette');
						return true;
					}
					if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'e') {
						this.host?.command('switch-editor');
						return true;
					}
					if (this.literal && mod && event.key.toLowerCase() === 'a') {
						this.action('selectAll');
						return true;
					}
					if (!this.literal && mod && event.key === 'Enter' && !event.altKey && this.host?.editable()) {
						const inserted = ctx.get(commandsCtx).call(event.shiftKey ? addRowBeforeCommand.key : addRowAfterCommand.key);
						if (!inserted) {
							const state = view.state;
							const head = state.selection.$head;
							const pos = head.depth ? (event.shiftKey ? head.before(1) : head.after(1)) : head.pos;
							const tr = state.tr.insert(pos, state.schema.nodes.paragraph.create());
							view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView());
						}
						return true;
					}
					if (isReplaceKey(event, this.host?.platform?.() ?? 'windows')) {
						this.host?.command('replace');
						return true;
					}
					if (mod && !event.shiftKey && !event.altKey && ['v','c','x','f'].includes(event.key.toLowerCase())) {
						this.host?.command(({v:'paste', c:'copy', x:'cut', f:'find'} as Record<string,string>)[event.key.toLowerCase()]);
						return true;
					}
					if (cases(view, event)) return true;
					return !this.literal && formatting(view, event);
				},
				handlePaste: (_view, event) => {
					if (!this.host?.editable()) return false;
					const data = event.clipboardData;
					if (data?.files.length) { this.host.command('paste'); return true; }
					const text = data?.getData('text/plain');
					if (!text) return false;
					this.insert(text);
					return true;
				},
				handleTextInput: (view, _from, _to, text) => columnTextInput(view, text, this.column),
				clipboardTextSerializer: () => this.selectedMarkdown(),
				handleDoubleClickOn: (_view, _pos, node, nodePos) => {
					if (node.type.name !== 'image') return false;
					this.view.dispatch(this.view.state.tr.setSelection(NodeSelection.create(this.view.state.doc, nodePos)));
					this.host?.command('fmt-image');
					return true;
				},
				// 인라인 코드를 더블클릭하면 단어 대신 코드 전체를 선택한다.
				// ProseMirror는 두 번째 mousedown에서 단어를 먼저 선택하고 이 처리기는 mouseup에서야 부르므로,
				// mousedown에서도 ProseMirror의 단어 선택 직후(같은 이벤트 안, 화면을 그리기 전)에 덮어쓴다.
				handleDOMEvents: {
					// 열 선택의 키는 조합 입력 시작(229)까지 다른 처리보다 먼저 받는다.
					// handleKeyDown은 읽기 전용일 때 불리지 않으므로, 고르고 복사만 하는 경우를 위해 DOM 이벤트로 받는다.
					keydown: (view, event) => {
						if (!columnKeyDown(view, event, this.column)) return false;
						event.preventDefault();
						return true;
					},
					mousedown: (view, event) => {
						if (columnMouseDown(view, event, this.column)) return true;
						if (event.detail !== 2 || event.button !== 0) return false;
						const target = event.target;
						const pos = view.posAtCoords({ left: event.clientX, top: event.clientY });
						if (pos) queueMicrotask(() => selectInlineCode(view, pos.pos, target));
						return false;
					},
				},
				handleDoubleClick: (view, pos, event) => selectInlineCode(view, pos, event.target),
			});
		});
		if (this.surface === 'source') {
			// 해석 플러그인은 글자 수(`plainText`)가 실시간 편집 창과 같은 트리를 얻도록 붙인다. 원문 편집은 해석하지 않는다.
			this.milk.use(docSchema).use(sourceDoc).use(textSchema).use(sourceBlock).use(frontmatter).use(math).use(remarkGFMPlugin);
		} else {
			this.milk.use(underline).use(frontmatter).use(math).use(protectSource)
				// 첫 번째 block 타입이 새 문단이 되므로 원문 보존 노드는 일반 문단 뒤에 등록한다.
				.use(commonmark.filter(p => p !== syncHeadingIdPlugin && p !== createCodeBlockInputRule))
				.use(editableFenceSchema).use(openCodeFence).use(sourceBlock).use(gfm).use(images).use(tasks);
		}
		await this.milk.use(history).use($prose(() => findPlugin(() => this.findQuery))).use($prose(() => columnPlugin(this.column))).create();
		this.view = this.ctx.get(editorViewCtx);
		this.view.setProps({
			dispatchTransaction: tr => {
				if (tr.docChanged && !this.host?.editable()) return;
				const previous = this.view.state;
				const next = previous.apply(tr);
				this.view.updateState(next);
				if (next.doc !== previous.doc) {
					const text = this.source.write(next.doc);
					this.group.lastEdit = { editor: this, text };
					this.host?.changed(text);
				}
				if (!next.selection.eq(previous.selection) || tr.docChanged) this.reportCursor();
				if (tr.docChanged) this.reportFound();
				this.reportScope();
			},
		});
	}

	load(text: string, literal: boolean, path: string) {
		if (this.source?.text === text && literal === this.literal) {
			if (path !== this.path) {
				this.path = path;
				this.view.state.doc.descendants((node, pos) => {
					if (node.type.name !== 'image') return;
					const image = this.view.nodeDOM(pos);
					const src = localSrc(String(node.attrs.src), path);
					if (image instanceof HTMLImageElement) {
						if (src) image.src = src;
						else image.removeAttribute('src');
					}
				});
			}
			return;
		}
		const peer = this.group.lastEdit;
		const fromOtherPane = this.source && peer?.text === text && peer.editor !== this && this.path === path && this.literal === literal;
		this.literal = literal;
		this.path = path;
		this.source = new SourceDocument(this.ctx, text, literal);
		if (fromOtherPane) {
			const state = this.view.state;
			const target = this.source.doc;
			const start = state.doc.content.findDiffStart(target.content);
			if (start === null) return;
			const end = state.doc.content.findDiffEnd(target.content)!;
			const overlap = Math.max(0, start - Math.min(end.a, end.b));
			let tr = state.tr.replace(start, end.a + overlap, target.slice(start, end.b + overlap));
			if (!tr.doc.eq(target)) tr = state.tr.replaceWith(0, state.doc.content.size, target.content);
			this.view.updateState(state.apply(tr));
			this.reportFound();
			this.reportScope();
			return;
		}
		this.view.updateState(EditorState.create({ doc: this.source.doc, plugins: this.view.state.plugins }));
		this.reportFound();
		this.reportScope();
	}
	destroy() { this.host = undefined; return this.milk.destroy(); }
	reportCursor() {
		const { $head } = this.view.state.selection;
		const before = $head.parent.isTextblock ? $head.parent.textBetween(0, $head.parentOffset, '\n') : '';
		const lines = before.split(/\r\n|\n|\r/);
		this.host?.cursor((this.source.lines[$head.index(0)] ?? 1) + lines.length - 1, lines.at(-1)!.length + 1);
	}
	position(line: number, column = 1) {
		const { doc } = this.view.state;
		const index = this.source.indexAt(line);
		const start = doc.resolve(0).posAtIndex(index, 0);
		const block = doc.child(index);
		const first = Selection.near(doc.resolve(Math.min(start + 1, doc.content.size)));
		if (!block.isTextblock) return first.from;
		const lines = block.textContent.split('\n');
		const row = Math.min(lines.length - 1, Math.max(0, line - this.source.lines[index]));
		const offset = lines.slice(0, row).reduce((n, s) => n + s.length + 1, 0);
		return start + 1 + Math.min(block.content.size, offset + Math.min(Math.max(0,column - 1), lines[row].length));
	}
	select(from: number, to = from) {
		const { doc, tr } = this.view.state;
		this.view.dispatch(tr.setSelection(TextSelection.between(doc.resolve(from), doc.resolve(to))).scrollIntoView());
	}
	selectedMarkdown() {
		const { selection, doc } = this.view.state;
		if (selection.empty) return '';
		if (selection instanceof AllSelection) return this.source.text;
		if (selection instanceof ColumnSelection) return columnCopy(selection);
		if (selection.$from.sameParent(selection.$to) && selection.$from.parent.type.spec.code)
			return doc.textBetween(selection.from, selection.to);
		// 인라인 코드 안의 글자만 고른 경우 백틱이나 감싼 목록 표시 없이 그 글자만 복사한다.
		if (selection.$from.sameParent(selection.$to) && selection.$from.parent.isTextblock) {
			let code = true;
			doc.nodesBetween(selection.from, selection.to, node => {
				if (node.isText && !node.marks.some(mark => mark.type.name === 'inlineCode')) code = false;
			});
			if (code) return doc.textBetween(selection.from, selection.to);
			// 한 블록 안의 일부만 골랐으면 그 블록을 감싼 목록·제목 표시 없이 고른 글자의 Markdown만 복사한다.
			const paragraph = doc.type.schema.nodes.paragraph;
			if (paragraph) {
				const { $from, $to } = selection;
				const inline = $from.parent.cut($from.parentOffset, $to.parentOffset).content;
				return this.ctx.get(serializerCtx)(doc.type.create(null, paragraph.create(null, inline))).replace(/\n$/, '');
			}
		}
		// 블록을 넘는 선택은 목록·제목 구조째 복사하되, 글자 없이 걸친 경계 블록은 뺀다.
		const range = selectedContent(doc, selection.from, selection.to);
		if (!range) return '';
		return this.ctx.get(serializerCtx)(doc.cut(range.$from.pos, range.$to.pos)).replace(/\n$/, '');
	}
	/** 끌어서 바꾼 할 일 체크박스들을 한 번에 저장한다. 하나라도 문서에서 찾지 못하면 아무것도 바꾸지 않는다. */
	setTasks(changes: readonly TaskChange[]): boolean {
		if (!this.host?.editable()) return false;
		const tr = this.view.state.tr;
		for (const { box, checked } of changes) {
			const pos = taskPositions.get(box)?.();
			if (pos == null || tr.doc.nodeAt(pos)?.type.name !== 'list_item') return false;
			tr.setNodeAttribute(pos, 'checked', checked);
		}
		this.view.dispatch(closeHistory(tr));
		return true;
	}
	/** 지금 선택이 열 선택(Alt+끌기)인지. */
	columnSelected(): boolean {
		return this.view.state.selection instanceof ColumnSelection;
	}
	/** 열 선택에서 고른 글자를 줄마다 지운다. */
	deleteColumns() {
		const tr = replaceColumns(this.view.state, domMetrics(this.view), '');
		if (tr) this.view.dispatch(tr);
	}
	/** 글자 수를 셀 본문. 원문 편집에서도 같은 수가 나오도록 화면의 문서 대신 Markdown을 해석한다. */
	plainText(markdown: string): string {
		return markdownPlainText(this.ctx.get(remarkCtx).parse(markdown));
	}
	insert(text: string) {
		if (!this.host?.editable()) return;
		if (columnPaste(this.view, domMetrics(this.view), text)) return;
		const { selection } = this.view.state;
		const tr = closeHistory(this.view.state.tr);
		if (this.literal || selection.$from.parent.type.spec.code) this.view.dispatch(tr.insertText(text).scrollIntoView());
		else {
			const doc = this.ctx.get(parserCtx)(text);
			// 일반 문단의 양끝만 기존 문장에 이어 붙이고 코드·표·목록의 블록 구조는 유지한다.
			const paragraph = this.view.state.schema.nodes.paragraph;
			const slice = new Slice(doc.content, doc.firstChild?.type === paragraph ? 1 : 0, doc.lastChild?.type === paragraph ? 1 : 0);
			this.view.dispatch(tr.replaceSelection(slice).scrollIntoView());
		}
	}
	/** 찾을 말을 바꾸고 선택 위치 이후의 첫 결과를 선택한다. 모든 결과는 강조해 둔다. */
	search(query: FindQuery): FindStatus {
		this.findQuery = { ...query };
		this.view.dispatch(refreshFind(this.view.state, this.findQuery));
		return this.revealFound();
	}
	findNext(back = false): FindStatus {
		const tr = stepFind(this.view.state, back);
		if (tr) this.view.dispatch(tr);
		return this.revealFound();
	}
	/**
	 * 사용자가 고른 범위 안에서만 찾게 하거나(`on`), 다시 문서 전체에서 찾게 한다. 범위는 찾기를 끝낼 때까지,
	 * 선택이 결과로 옮겨 간 뒤에도 남는다.
	 */
	searchInSelection(on: boolean): FindStatus {
		this.view.dispatch(scopeFind(this.view.state, this.findQuery, on));
		return this.revealFound();
	}
	scopeStatus(): FindScopeStatus {
		return findScope(this.view.state);
	}
	/** 가리키는 결과가 보이게 굴린다. 포커스가 찾기 창에 있는 동안에는 ProseMirror가 굴리지 않는다(`reveal.ts`). */
	private revealFound(): FindStatus {
		const status = findStatus(this.view.state);
		if (status.active >= 0) revealSelection(this.view);
		return status;
	}
	/** 가리키는 결과를 바꾸고 다음 결과를 가리킨다. 선택이 결과 위에 있지 않으면 다음 결과로 옮기기만 한다. */
	replace(replacement: string): FindStatus {
		if (this.host?.editable()) {
			const tr = replaceFind(this.view.state, this.findQuery, replacement);
			// 바꾸기 한 번이 실행 취소 한 번이 되도록 앞뒤 입력과 묶지 않는다.
			if (tr) this.view.dispatch(closeHistory(tr));
		}
		return this.revealFound();
	}
	/** 찾은 결과를 모두 바꾸고 바꾼 개수를 돌려준다. 실행 취소 한 번으로 모두 되돌린다. */
	replaceAll(replacement: string): number {
		if (!this.host?.editable()) return 0;
		const result = replaceAllFind(this.view.state, this.findQuery, replacement);
		if (!result) return 0;
		this.view.dispatch(closeHistory(result.tr));
		return result.count;
	}
	/** 강조와 찾는 범위를 지운다. 마지막으로 가리킨 결과는 선택된 채로 둔다. */
	endSearch() {
		if (!this.findQuery.text && !this.scopeStatus().scoped) return;
		this.findQuery = { ...this.findQuery, text: '' };
		this.view.dispatch(refreshFind(this.view.state, this.findQuery, null));
	}
	private reportFound() {
		if (this.findQuery.text) this.host?.found?.(findStatus(this.view.state));
	}
	private reportScope() {
		const status = this.scopeStatus();
		if (status.scoped === this.reportedScope.scoped && status.available === this.reportedScope.available) return;
		this.reportedScope = status;
		this.host?.scope?.(status);
	}
	action(id: string, rows = 2, cols = 3) {
		const { state, dispatch } = this.view;
		if (id === 'selectAll') {
			const selection = this.literal && state.doc.childCount === 1
				? TextSelection.create(state.doc, 1, state.doc.content.size - 1)
				: new AllSelection(state.doc);
			dispatch(state.tr.setSelection(selection));
			return;
		}
		if (id.startsWith('case-')) {
			if (this.host?.editable()) textCaseCommand(id.slice('case-'.length) as TextCase)(state, dispatch);
			return;
		}
		if (this.literal && id !== 'undo' && id !== 'redo') return;
		if (!this.host?.editable()) return;
		const cmd = this.ctx.get(commandsCtx);
		switch (id) {
			case 'undo': return undo(state, dispatch);
			case 'redo': return redo(state, dispatch);
			case 'fmt-bold': return cmd.call(toggleStrongCommand.key);
			case 'fmt-italic': return cmd.call(toggleEmphasisCommand.key);
			case 'fmt-inline-code': return cmd.call(toggleInlineCodeCommand.key);
			case 'fmt-strikethrough': return cmd.call(toggleStrikethroughCommand.key);
			case 'fmt-code-block': return cmd.call(createCodeBlockCommand.key);
			case 'fmt-quote': return cmd.call(wrapInBlockquoteCommand.key);
			case 'fmt-numbered-list': return cmd.call(wrapInOrderedListCommand.key);
			case 'fmt-bullet-list': return cmd.call(wrapInBulletListCommand.key);
			case 'fmt-heading-1': case 'fmt-heading-2': case 'fmt-heading-3': return cmd.call(wrapInHeadingCommand.key, Number(id.at(-1)));
			case 'table-insert-column': return addColumnAfter(state, dispatch);
			case 'table-delete-column': return deleteColumn(state, dispatch);
			case 'insert-table-simple': case 'insert-table-grid': return cmd.call(insertTableCommand.key, { row: Math.max(2,rows), col: Math.max(1,cols) });
			case 'edit-source': {
				const index = state.selection.$from.index(0);
				const node = state.doc.maybeChild(index);
				if (!node) return;
				if (node.type.name === 'source_block') return;
				const text = this.source.blockText(node);
				const pos = state.doc.resolve(0).posAtIndex(index,0);
				const block = state.schema.nodes.source_block.create(null,text ? state.schema.text(text) : undefined);
				const tr = state.tr.replaceWith(pos,pos+node.nodeSize,block);
				dispatch(tr.setSelection(TextSelection.create(tr.doc,pos+1)).scrollIntoView());
				break;
			}
			case 'fmt-checklist': {
				const inside = () => {
					const { $from } = this.view.state.selection;
					for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === 'list_item') return $from.before(d);
				};
				if (inside() == null) cmd.call(wrapInBulletListCommand.key);
				const pos = inside();
				if (pos != null) {
					const checked = this.view.state.doc.nodeAt(pos)?.attrs.checked;
					dispatch(this.view.state.tr.setNodeAttribute(pos,'checked',checked == null ? false : !checked));
				}
				break;
			}
			case 'fmt-underline': return toggleMark(state.schema.marks.underline)(state, dispatch);
		}
	}
}
