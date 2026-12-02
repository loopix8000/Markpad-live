import { Plugin, PluginKey, Selection, SelectionRange, TextSelection, type EditorState, type Transaction } from '@milkdown/kit/prose/state';
import { Fragment, Slice, type Node as DocNode } from '@milkdown/kit/prose/model';
import type { Mappable, Mapping } from '@milkdown/kit/prose/transform';
import { Decoration, DecorationSet, type EditorView } from '@milkdown/kit/prose/view';

/*
 * 사각형(열) 선택. Notepad++처럼 Alt를 누른 채 끌거나 Alt+Shift+방향키로 여러 줄에서 같은 가로 범위를 고르고,
 * 입력·지우기·복사·붙여넣기를 줄마다 한다.
 *
 * 줄은 문서의 줄이다. 글자 블록 하나가 한 줄이고, 코드와 원문 편집 블록 안에서는 줄바꿈마다 나눈다.
 * 화면에서 접혀 여러 줄로 보이는 줄도 한 줄로 본다. 가로 위치는 줄 머리부터 글자 너비를 더한 값이라
 * 접힌 줄에서도 기준이 하나다. 너비는 `Metrics`가 재며, 앱에서는 화면 글꼴로, 테스트에서는 칸 수로 잰다.
 */

/**
 * 문서의 한 줄. `text`의 UTF-16 단위 하나가 문서 위치 하나에 대응한다.
 * `block`은 줄이 든 글자 블록의 위치다. 화면에서 재는 값(들여쓰기, 글꼴)은 블록마다 같다.
 */
export type Line = { readonly from: number; readonly text: string; readonly block: number };

export type Metrics = {
	/** 줄 머리의 가로 위치. 목록처럼 들여 쓴 블록을 화면과 맞춘다. 블록 안의 줄은 모두 같다. */
	indent(line: Line): number;
	/** 탭이 아닌 글자 하나의 너비. */
	width(line: Line, char: string): number;
	/** 탭 간격. */
	tab(line: Line): number;
	/** 빈칸 하나의 너비. 줄 끝 너머(가상 공간)를 빈칸으로 채울 때 쓴다. */
	space(line: Line): number;
};

/** 고정폭 글꼴의 칸 수로 잰다. 한글·한자처럼 넓은 글자는 두 칸이다. 화면 글꼴을 잴 수 없을 때 쓴다. */
export const cellMetrics: Metrics = {
	indent: () => 0,
	width: (_line, char) => /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]|[\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u.test(char) ? 2 : 1,
	tab: () => 8,
	space: () => 1,
};

/**
 * 편집 중인 트랜잭션의 문서를 잰다. 화면에는 아직 편집 전 문서가 있으므로, 화면에서 재는 값은
 * 줄의 블록 위치를 편집 전 문서로 되돌려 읽는다.
 */
function through(m: Metrics, mapping: Mapping): Metrics {
	if (!mapping.maps.length) return m;
	const back = mapping.invert();
	const before = (line: Line): Line => ({ ...line, block: back.map(line.block) });
	return {
		indent: line => m.indent(before(line)),
		width: (line, char) => m.width(before(line), char),
		tab: line => m.tab(before(line)),
		space: line => m.space(before(line)),
	};
}

/** 가로 위치. `line`은 `documentLines`의 줄 번호(0부터)다. */
export type Point = { line: number; x: number };

/**
 * 줄마다 줄 끝 너머(가상 공간)에 걸친 부분. 단위는 `Metrics`의 너비다.
 * `pad`는 글자를 넣을 때 앞에 채울 빈칸 수, `caret`은 줄 끝에서 커서까지의 거리,
 * `fill`과 `fillWidth`는 줄 끝 너머에 칠할 선택 영역의 시작과 너비다.
 */
type Virtual = { readonly pad: number; readonly caret: number; readonly fill: number; readonly fillWidth: number };
const NONE: Virtual = { pad: 0, caret: 0, fill: 0, fillWidth: 0 };

type Stop = { offset: number; x: number };

const lineCache = new WeakMap<DocNode, Line[]>();

