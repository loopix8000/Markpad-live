import { Fragment, Mark, type Node } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey, TextSelection, type EditorState, type Selection, type Transaction } from '@milkdown/kit/prose/state';
import type { Mappable } from '@milkdown/kit/prose/transform';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { findInText, type FindOptions } from '../utils/findText.js';

export interface FindQuery extends FindOptions {
	text: string;
}

export interface FindStatus {
	/** 찾은 개수. `truncated`이면 상한에서 멈춘 값이다. */
	count: number;
	/** 지금 가리키는 결과의 순번(0부터). 없으면 -1. */
	active: number;
	truncated: boolean;
}

export interface FindScopeStatus {
	/** 선택 영역 안에서만 찾고 있는지. */
	scoped: boolean;
	/** 범위로 삼을 선택이 있는지. */
	available: boolean;
}

interface Range {
	from: number;
	to: number;
}

interface FindState {
	ranges: Range[];
	active: number;
	truncated: boolean;
	decorations: DecorationSet;
	/** 찾는 범위. null이면 문서 전체에서 찾는다. */
	scope: Range[] | null;
	/**
	 * 사용자가 마지막으로 고른 범위. 찾기는 결과를 선택하면서 사용자의 선택을 옮기므로, 찾기 창을 연 뒤에
	 * '선택 영역에서 찾기'를 눌러도 처음 고른 범위를 쓸 수 있게 따로 기억한다.
	 */
	picked: Range[] | null;
}

// scope와 picked는 주면 그 값으로 바꾸고(null은 지움), 주지 않으면 편집을 따라 옮긴다.
type FindMeta = { refresh?: true; active?: number; scope?: Range[] | null; picked?: Range[] | null };

export const MAX_FIND_MATCHES = 5000;
export const FIND_MATCH_CLASS = 'live-find-match';
export const FIND_SCOPE_CLASS = 'live-find-scope';

const key = new PluginKey<FindState>('live-find');
// 글자가 아닌 인라인 노드(이미지, 줄바꿈, 수식)는 크기만큼 이 글자로 채워 위치 계산을 맞추고, 결과가 그 노드를 넘지 않게 한다.
const OBJECT = '￼';

// 대소문자를 무시할 때 글자 수가 바뀌는 문자(İ 등)는 그대로 둬서 문자열 위치와 문서 위치가 어긋나지 않게 한다.
function fold(text: string): string {
	let out = '';
	for (const c of text) {
		const lower = c.toLowerCase();
		out += lower.length === c.length ? lower : c;
	}
	return out;
}

/**
 * 문서에서 `query`가 나오는 구간을 문서 순서대로 돌려준다.
 *
 * 글자 노드 하나씩 찾으면 굵게·기울임·링크처럼 mark가 바뀌는 곳에서 글자가 나뉘어 그 경계를 넘는 구절을
 * 놓친다. 그래서 텍스트 블록 하나의 글자를 이어 붙여 찾는다. 블록 경계는 넘지 않는다.
 */
export function findRanges(
	doc: Node,
	query: FindQuery,
	limit = MAX_FIND_MATCHES,
	scope: readonly Range[] | null = null,
): { ranges: Range[]; truncated: boolean } {
	const ranges: Range[] = [];
	if (!query.text) return { ranges, truncated: false };
	const needle = query.caseSensitive ? query.text : fold(query.text);
	const options = { caseSensitive: true, wholeWord: query.wholeWord };
	let truncated = false;
	const visit = (node: Node, pos: number) => {
		if (truncated) return false;
		if (!node.isTextblock) return true;
		let text = '';
		node.forEach(child => { text += child.isText ? child.text! : OBJECT.repeat(child.nodeSize); });
		// 블록 안의 글자 위치 i는 문서 위치 pos + 1 + i다. 모든 인라인 노드가 크기만큼 글자를 차지하기 때문이다.
		for (const i of findInText(query.caseSensitive ? text : fold(text), needle, options)) {
			const from = pos + 1 + i;
			const to = from + needle.length;
			// 범위에 온전히 들어온 결과만 센다. 범위 가장자리에 걸친 결과는 바꾸면 범위 밖의 글자도 바뀐다.
			if (scope && !scope.some(part => from >= part.from && to <= part.to)) continue;
			if (ranges.length >= limit) {
				truncated = true;
				break;
			}
			ranges.push({ from, to });
		}
		return false;
	};
	if (scope) doc.nodesBetween(Math.min(...scope.map(part => part.from)), Math.max(...scope.map(part => part.to)), visit);
	else doc.descendants(visit);
	return { ranges, truncated };
}

function decorate(doc: Node, ranges: Range[], active: number, scope: readonly Range[] | null): DecorationSet {
	// 범위 안의 결과는 두 표시가 한 요소에 겹친다. 색은 스타일시트에서 결과 쪽이 이긴다.
	return DecorationSet.create(doc, [
		...(scope ?? []).map(part => Decoration.inline(part.from, part.to, { class: FIND_SCOPE_CLASS })),
		...ranges.map((r, i) => Decoration.inline(r.from, r.to, { class: i === active ? `${FIND_MATCH_CLASS} active` : FIND_MATCH_CLASS })),
	]);
}

function nonEmpty(ranges: Range[]): Range[] | null {
	const kept = ranges.filter(range => range.from < range.to);
	return kept.length ? kept : null;
}

/**
 * 편집을 따라 범위를 옮긴다. 범위의 양 끝은 안쪽으로 붙는다: 끝에 바로 붙여 쓴 글자는 범위에 들지 않고,
 * 문서를 통째로 다시 읽으면 범위는 사라진다. 범위 가장자리의 결과를 바꾼 글자는 범위에 남는다.
 */
function mapRanges(ranges: Range[] | null, mapping: Mappable): Range[] | null {
	return ranges && nonEmpty(ranges.map(range => ({ from: mapping.map(range.from, 1), to: mapping.map(range.to, -1) })));
}

function selectionRanges(selection: Selection): Range[] | null {
	return nonEmpty(selection.ranges.map(range => ({ from: range.$from.pos, to: range.$to.pos })));
}

/** `query()`가 돌려주는 찾을 말로 결과를 표시하는 ProseMirror 플러그인. 찾을 말을 바꾼 뒤에는 `refreshFind`를 보낸다. */
export function findPlugin(query: () => FindQuery): Plugin<FindState> {
	// active는 찾은 결과로 정한다. 결과를 얻기 전에는 몇 번째를 가리킬지 알 수 없는 경우가 있어서다.
	const build = (doc: Node, active: (ranges: Range[]) => number, scope: Range[] | null, picked: Range[] | null): FindState => {
		const { ranges, truncated } = findRanges(doc, query(), MAX_FIND_MATCHES, scope);
		const index = ranges.length ? Math.min(Math.max(active(ranges), -1), ranges.length - 1) : -1;
		return { ranges, active: index, truncated, decorations: decorate(doc, ranges, index, scope), scope, picked };
	};
	return new Plugin<FindState>({
		key,
		state: {
			init: (_, state) => build(state.doc, () => -1, null, null),
			apply(tr, value, _old, state) {
				const meta = tr.getMeta(key) as FindMeta | undefined;
				const scope = meta?.scope !== undefined ? meta.scope : tr.docChanged ? mapRanges(value.scope, tr.mapping) : value.scope;
				// 찾기가 옮긴 선택(meta가 있다)은 사용자가 고른 것이 아니다.
				const picked = meta?.picked !== undefined ? meta.picked
					: !meta && tr.selectionSet ? selectionRanges(state.selection)
					: tr.docChanged ? mapRanges(value.picked, tr.mapping) : value.picked;
				if (meta?.refresh) return build(state.doc, () => meta.active ?? -1, scope, picked);
				if (tr.docChanged) {
					// 편집으로 결과가 바뀌어도 가리키던 결과 근처에 머문다.
					const previous = value.ranges[value.active];
					if (!previous) return build(state.doc, () => -1, scope, picked);
					const at = tr.mapping.map(previous.from);
					return build(state.doc, ranges => {
						const index = ranges.findIndex(r => r.to > at);
						return index < 0 ? ranges.length - 1 : index;
					}, scope, picked);
				}
				if (meta?.active !== undefined && meta.active !== value.active)
					return { ...value, picked, active: meta.active, decorations: decorate(state.doc, value.ranges, meta.active, value.scope) };
				return picked === value.picked ? value : { ...value, picked };
			},
		},
		props: { decorations: state => key.getState(state)?.decorations },
	});
}

export function findStatus(state: EditorState): FindStatus {
	const value = key.getState(state);
	return { count: value?.ranges.length ?? 0, active: value?.active ?? -1, truncated: value?.truncated ?? false };
}