/** 문서의 모든 줄을 위에서부터. */
export function documentLines(doc: DocNode): Line[] {
	const cached = lineCache.get(doc);
	if (cached) return cached;
	const lines: Line[] = [];
	doc.descendants((node, pos) => {
		if (!node.isTextblock) return true;
		// 줄바꿈 노드는 줄을 나누고, 그림 같은 다른 인라인 노드는 한 글자로 센다. 그래야 글자와 위치가 하나씩 맞는다.
		const text = node.textBetween(0, node.content.size, undefined, leaf => leaf.type.name === 'hardbreak' ? '\n' : '￼');
		if (text.length !== node.content.size) return false;
		let from = pos + 1;
		for (const part of text.split('\n')) {
			lines.push({ from, text: part, block: pos });
			from += part.length + 1;
		}
		return false;
	});
	lineCache.set(doc, lines);
	return lines;
}

/** 위치가 들어 있는 줄의 번호. 블록 사이의 위치는 앞 줄로 본다. */
export function lineIndexAt(lines: readonly Line[], pos: number): number {
	let low = 0;
	let high = lines.length - 1;
	while (low < high) {
		const mid = (low + high + 1) >>> 1;
		if (lines[mid].from <= pos) low = mid;
		else high = mid - 1;
	}
	return low;
}

/** 줄 안에서 커서를 둘 수 있는 자리와 그 가로 위치. 서로게이트 쌍은 나누지 않는다. */
function stopsOf(line: Line, m: Metrics): Stop[] {
	const indent = m.indent(line);
	const stops: Stop[] = [{ offset: 0, x: indent }];
	let x = indent;
	let offset = 0;
	for (const char of line.text) {
		if (char === '\t') {
			const tab = m.tab(line) || 1;
			x = indent + (Math.floor((x - indent) / tab + 1e-6) + 1) * tab;
		} else x += m.width(line, char);
		offset += char.length;
		stops.push({ offset, x });
	}
	return stops;
}

function nearest(stops: readonly Stop[], x: number): Stop {
	let best = stops[0];
	for (const stop of stops) {
		if (Math.abs(stop.x - x) < Math.abs(best.x - x)) best = stop;
		if (stop.x > x) break;
	}
	return best;
}

/** 줄 끝 너머의 거리를 빈칸 수로. */
function spacesBeyond(line: Line, m: Metrics, end: number, x: number): number {
	return x > end ? Math.max(0, Math.round((x - end) / (m.space(line) || 1))) : 0;
}

/** 위치의 줄 번호와 가로 위치. */
export function pointAt(doc: DocNode, m: Metrics, pos: number): Point {
	const lines = documentLines(doc);
	const line = lineIndexAt(lines, pos);
	const offset = Math.max(0, Math.min(lines[line].text.length, pos - lines[line].from));
	const stops = stopsOf(lines[line], m);
	let x = stops[0].x;
	for (const stop of stops) if (stop.offset <= offset) x = stop.x;
	return { line, x };
}

/** 가로 위치를 그 줄의 글자 경계에, 줄 끝 너머는 빈칸 단위에 맞춘다. */
export function snapPoint(doc: DocNode, m: Metrics, line: number, x: number): Point {
	const target = documentLines(doc)[line];
	const stops = stopsOf(target, m);
	const end = stops.at(-1)!.x;
	if (x <= end) return { line, x: nearest(stops, x).x };
	return { line, x: end + spacesBeyond(target, m, end, x) * (m.space(target) || 1) };
}

/** 한 칸 왼쪽(-1)이나 오른쪽(1)의 가로 위치. 줄 끝 너머로는 빈칸 단위로 나아간다. */
function stepX(line: Line, m: Metrics, x: number, dir: -1 | 1): number {
	const stops = stopsOf(line, m);
	const end = stops.at(-1)!.x;
	const space = m.space(line) || 1;
	if (dir > 0) return x >= end ? x + space : stops.find(stop => stop.x > x)!.x;
	if (x > end) return Math.max(end, x - space);
	return stops.findLast(stop => stop.x < x)?.x ?? x;
}

export class ColumnSelection extends Selection {
	/**
	 * @param ranges 줄마다 하나씩, 위에서부터.
	 * @param anchorTop 기준점이 맨 위 줄에 있는지. 아니면 맨 아래 줄에 있다.
	 */
	constructor(
		ranges: readonly SelectionRange[],
		readonly anchorX: number,
		readonly headX: number,
		readonly anchorTop: boolean,
		readonly virtual: readonly Virtual[],
	) {
		const head = ranges[anchorTop ? ranges.length - 1 : 0];
		// 문서의 선택(DOM 선택)은 머리 줄의 커서 하나로 둔다. IME가 조합을 시작할 때 고른 글자를 지우지 않는다.
		const $caret = headX >= anchorX ? head.$to : head.$from;
		super($caret, $caret, ranges as SelectionRange[]);
	}

	get anchorRow(): number { return this.anchorTop ? 0 : this.ranges.length - 1; }
	get headRow(): number { return this.anchorTop ? this.ranges.length - 1 : 0; }
	/** 커서가 고른 범위의 오른쪽 끝에 있는지. */
	get headRight(): boolean { return this.headX >= this.anchorX; }
	get left(): number { return Math.min(this.anchorX, this.headX); }

	/** 줄마다 고른 글자를 줄바꿈으로 이어 붙인다. */
	text(): string {
		return this.ranges.map(range => range.$from.doc.textBetween(range.$from.pos, range.$to.pos)).join('\n');
	}

	map(doc: DocNode, mapping: Mappable): Selection {
		const ranges = this.ranges.map(range => new SelectionRange(doc.resolve(mapping.map(range.$from.pos)), doc.resolve(mapping.map(range.$to.pos))));
		return new ColumnSelection(ranges, this.anchorX, this.headX, this.anchorTop, this.virtual.map(() => NONE));
	}

	eq(other: Selection): boolean {
		return other instanceof ColumnSelection && other.anchorX === this.anchorX && other.headX === this.headX &&
			other.anchorTop === this.anchorTop && other.ranges.length === this.ranges.length &&
			other.ranges.every((range, i) => range.$from.pos === this.ranges[i].$from.pos && range.$to.pos === this.ranges[i].$to.pos) &&
			other.virtual.every((v, i) => v.pad === this.virtual[i].pad && v.caret === this.virtual[i].caret && v.fillWidth === this.virtual[i].fillWidth);
	}

	content(): Slice {
		const text = this.text();
		return text ? new Slice(Fragment.from(this.$head.doc.type.schema.text(text)), 0, 0) : Slice.empty;
	}

	toJSON(): { type: string; anchor: number; head: number } {
		return { type: 'text', anchor: this.anchor, head: this.head };
	}
}
ColumnSelection.prototype.visible = false;

/** 두 점을 꼭짓점으로 하는 사각형을 고른다. */
export function columnSelection(doc: DocNode, m: Metrics, anchor: Point, head: Point): ColumnSelection {
	const lines = documentLines(doc);
	const top = Math.max(0, Math.min(anchor.line, head.line));
	const bottom = Math.min(lines.length - 1, Math.max(anchor.line, head.line));
	const left = Math.min(anchor.x, head.x);
	const right = Math.max(anchor.x, head.x);
	const ranges: SelectionRange[] = [];
	const virtual: Virtual[] = [];
	for (let i = top; i <= bottom; i++) {
		const line = lines[i];
		const stops = stopsOf(line, m);
		const end = stops.at(-1)!.x;
		const from = nearest(stops, left).offset;
		const to = left === right ? from : nearest(stops, right).offset;
		const space = m.space(line) || 1;
		const start = Math.max(left, end);
		virtual.push({
			pad: spacesBeyond(line, m, end, left),
			caret: spacesBeyond(line, m, end, head.x) * space,
			fill: start - end,
			fillWidth: right > start ? right - start : 0,
		});
		ranges.push(new SelectionRange(doc.resolve(line.from + from), doc.resolve(line.from + to)));
	}
	return new ColumnSelection(ranges, anchor.x, head.x, anchor.line <= head.line, virtual);
}

/**
 * 줄마다 커서 하나씩. `x`를 주면 그 위치를 가로 위치로 삼고, 줄 끝이 그보다 앞인 줄은 커서를 줄 끝 너머에 둔다.
 * 주지 않으면 머리 줄 커서의 가로 위치를 쓴다.
 */
function caretSelection(doc: DocNode, m: Metrics, carets: readonly number[], anchorTop: boolean, x?: number): ColumnSelection {
	const lines = documentLines(doc);
	const headX = x ?? pointAt(doc, m, carets[anchorTop ? carets.length - 1 : 0]).x;
	const virtual = carets.map(pos => {
		const line = lines[lineIndexAt(lines, pos)];
		if (pos !== line.from + line.text.length) return NONE;
		const end = stopsOf(line, m).at(-1)!.x;
		const pad = spacesBeyond(line, m, end, headX);
		return pad ? { pad, caret: pad * (m.space(line) || 1), fill: 0, fillWidth: 0 } : NONE;
	});
	const ranges = carets.map(pos => new SelectionRange(doc.resolve(pos), doc.resolve(pos)));
	return new ColumnSelection(ranges, headX, headX, anchorTop, virtual);
}