export function findScope(state: EditorState): FindScopeStatus {
	const value = key.getState(state);
	return { scoped: !!value?.scope, available: !!value?.picked };
}

/**
 * 찾을 말이 바뀌었을 때: 다시 찾고, 선택 위치 이후의 첫 결과를 가리킨다. `query`는 플러그인에 준 것과 같아야 한다.
 * `scope`를 주면 찾는 범위도 그 값으로 바꾼다(null은 문서 전체).
 */
export function refreshFind(state: EditorState, query: FindQuery, scope?: Range[] | null): Transaction {
	const area = scope === undefined ? key.getState(state)?.scope ?? null : scope;
	const { ranges } = findRanges(state.doc, query, MAX_FIND_MATCHES, area);
	const from = state.selection.from;
	const index = ranges.findIndex(r => r.from >= from);
	const meta: FindMeta = { refresh: true, active: ranges.length ? (index < 0 ? 0 : index) : -1 };
	if (scope !== undefined) meta.scope = scope;
	return pointAt(state.tr.setMeta(key, meta), ranges, index < 0 ? 0 : index);
}

/**
 * 사용자가 고른 범위 안에서만 찾게 하거나(`on`), 다시 문서 전체에서 찾게 한다. VS Code의 '선택 영역에서 찾기'와 같다.
 * 고른 범위가 없으면 켜도 문서 전체에서 찾는다.
 */
export function scopeFind(state: EditorState, query: FindQuery, on: boolean): Transaction {
	return refreshFind(state, query, on ? key.getState(state)?.picked ?? null : null);
}

/** 다음(또는 이전) 결과로 옮기는 트랜잭션. 결과가 없으면 null. */
export function stepFind(state: EditorState, back: boolean): Transaction | null {
	const value = key.getState(state);
	if (!value || value.ranges.length === 0) return null;
	const { ranges } = value;
	const { from, to } = state.selection;
	// 가리키는 결과에서 출발하고, 사용자가 커서를 옮겼으면 그 커서에서 출발한다.
	const current = ranges[value.active];
	const onCurrent = current && current.from === from && current.to === to;
	let index: number;
	if (onCurrent) index = (value.active + (back ? -1 : 1) + ranges.length) % ranges.length;
	else if (back) {
		index = ranges.findLastIndex(r => r.from < from);
		if (index < 0) index = ranges.length - 1;
	} else {
		index = ranges.findIndex(r => r.from >= to);
		if (index < 0) index = 0;
	}
	return pointAt(state.tr.setMeta(key, { active: index }), ranges, index);
}

function pointAt(tr: Transaction, ranges: Range[], index: number): Transaction {
	const range = ranges[index];
	if (!range) return tr;
	return tr.setSelection(TextSelection.create(tr.doc, range.from, range.to)).scrollIntoView();
}

function replaceRange(tr: Transaction, range: Range, replacement: string): Transaction {
	// 바꿀 말이 비어 있으면 찾은 글자를 지운다. 글자를 넣을 때는 그 자리의 서식(굵게, 링크 등)을 이어받는다.
	return replacement ? tr.insertText(replacement, range.from, range.to) : tr.delete(range.from, range.to);
}

/**
 * 가리키는 결과를 `replacement`로 바꾸고, 바꾼 글자 뒤의 다음 결과를 가리킨다.
 *
 * 선택이 가리키는 결과 위에 있지 않으면 바꾸지 않고 다음 결과로 옮기기만 한다. 사용자가 무엇이 바뀔지
 * 먼저 보고 나서 바꾸게 하려는 것으로, VS Code와 같다. 결과가 없으면 null. `query`는 플러그인에 준 것과 같아야 한다.
 */
export function replaceFind(state: EditorState, query: FindQuery, replacement: string): Transaction | null {
	const value = key.getState(state);
	if (!value || value.ranges.length === 0) return null;
	const current = value.ranges[value.active];
	const { from, to } = state.selection;
	if (!current || current.from !== from || current.to !== to) return stepFind(state, false);
	const tr = replaceRange(state.tr, current, replacement);
	// 바꾼 글자 안에서 다시 찾지 않는다. "cat"을 "cats"로 바꾸면 방금 넣은 "cat"이 또 걸리기 때문이다.
	const end = current.from + replacement.length;
	const { ranges } = findRanges(tr.doc, query, MAX_FIND_MATCHES, mapRanges(value.scope, tr.mapping));
	const next = ranges.findIndex(r => r.from >= end);
	const index = next < 0 ? 0 : next;
	return pointAt(tr.setMeta(key, { refresh: true, active: ranges.length ? index : -1 }), ranges, index);
}