/**
 * 줄마다 고른 글자를 `text`로 바꾸고 바꾼 글자 뒤에 커서를 둔다. `text`가 배열이면 i번째 줄에 i번째 글자를 넣는다.
 * 줄 끝 너머에 걸친 줄은 빈칸을 채운 뒤 넣는다. 아무것도 넣지 않는 줄은 고른 글자만 지운다.
 */
function replaceIn(tr: Transaction, selection: ColumnSelection, m: Metrics, text: string | readonly string[]): Transaction {
	const carets: number[] = [];
	// 선택은 지금 문서의 위치라, 이 함수가 더하는 단계만 거쳐 옮긴다.
	const base = tr.mapping.maps.length;
	selection.ranges.forEach((range, i) => {
		const piece = typeof text === 'string' ? text : text[i] ?? '';
		const inserted = piece ? ' '.repeat(selection.virtual[i].pad) + piece : '';
		const mapping = tr.mapping.slice(base);
		const from = mapping.map(range.$from.pos);
		const to = mapping.map(range.$to.pos);
		if (inserted) tr.insertText(inserted, from, to);
		else if (to > from) tr.delete(from, to);
		carets.push(from + inserted.length);
	});
	const typed = typeof text === 'string' ? text !== '' : text.some(Boolean);
	return tr.setSelection(caretSelection(tr.doc, through(m, tr.mapping), carets, selection.anchorTop, typed ? undefined : selection.left)).scrollIntoView();
}

export function replaceColumns(state: EditorState, m: Metrics, text: string | readonly string[]): Transaction | null {
	const { selection } = state;
	return selection instanceof ColumnSelection ? replaceIn(state.tr, selection, m, text) : null;
}

function codePointBefore(text: string, offset: number): number {
	return offset > 1 && /[\udc00-\udfff]/.test(text[offset - 1]) && /[\ud800-\udbff]/.test(text[offset - 2]) ? 2 : 1;
}

/**
 * Backspace(-1)와 Delete(1). 고른 글자가 있으면 그것만 지운다. 커서만 있으면 줄마다 커서 앞이나 뒤의 글자 하나를 지우되,
 * 줄 머리나 끝에서는 줄을 합치지 않는다. 줄 끝 너머의 커서는 Backspace에 한 칸 물러난다.
 */
export function deleteColumns(state: EditorState, m: Metrics, dir: -1 | 1): Transaction | null {
	const { selection } = state;
	if (!(selection instanceof ColumnSelection)) return null;
	if (!selection.empty) return replaceIn(state.tr, selection, m, '');
	const tr = state.tr;
	const lines = documentLines(state.doc);
	const carets: number[] = [];
	selection.ranges.forEach((range, i) => {
		const pos = tr.mapping.map(range.$from.pos);
		const line = lines[lineIndexAt(lines, range.$from.pos)];
		const offset = range.$from.pos - line.from;
		if (selection.virtual[i].pad) carets.push(pos);
		else if (dir < 0 && offset > 0) {
			const size = codePointBefore(line.text, offset);
			tr.delete(pos - size, pos);
			carets.push(pos - size);
		} else if (dir > 0 && offset < line.text.length) {
			tr.delete(pos, pos + (line.text.codePointAt(offset)! > 0xffff ? 2 : 1));
			carets.push(pos);
		} else carets.push(pos);
	});
	const head = selection.headRow;
	const headLine = lines[lineIndexAt(lines, selection.ranges[head].$from.pos)];
	const x = selection.virtual[head].pad
		? (dir < 0 ? stepX(headLine, m, selection.headX, -1) : selection.headX)
		: pointAt(tr.doc, through(m, tr.mapping), carets[head]).x;
	return tr.setSelection(caretSelection(tr.doc, through(m, tr.mapping), carets, selection.anchorTop, x)).scrollIntoView();
}

/**
 * 열 블록을 `start`의 가로 위치부터 아래 줄로 하나씩 붙여 넣는다. 줄이 모자라면 코드 블록 끝에만 줄을 더하고,
 * 그럴 수 없으면 아무것도 하지 않고 false를 돌려준다.
 */
function pasteBlock(tr: Transaction, m: Metrics, start: Point, rows: readonly string[]): boolean {
	const lines = documentLines(tr.doc);
	const missing = start.line + rows.length - lines.length;
	if (missing > 0) {
		const last = lines.at(-1)!;
		if (!tr.doc.resolve(last.from).parent.type.spec.code) return false;
		tr.insertText('\n'.repeat(missing), last.from + last.text.length);
	}
	replaceIn(tr, columnSelection(tr.doc, through(m, tr.mapping), start, { line: start.line + rows.length - 1, x: start.x }), m, rows);
	return true;
}

let lastColumnCopy: string | null = null;
const normalize = (text: string) => text.replace(/\r\n?/g, '\n');

/** 열 선택에서 복사한 글자. 같은 글자를 붙여 넣으면 줄마다 나눠 붙인다. Notepad++와 같다. */
export function columnCopy(selection: ColumnSelection): string {
	const text = selection.text();
	lastColumnCopy = text;
	return text;
}

/** 붙여 넣기. 열 선택이거나 열 선택에서 복사한 블록을 커서에 붙일 때만 처리하고 true를 돌려준다. */
export function columnPaste(view: EditorView, m: Metrics, text: string): boolean {
	const { state } = view;
	const { selection } = state;
	const rows = normalize(text).split('\n');
	if (rows.length > 1 && rows.at(-1) === '') rows.pop();
	if (selection instanceof ColumnSelection) {
		if (rows.length === 1 || rows.length === selection.ranges.length) {
			view.dispatch(replaceIn(state.tr, selection, m, rows.length === 1 ? rows[0] : rows));
			return true;
		}
		// 줄 수가 다르면 고른 글자를 지우고 맨 위 줄 왼쪽부터 블록으로 붙인다.
		const tr = replaceIn(state.tr, selection, m, '');
		const lines = documentLines(tr.doc);
		pasteBlock(tr, m, { line: lineIndexAt(lines, tr.selection.ranges[0].$from.pos), x: selection.left }, rows);
		view.dispatch(tr);
		return true;
	}
	if (rows.length < 2 || !selection.empty || lastColumnCopy === null || normalize(lastColumnCopy) !== rows.join('\n')) return false;
	const tr = state.tr;
	if (!pasteBlock(tr, m, pointAt(state.doc, m, selection.head), rows)) return false;
	view.dispatch(tr);
	return true;
}

type Pending = {
	/** 머리 줄에 조합해 넣은 글자의 범위. */
	start: number;
	end: number;
	/** 다른 줄들의 커서. 위에서부터, 머리 줄은 `primary`번째다. */
	carets: readonly { pos: number; pad: number; caret: number }[];
	primary: number;
	anchorTop: boolean;
};
const columnKey = new PluginKey<Pending | null>('columnSelection');

/**
 * IME 조합은 커서 하나에서만 한다. 조합을 시작할 때 고른 글자를 지우고 머리 줄 커서로 접어 두었다가,
 * 조합이 끝나면 머리 줄에 들어간 글자를 다른 줄에도 넣고 열 커서로 되돌린다.
 */
function beginComposition(view: EditorView): void {
	const { state } = view;
	const { selection } = state;
	if (!(selection instanceof ColumnSelection)) return;
	const tr = state.tr;
	const carets: { pos: number; pad: number; caret: number }[] = [];
	selection.ranges.forEach((range, i) => {
		const from = tr.mapping.map(range.$from.pos);
		const to = tr.mapping.map(range.$to.pos);
		if (to > from) tr.delete(from, to);
		const { pad, caret } = selection.virtual[i];
		if (i === selection.headRow && pad) {
			tr.insertText(' '.repeat(pad), from);
			carets.push({ pos: from + pad, pad: 0, caret: 0 });
		} else carets.push({ pos: from, pad, caret });
	});
	const pos = carets[selection.headRow].pos;
	view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos))
		.setMeta(columnKey, { start: pos, end: pos, carets, primary: selection.headRow, anchorTop: selection.anchorTop }));
}