/**
 * 모든 결과를 한 번에 바꾸는 트랜잭션과 바꾼 개수. 실행 취소 한 번으로 모두 되돌릴 수 있게 트랜잭션 하나에 담는다.
 * 표시 상한(`MAX_FIND_MATCHES`)과 상관없이 문서 전체를, 범위가 있으면 범위 전체를 바꾼다. 결과가 없으면 null.
 *
 * 결과마다 바꾸면 바꿀 때마다 문서를 새로 만들어서, 한 문단에 결과가 수천 개면 몇 초씩 걸린다.
 * 그래서 결과가 있는 텍스트 블록마다 내용을 한 번에 다시 만든다.
 */
export function replaceAllFind(state: EditorState, query: FindQuery, replacement: string): { tr: Transaction; count: number } | null {
	const { doc } = state;
	const value = key.getState(state);
	const { ranges } = findRanges(doc, query, Infinity, value?.scope);
	if (ranges.length === 0) return null;
	// 결과는 블록 경계를 넘지 않으므로 시작 위치만 보고 블록별로 묶는다.
	const blocks: { start: number; ranges: Range[] }[] = [];
	for (const range of ranges) {
		const start = doc.resolve(range.from).start();
		const last = blocks.at(-1);
		if (last?.start === start) last.ranges.push(range);
		else blocks.push({ start, ranges: [range] });
	}
	const tr = state.tr;
	// 뒤 블록부터 고쳐야 앞 블록의 위치가 어긋나지 않는다.
	for (const { start, ranges: inBlock } of blocks.reverse()) {
		const block = doc.resolve(start).parent;
		const parts: Node[] = [];
		let cursor = 0;
		for (const range of inBlock) {
			block.content.cut(cursor, range.from - start).forEach(node => parts.push(node));
			// 바꾼 글자는 그 자리의 서식(굵게, 링크 등)을 이어받는다. `insertText`와 같은 규칙이다.
			const marks = doc.resolve(range.from).marksAcross(doc.resolve(range.to)) ?? Mark.none;
			if (replacement) parts.push(state.schema.text(replacement, marks));
			cursor = range.to - start;
		}
		block.content.cut(cursor).forEach(node => parts.push(node));
		// 서식이 같은 이웃 글자는 `fromArray`가 하나로 합친다.
		tr.replaceWith(start, start + block.content.size, Fragment.fromArray(parts));
	}
	// 블록 내용을 통째로 바꾸면 그 안의 커서가 블록 끝으로 밀리므로, 바꾼 길이만큼만 옮겨 제자리에 둔다.
	const shift = replacement.length - query.text.length;
	const place = (pos: number) => {
		let moved = pos;
		for (const range of ranges) {
			if (range.to <= pos) moved += shift;
			else {
				if (range.from < pos) moved = range.from + (moved - pos);
				break;
			}
		}
		return moved;
	};
	tr.setSelection(TextSelection.between(tr.doc.resolve(place(state.selection.from)), tr.doc.resolve(place(state.selection.to))));
	// 범위도 같은 이유로 직접 옮긴다. 편집을 따라 옮기면 블록 안에 있던 끝이 블록 가장자리로 밀린다.
	const placed = (parts: Range[] | null | undefined) => parts ? nonEmpty(parts.map(part => ({ from: place(part.from), to: place(part.to) }))) : null;
	const meta: FindMeta = { refresh: true, active: -1, scope: placed(value?.scope), picked: placed(value?.picked) };
	return { tr: tr.setMeta(key, meta).scrollIntoView(), count: ranges.length };
}

/** 바꾸기 단축키인지. macOS는 VS Code처럼 Cmd+Opt+F를 쓴다. Cmd+H는 앱 숨기기라 쓸 수 없다. 다른 곳은 Ctrl+H. */
export function isReplaceKey(
	event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
	platform: 'macos' | 'windows',
): boolean {
	if (event.shiftKey) return false;
	// Opt를 누르면 key가 'ƒ' 같은 다른 글자가 되므로 macOS는 물리 키(code)로 본다.
	if (platform === 'macos') return event.metaKey && event.altKey && !event.ctrlKey && event.code === 'KeyF';
	return event.ctrlKey && !event.altKey && !event.metaKey && event.key.toLowerCase() === 'h';
}