function finishComposition(view: EditorView, m: Metrics): void {
	const pending = columnKey.getState(view.state);
	if (!pending || view.composing) return;
	const { state } = view;
	const text = state.doc.textBetween(pending.start, pending.end);
	const tr = state.tr.setMeta(columnKey, null);
	const carets: number[] = [];
	const replicate = text !== '' && !text.includes('\n');
	pending.carets.forEach((caret, i) => {
		if (i === pending.primary) { carets.push(tr.mapping.map(pending.end)); return; }
		const pos = tr.mapping.map(caret.pos);
		const inserted = replicate ? ' '.repeat(caret.pad) + text : '';
		if (inserted) tr.insertText(inserted, pos);
		carets.push(pos + inserted.length);
	});
	// 그 사이에 커서를 옮겼으면 넣은 글자만 남기고 열 선택으로 돌아가지 않는다.
	const { selection } = state;
	if (selection instanceof TextSelection && selection.empty && selection.head === pending.end && !text.includes('\n'))
		tr.setSelection(caretSelection(tr.doc, through(m, tr.mapping), carets, pending.anchorTop));
	view.dispatch(tr);
}

function marker(className: string, left: number, width: number): HTMLElement {
	const outer = document.createElement('span');
	outer.className = 'column-marker';
	outer.contentEditable = 'false';
	const inner = document.createElement('span');
	inner.className = className;
	inner.style.left = left + 'px';
	if (width) inner.style.width = width + 'px';
	outer.append(inner);
	return outer;
}

function caretWidget(pos: number, left: number): Decoration {
	return Decoration.widget(pos, () => marker('column-caret', left, 0), { side: -1, key: 'column-caret:' + left, ignoreSelection: true });
}

function decorations(state: EditorState): DecorationSet | null {
	const { selection, doc } = state;
	const found: Decoration[] = [];
	if (selection instanceof ColumnSelection) {
		selection.ranges.forEach((range, i) => {
			const v = selection.virtual[i];
			if (range.$from.pos < range.$to.pos) found.push(Decoration.inline(range.$from.pos, range.$to.pos, { class: 'column-selected' }));
			if (v.fillWidth > 0) found.push(Decoration.widget(range.$to.pos, () => marker('column-fill', v.fill, v.fillWidth),
				{ side: -1, key: `column-fill:${v.fill}:${v.fillWidth}`, ignoreSelection: true }));
			found.push(caretWidget((selection.headRight ? range.$to : range.$from).pos, v.caret));
		});
	}
	const pending = columnKey.getState(state);
	if (pending) pending.carets.forEach((caret, i) => { if (i !== pending.primary) found.push(caretWidget(caret.pos, caret.caret)); });
	return found.length ? DecorationSet.create(doc, found) : null;
}

/** 열 커서가 깜빡이는 간격. Windows의 기본 커서 깜빡임과 같다. */
export const CARET_BLINK_MS = 530;

/**
 * 열 커서의 깜빡임. 커서마다 CSS 애니메이션을 두면 입력할 때 다시 그린 줄과 그대로 둔 줄의 박자가 어긋나므로,
 * 모든 커서를 타이머 하나로 함께 켜고 끈다. 고르거나 입력하면 켠 채로 박자를 처음부터 다시 세고,
 * 편집기에 포커스가 없거나 동작 줄이기를 켰으면 깜빡이지 않고 켜 둔다.
 */
function caretBlink(view: EditorView) {
	let interval: ReturnType<typeof setInterval> | undefined;
	let shown = true;
	const show = (visible: boolean) => {
		shown = visible;
		for (const caret of view.dom.querySelectorAll<HTMLElement>('.column-caret')) caret.style.visibility = visible ? '' : 'hidden';
	};
	const stop = () => {
		clearInterval(interval);
		interval = undefined;
	};
	const restart = () => {
		stop();
		show(true);
		if (!(view.state.selection instanceof ColumnSelection) && !columnKey.getState(view.state)) return;
		if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
		interval = setInterval(() => show(!view.hasFocus() || !shown), CARET_BLINK_MS);
	};
	return { restart, stop };
}

export type ColumnOptions = {
	metrics(view: EditorView): Metrics;
	editable(): boolean;
	/** macOS에서는 Option+Shift+방향키가 단어 단위 선택이라 열 선택에 쓰지 않는다. */
	platform(): 'macos' | 'windows';
};

/** 조합 입력을 줄마다 넣고 열 선택을 그린다. 키와 마우스는 편집기 속성에서 먼저 받아 `columnKeyDown`·`columnMouseDown`으로 넘긴다. */
export function columnPlugin(options: ColumnOptions): Plugin {
	return new Plugin<Pending | null>({
		key: columnKey,
		state: {
			init: () => null,
			apply(tr, value) {
				const meta = tr.getMeta(columnKey) as Pending | null | undefined;
				if (meta !== undefined) return meta;
				if (!value || !tr.docChanged) return value;
				return {
					...value,
					start: tr.mapping.map(value.start, -1),
					end: tr.mapping.map(value.end, 1),
					carets: value.carets.map(caret => ({ ...caret, pos: tr.mapping.map(caret.pos) })),
				};
			},
		},
		props: {
			decorations,
			handleDOMEvents: {
				compositionstart: view => {
					if (view.state.selection instanceof ColumnSelection && options.editable()) beginComposition(view);
					return false;
				},
				compositionend: view => {
					setTimeout(() => finishComposition(view, options.metrics(view)), 50);
					return false;
				},
				blur: view => {
					finishComposition(view, options.metrics(view));
					return false;
				},
			},
		},
		view: editorView => {
			let timer: ReturnType<typeof setTimeout> | undefined;
			const blink = caretBlink(editorView);
			return {
				update: (view, previous) => {
					if (view.state.selection !== previous.selection || view.state.doc !== previous.doc) blink.restart();
					if (!columnKey.getState(view.state) || view.composing) return;
					clearTimeout(timer);
					timer = setTimeout(() => finishComposition(view, options.metrics(view)), 0);
				},
				destroy: () => {
					clearTimeout(timer);
					blink.stop();
				},
			};
		},
	});
}

const ARROWS: Record<string, [number, -1 | 0 | 1]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

/** 키 처리. 처리했으면 true. 다른 처리기보다 먼저 불러야 Backspace 같은 키가 열 선택 전체를 한 범위로 지우지 않는다. */
export function columnKeyDown(view: EditorView, event: KeyboardEvent, options: ColumnOptions): boolean {
	const { state } = view;
	const { selection } = state;
	const arrow = ARROWS[event.key];
	if (arrow && event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && options.platform() !== 'macos') {
		const m = options.metrics(view);
		const lines = documentLines(state.doc);
		let anchor: Point;
		let head: Point;
		if (selection instanceof ColumnSelection) {
			anchor = { line: lineIndexAt(lines, selection.ranges[selection.anchorRow].$from.pos), x: selection.anchorX };
			head = { line: lineIndexAt(lines, selection.ranges[selection.headRow].$from.pos), x: selection.headX };
		} else {
			anchor = pointAt(state.doc, m, selection.anchor);
			head = pointAt(state.doc, m, selection.head);
		}
		const [down, right] = arrow;
		head = {
			line: Math.max(0, Math.min(lines.length - 1, head.line + down)),
			x: right ? stepX(lines[head.line], m, head.x, right) : head.x,
		};
		view.dispatch(state.tr.setSelection(columnSelection(state.doc, m, anchor, head)).scrollIntoView());
		return true;
	}
	if (!(selection instanceof ColumnSelection)) return false;
	// 조합 입력은 keydown(229)이 compositionstart보다 먼저 온다. 브라우저가 조합을 시작하기 전에 커서 하나로 접는다.
	if (event.keyCode === 229 || event.isComposing) {
		if (options.editable()) beginComposition(view);
		return false;
	}
	const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
	const collapse = () => view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, selection.head)));
	if (event.key === 'Escape') {
		collapse();
		return true;
	}
	if ((event.key === 'Backspace' || event.key === 'Delete') && plain) {
		if (options.editable()) view.dispatch(deleteColumns(state, options.metrics(view), event.key === 'Backspace' ? -1 : 1)!);
		return true;
	}
	if (event.key === 'Tab' && plain && !event.shiftKey) {
		if (options.editable()) view.dispatch(replaceColumns(state, options.metrics(view), '\t')!);
		return true;
	}
	// 그 밖의 이동·Enter 같은 키는 머리 줄 커서 하나로 접은 뒤 원래 처리에 맡긴다.
	if (arrow || ['Enter', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) collapse();
	return false;
}

/** 글자 입력. 열 선택이면 줄마다 넣고 true. */
export function columnTextInput(view: EditorView, text: string, options: ColumnOptions): boolean {
	if (!(view.state.selection instanceof ColumnSelection)) return false;
	if (options.editable() && !/[\r\n]/.test(text)) view.dispatch(replaceColumns(view.state, options.metrics(view), text)!);
	return true;
}

function scrollParent(element: HTMLElement): HTMLElement | null {
	for (let node = element.parentElement; node; node = node.parentElement) {
		if (node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
	}
	return null;
}

function pointFromMouse(view: EditorView, m: Metrics, clientX: number, clientY: number): Point {
	const rect = view.dom.getBoundingClientRect();
	const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
	const hit = view.posAtCoords({ left: clamp(clientX, rect.left + 1, rect.right - 1), top: clamp(clientY, rect.top + 1, rect.bottom - 1) });
	const lines = documentLines(view.state.doc);
	const line = hit ? lineIndexAt(lines, hit.pos) : clientY < rect.top ? 0 : lines.length - 1;
	return snapPoint(view.state.doc, m, line, Math.max(0, clientX - rect.left));
}

/**
 * Alt+끌기로 사각형을 고른다. Alt+Shift+클릭은 지금 선택의 기준점부터 고른다.
 * 끌지 않고 Alt+클릭만 했으면 그 자리에 보통 커서를 둔다.
 */
export function columnMouseDown(view: EditorView, event: MouseEvent, options: ColumnOptions): boolean {
	if (event.button !== 0 || !event.altKey || event.ctrlKey || event.metaKey || event.detail > 1) return false;
	event.preventDefault();
	view.focus();
	const m = options.metrics(view);
	const start = view.state.selection;
	const head = pointFromMouse(view, m, event.clientX, event.clientY);
	let anchor = head;
	if (event.shiftKey) {
		if (start instanceof ColumnSelection) {
			const lines = documentLines(view.state.doc);
			anchor = { line: lineIndexAt(lines, start.ranges[start.anchorRow].$from.pos), x: start.anchorX };
		} else anchor = pointAt(view.state.doc, m, start.anchor);
	}
	const select = (to: Point) => {
		const next = columnSelection(view.state.doc, m, anchor, to);
		if (!next.eq(view.state.selection)) view.dispatch(view.state.tr.setSelection(next));
	};
	select(head);
	const scroller = scrollParent(view.dom);
	const move = (e: MouseEvent) => {
		if (scroller) {
			const box = scroller.getBoundingClientRect();
			if (e.clientY > box.bottom - 8) scroller.scrollTop += Math.min(40, e.clientY - box.bottom + 8);
			else if (e.clientY < box.top + 8) scroller.scrollTop -= Math.min(40, box.top + 8 - e.clientY);
		}
		select(pointFromMouse(view, m, e.clientX, e.clientY));
	};
	const up = () => {
		window.removeEventListener('mousemove', move);
		window.removeEventListener('mouseup', up);
		const { selection } = view.state;
		if (selection instanceof ColumnSelection && selection.ranges.length === 1 && selection.empty && !selection.virtual[0].pad)
			view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, selection.head)));
	};
	window.addEventListener('mousemove', move);
	window.addEventListener('mouseup', up);
	return true;
}

/**
 * 화면 글꼴로 너비를 잰다. 줄 머리 위치는 화면 배치에서 읽어 목록·인용처럼 들여 쓴 블록도 맞춘다.
 * 글꼴을 잴 수 없는 환경에서는 칸 수로 잰다.
 */
export function domMetrics(view: EditorView): Metrics {
	const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(1, 1).getContext('2d') : null;
	if (!canvas) return cellMetrics;
	const left = view.dom.getBoundingClientRect().left;
	const styles = new Map<number, { font: string; tab: number }>();
	const indents = new Map<number, number>();
	const widths = new Map<string, number>();
	const style = (line: Line) => {
		let found = styles.get(line.block);
		if (!found) {
			const { node } = view.domAtPos(line.block + 1);
			const element = node instanceof Element ? node : node.parentElement ?? view.dom;
			const css = getComputedStyle(element);
			found = { font: `${css.fontStyle} ${css.fontWeight} ${css.fontSize} ${css.fontFamily}`, tab: parseFloat(css.tabSize) || 8 };
			styles.set(line.block, found);
		}
		return found;
	};
	const width = (line: Line, char: string) => {
		const { font } = style(line);
		const key = font + '\u0000' + char;
		let value = widths.get(key);
		if (value === undefined) {
			canvas.font = font;
			value = canvas.measureText(char).width;
			widths.set(key, value);
		}
		return value;
	};
	return {
		indent: line => {
			// 블록 첫 글자의 자리가 블록 안 모든 줄의 머리다. 접힌 줄이나 코드의 다음 줄 자리는 쓰지 않는다.
			let value = indents.get(line.block);
			if (value === undefined) {
				value = view.coordsAtPos(line.block + 1, 1).left - left;
				indents.set(line.block, value);
			}
			return value;
		},
		width,
		tab: line => style(line).tab * width(line, ' '),
		space: line => width(line, ' '),
	};
}

