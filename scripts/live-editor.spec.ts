import assert from 'node:assert/strict';
import { afterEach, describe, test, vi } from 'vitest';
import { TextSelection } from '@milkdown/kit/prose/state';
import { commands } from '../src/lib/bindings.js';
import { clipboardMarkdown, embedFile, writeSelection } from '../src/lib/live/clipboard.js';
import { openLiveEditor, type LiveEditor } from '../src/lib/live/editor.js';
import { findRanges, MAX_FIND_MATCHES, replaceAllFind } from '../src/lib/live/find.js';
import { revealOffset } from '../src/lib/live/reveal.js';
import { platformOf } from '../src/lib/utils/platform.js';
import { chordsFor, SHORTCUTS } from '../src/lib/utils/shortcuts.js';
import { retainLiveEditors } from '../src/lib/live/tabs.js';
import { CARET_BLINK_MS, cellMetrics, ColumnSelection, columnSelection, documentLines } from '../src/lib/live/column.js';
import { convertCase } from '../src/lib/live/textCase.js';
import { countCharacters } from '../src/lib/utils/wordCount.js';

const open: LiveEditor[] = [];
async function edit(id: string, text: string, literal = false) {
	const editor = await openLiveEditor(id);
	document.body.append(editor.root);
	editor.host = { editable: () => true, path: () => '', changed: () => {}, cursor: () => {}, command: id => editor.action(id) };
	editor.load(text,literal,'');
	open.push(editor);
	return editor;
}
afterEach(() => {
	vi.restoreAllMocks();
	for (const e of open.splice(0)) e.root.remove();
	retainLiveEditors([]);
});

test('a new or cleared Markdown tab starts in a paragraph and accepts toolbar formatting', async () => {
	const e = await edit('untitled', '');
	const { schema } = e.view.state;
	assert.equal(schema.topNodeType.contentMatch.defaultType?.name, 'paragraph');
	assert.equal(e.view.state.selection.$from.parent.type.name, 'paragraph');
	e.view.dispatch(e.view.state.tr.insertText('본문'));
	e.select(1, 3);
	e.action('fmt-bold');
	assert.equal(e.view.dom.querySelector('p > strong')?.textContent, '본문');
	assert.equal(e.source.text, '**본문**');
	e.action('selectAll');
	e.view.dispatch(e.view.state.tr.deleteSelection());
	assert.equal(e.view.state.selection.$from.parent.type.name, 'paragraph');
});

function enter(e: LiveEditor) {
	const event = new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true });
	e.view.dom.dispatchEvent(event);
	assert.ok(event.defaultPrevented);
}

test('a fence typed between two ordinary paragraphs produces an editable code block', async () => {
	const e = await edit('typed-fence', '');
	e.view.dispatch(e.view.state.tr.insertText('??'));
	enter(e);
	e.view.dispatch(e.view.state.tr.insertText('```js'));
	enter(e);
	assert.equal(e.view.state.selection.$from.parent.type.name, 'code_block');
	e.view.dispatch(e.view.state.tr.insertText('asdasd'));
	enter(e);
	e.view.dispatch(e.view.state.tr.insertText('```'));
	enter(e);
	e.view.dispatch(e.view.state.tr.insertText('다음 문단'));
	assert.deepEqual(Array.from(e.view.dom.children, n => [n.tagName, n.textContent]), [
		['P', '??'], ['PRE', 'asdasd'], ['P', '다음 문단'],
	]);
	assert.equal(e.view.dom.querySelector('pre')?.dataset.language, 'js');
	const reopened = await edit('typed-reopened', e.source.text);
	assert.equal(reopened.view.dom.querySelector('pre > code')?.textContent, 'asdasd');
	assert.equal(reopened.view.dom.querySelectorAll('p').length, 2);
});

test('pasting a fenced block retains the code wrapper even when the selection is in prose', async () => {
	const e = await edit('paste-fence', '앞뒤');
	e.select(2);
	e.insert('```\nasdasd\n```');
	assert.deepEqual(Array.from(e.view.dom.children, n => [n.tagName, n.textContent]), [
		['P', '앞'], ['PRE', 'asdasd'], ['P', '뒤'],
	]);
});

test('pasting prose and fenced Markdown into a blank tab shows both blocks', async () => {
	const e = await edit('paste-document', '');
	e.insert('??\n\n```\nasdasd\n```');
	assert.deepEqual(Array.from(e.view.dom.children, node => [node.tagName, node.textContent]), [
		['P', '??'], ['PRE', 'asdasd'],
	]);
	e.select(2);
	e.insert('**사이**');
	assert.equal(e.view.dom.querySelector('p')?.textContent, '?사이?');
	assert.equal(e.view.dom.querySelector('p > strong')?.textContent, '사이');
});

test('a shorter fence inside a code example remains literal', async () => {
	const e = await edit('long-fence', '');
	e.view.dispatch(e.view.state.tr.insertText('````md'));
	enter(e);
	e.view.dispatch(e.view.state.tr.insertText('```'));
	enter(e);
	assert.equal(e.view.state.selection.$from.parent.type.name, 'code_block');
	e.view.dispatch(e.view.state.tr.insertText('````'));
	enter(e);
	assert.equal(e.view.dom.querySelector('pre > code')?.textContent, '```');
	assert.equal(e.view.state.selection.$from.parent.type.name, 'paragraph');
});

test('edits rendered Markdown and preserves the other source blocks and CRLFs through undo, redo and reopen', async () => {
	const raw = '\uFEFF---\r\ntitle: 원문\r\n---\r\n\r\nSetext\r\n======\r\n\r\n수정\r\n\r\n*  __굵게__\r\n\r\n[x][REF]\r\n\r\n[REF]: <a.md> "title"\r\n\r\n> [!NOTE]\r\n> [[위키]]\r\n';
	const e = await edit('a',raw);
	assert.equal(e.source.text,raw);
	assert.equal(e.view.dom.querySelector('h1')?.textContent,'Setext');
	assert.equal(e.view.dom.querySelector('strong')?.textContent,'굵게');
	const pos = e.position(8);
	e.view.dispatch(e.view.state.tr.insertText('한글 ',pos));
	const edited = raw.replace('수정','한글 수정');
	assert.equal(e.source.text,edited);
	await edit('b','다른 탭');
	assert.equal(await openLiveEditor('a'),e);
	e.action('undo');
	assert.equal(e.source.text,raw);
	e.action('redo');
	assert.equal(e.source.text,edited);
	const reopened = await edit('c',edited);
	assert.equal(reopened.source.text,edited);
	assert.equal(reopened.view.state.doc.textContent,e.view.state.doc.textContent);
});
test('GFM editing, raw extensions, clipboard insertion and external replacement', async () => {
	const e = await edit('a','- [x] 작업\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n$x$\n\n~~~mermaid\ngraph LR\n~~~\n\n각주[^1]\n\n[^1]: 주석');
	assert.ok(e.view.dom.querySelector('table'));
	assert.equal(e.view.dom.querySelector('input')?.checked,true);
	assert.ok(e.view.dom.textContent?.includes('$x$'));
	const checkbox = e.view.dom.querySelector('input')!;
	checkbox.click();
	assert.match(e.source.text,/\[ \] 작업/);
	e.load('새 문서',false,'');
	e.action('undo');
	assert.equal(e.source.text,'새 문서');
	e.select(1,5);
	e.action('fmt-bold');
	assert.match(e.source.text,/\*\*새 문서\*\*/);
	e.insert('![그림](https://example.com/photo.png)');
	assert.ok(e.view.dom.querySelector('img'));
});
test('a literal document keeps markup as text and read-only transactions cannot change it', async () => {
	const e = await edit('x','const a = "**x**";\r\n',true);
	assert.equal(e.view.dom.querySelector('strong'),null);
	const raw = e.source.text;
	e.host!.editable = () => false;
	e.view.dispatch(e.view.state.tr.insertText('x',1));
	assert.equal(e.source.text,raw);
});
test('a document over one megabyte retains unedited blocks on the last paragraph edit', { timeout: 30000 }, async () => {
	const body = ' 한글과 Latin 문장을 함께 편집합니다.'.repeat(10);
	const blocks = Array.from({length:3000},(_,i) => '문단 ' + i + body + ' __강조__');
	const source = blocks.join('\n\n');
	assert.ok(new TextEncoder().encode(source).byteLength > 1_000_000);
	const e = await edit('large',source);
	const pos = e.position(5999);
	e.view.dispatch(e.view.state.tr.insertText('끝 ',pos));
	const unchanged = source.slice(0,source.lastIndexOf('문단 2999'));
	assert.equal(e.source.text.slice(0,unchanged.length),unchanged);
	assert.ok(e.source.text.includes('끝 문단 2999'));
});

test('toolbar commands operate on the rendered selection and underline survives reopen', async () => {
	const e = await edit('format','내용');
	e.select(1,3);
	e.action('fmt-underline');
	assert.equal(e.source.text,'<u>내용</u>');
	const copy = await edit('again',e.source.text);
	assert.equal(copy.view.dom.querySelector('u')?.textContent,'내용');
	for (const [action,selector] of [
		['fmt-heading-2','h2'], ['fmt-italic','em'], ['fmt-strikethrough','del,s'],
		['fmt-inline-code','code'], ['fmt-code-block','pre'], ['fmt-quote','blockquote'],
		['fmt-numbered-list','ol'], ['fmt-bullet-list','ul'], ['fmt-checklist','input[type=checkbox]'],
		['insert-table-simple','table'],
	]) {
		e.load('새 단락',false,'');
		e.select(1,5);
		e.action(action);
		assert.ok(e.view.dom.querySelector(selector),action);
	}
});
test('source editing exposes original spelling and allows entering extension syntax', async () => {
	const e = await edit('raw','제목\n====\n\n내용');
	e.select(1);
	e.action('edit-source');
	assert.equal(e.view.dom.querySelector('.source-block')?.textContent,'제목\n====');
	assert.equal(e.source.text,'제목\n====\n\n내용');
	e.select(1,8);
	e.insert('[[다른 노트]]');
	assert.equal(e.source.text,'[[다른 노트]]\n\n내용');
});

test('pasted and dropped images use the document directory or embed bytes in an untitled note', async () => {
	vi.spyOn(commands,'clipboardReadFileList').mockResolvedValue([]);
	vi.spyOn(commands,'clipboardReadImage').mockResolvedValue('cGl4ZWxz');
	const save = vi.spyOn(commands,'saveImage').mockResolvedValue('note.assets/붙여 넣기.png');
	assert.equal(await clipboardMarkdown('/notes/note.md','${filename}.assets',false),'![alt](note.assets/붙여%20넣기.png)');
	assert.equal(save.mock.calls[0][0],'/notes');
	assert.equal(save.mock.calls[0][3],'note.assets');
	assert.equal(await clipboardMarkdown('','img',false),'![](data:image/png;base64,cGl4ZWxz)');
	const copy = vi.spyOn(commands,'copyFileToImg').mockResolvedValue('img/new.png');
	assert.equal(await embedFile('/photos/new.png','/notes/note.md','img'),'![alt](img/new.png)');
	assert.deepEqual(copy.mock.calls[0],['/photos/new.png','/notes','img']);
});
test('cut waits for the clipboard write and never removes content from a reloaded document', async () => {
	const e = await edit('cut','first');
	e.select(1,6);
	let finish!: () => void;
	vi.spyOn(commands,'clipboardWriteText').mockImplementation(() => new Promise(resolve => { finish = () => resolve(null); }));
	const pending = writeSelection(e,true);
	e.load('second',false,'');
	finish();
	await pending;
	assert.equal(e.source.text,'second');
});

test('literal editing keeps mixed line endings and Markdown punctuation across select-all and paste', async () => {
	const e = await edit('literal','a\r\nb\nc',true);
	e.view.dispatch(e.view.state.tr.insertText('!',2));
	assert.equal(e.source.text,'a!\r\nb\nc');
	e.action('fmt-heading-1');
	assert.equal(e.source.text,'a!\r\nb\nc');
	e.action('selectAll');
	e.insert('# plain **text**');
	assert.equal(e.source.text,'# plain **text**');
});

test('cut at a caret inside multiline source removes only the current line', async () => {
	const e = await edit('cut-line','first\r\nsecond\r\nthird',true);
	e.select(9);
	const write = vi.spyOn(commands,'clipboardWriteText').mockResolvedValue(null);
	await writeSelection(e,true);
	assert.deepEqual(write.mock.calls,[['second\r\n']]);
	assert.equal(e.source.text,'first\r\nthird');
});

test('live and source surfaces share Markdown while keeping independent editable selections', async () => {
	const live = await edit('shared','');
	const source = await openLiveEditor('shared','source');
	document.body.append(source.root);
	open.push(source);
	source.host = { ...live.host!, changed: text => live.load(text,false,'') };
	live.host!.changed = text => source.load(text,true,'');
	source.load('',true,'');
	live.view.dispatch(live.view.state.tr.insertText('제목'));
	live.action('fmt-heading-1');
	assert.equal(source.view.state.doc.textContent, '# 제목');
	assert.equal(source.view.dom.querySelector('h1'),null);
	source.action('selectAll');
	source.insert('## 원문\n\n**강조**');
	assert.equal(live.view.dom.querySelector('h2')?.textContent,'원문');
	assert.equal(live.view.dom.querySelector('strong')?.textContent,'강조');
	source.action('undo');
	assert.equal(live.view.dom.querySelector('h1')?.textContent,'제목');
	source.action('redo');
	assert.equal(live.source.text,'## 원문\n\n**강조**');
	assert.equal(await openLiveEditor('shared','source'),source);
});

function doubleClickCode(e: LiveEditor, pos: number, target: Element) {
	const event = new MouseEvent('dblclick');
	Object.defineProperty(event, 'target', { value: target });
	return e.view.someProp('handleDoubleClick', f => f(e.view, pos, event));
}

test('double-clicking inline code selects the whole code span instead of one word', async () => {
	const e = await edit('dblclick-code', '앞 `/DATA/nfa/assets/css` 뒤');
	const code = e.view.dom.querySelector('code')!;
	const start = 3;
	const end = start + '/DATA/nfa/assets/css'.length;
	for (const pos of [start, start + 7, end]) {
		assert.ok(doubleClickCode(e, pos, code), String(pos));
		assert.deepEqual([e.view.state.selection.from, e.view.state.selection.to], [start, end]);
		assert.equal(e.selectedMarkdown(), '/DATA/nfa/assets/css');
	}
	e.select(1);
	assert.ok(!doubleClickCode(e, 1, e.view.dom.querySelector('p')!));
	assert.equal(e.view.state.selection.from, 1);
});

// 예전에는 두 번째 mousedown에서 ProseMirror가 단어 하나(`complaint`)를 먼저 선택하고,
// 코드 전체 선택은 mouseup에서야 이뤄져 선택이 한 박자 늦게 넓어졌다.
test('the second mousedown of a double-click selects the whole inline code before the button is released', async () => {
	const e = await edit('dblclick-code-down', '앞 `/nfa/communication/complaint/template` 뒤');
	const code = e.view.dom.querySelector('code')!;
	const start = 3;
	const end = start + '/nfa/communication/complaint/template'.length;
	const inside = start + '/nfa/communication/'.length + 2;
	vi.spyOn(e.view, 'posAtCoords').mockReturnValue({ pos: inside, inside: -1, affinity: 0 });
	// jsdom에는 레이아웃이 없어서 ProseMirror가 선택을 화면에 스크롤할 때 쓰는 좌표도 고정한다.
	vi.spyOn(e.view, 'coordsAtPos').mockReturnValue({ left: 0, right: 0, top: 0, bottom: 0 });
	for (const detail of [1, 2])
		code.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, detail, clientX: 10, clientY: 10 }));
	await Promise.resolve();
	assert.deepEqual([e.view.state.selection.from, e.view.state.selection.to], [start, end]);
	window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
});

// 예전에는 작업 목록 안의 인라인 코드를 골라 복사하면 `* [ ] ` 표시와 백틱까지 함께 복사됐다.
test('copying text chosen inside inline code copies only that text, without backticks or list markers', async () => {
	const path = '/DATA/nfa/nfa.war/nfa/communication/complaint/template';
	const e = await edit('copy-code', `* [ ] \`${path}\` 뒤`);
	let start = 0;
	e.view.state.doc.descendants((node, pos) => { if (node.isText && node.text === path) start = pos; });
	assert.ok(doubleClickCode(e, start + 3, e.view.dom.querySelector('code')!));
	const write = vi.spyOn(commands, 'clipboardWriteText').mockResolvedValue(null);
	await writeSelection(e, false);
	assert.deepEqual(write.mock.calls, [[path]]);
	e.select(start + 1, start + 5);
	assert.equal(e.selectedMarkdown(), path.slice(1, 5));
	e.select(start, start + path.length + 2);
	assert.equal(e.selectedMarkdown(), `\`${path}\` 뒤`.slice(0, path.length + 4));
});

// 예전에는 작업 목록의 첫 줄을 끌어 고르면 선택 끝이 다음 항목 맨 앞에 걸리거나 시작이 체크박스 쪽
// 블록 사이에 놓여, 글자 없이 걸친 항목이 `* [ ] <br />`로 함께 복사됐다.
test('copying across list items leaves out an item the selection only touches at its edge', async () => {
	const e = await edit('copy-task-edge', '* [ ] 첫째\n* [ ] 둘째');
	const starts: number[] = [];
	e.view.state.doc.descendants((node, pos) => { if (node.type.name === 'paragraph') starts.push(pos + 1); });
	const [first, second] = starts;
	const end = first + '첫째'.length;
	const copied = (from: number, to: number) => {
		e.view.dispatch(e.view.state.tr.setSelection(TextSelection.create(e.view.state.doc, from, to)));
		return e.selectedMarkdown();
	};
	assert.equal(copied(first, second), '* [ ] 첫째');
	assert.equal(copied(first - 1, second), '* [ ] 첫째');
	assert.equal(copied(first - 1, first), '');
	assert.equal(copied(end, second), '');
	assert.equal(copied(end, second + 2), '* [ ] 둘째');
	assert.equal(copied(first, second + 2), '* [ ] 첫째\n* [ ] 둘째');
});

function marked(e: LiveEditor) {
	return Array.from(e.view.dom.querySelectorAll('.live-find-match'), m => [m.textContent, m.classList.contains('active')]);
}

// 예전 검색은 글자 노드 하나씩 찾아 `**굵게**` 경계를 넘는 구절을 놓쳤고, 찾은 곳을 선택만 해서
// 포커스가 검색창에 있는 동안에는 화면에 아무 표시도 없었다.
test('find matches across inline formatting and highlights every match with the current one marked', async () => {
	const e = await edit('find-marks', '첫 **굵은** 글씨\n\n굵은 글씨와 *굵은* 글씨');
	const status = e.search({ text: '굵은 글씨', caseSensitive: false, wholeWord: false });
	assert.deepEqual(status, { count: 3, active: 0, truncated: false });
	assert.equal(e.view.state.doc.textBetween(e.view.state.selection.from, e.view.state.selection.to), '굵은 글씨');
	assert.deepEqual(marked(e).filter(([, active]) => active).map(([text]) => text).join(''), '굵은 글씨');
	assert.equal(marked(e).map(([text]) => text).join(''), '굵은 글씨'.repeat(3));
	e.endSearch();
	assert.deepEqual(marked(e), []);
});

test('find steps forward and back through matches and wraps at either end', async () => {
	const e = await edit('find-step', 'one two one\n\nthree one');
	const query = { text: 'one', caseSensitive: false, wholeWord: false };
	const at = () => e.view.state.selection.from;
	assert.equal(e.search(query).active, 0);
	const first = at();
	assert.deepEqual([e.findNext().active, e.findNext().active, e.findNext().active], [1, 2, 0]);
	assert.equal(at(), first);
	assert.equal(e.findNext(true).active, 2);
	assert.equal(e.findNext(true).active, 1);
	// 사용자가 옮긴 커서에서 다시 출발한다.
	e.select(1);
	assert.equal(e.findNext().active, 0);
});

test('find honors case and whole-word options and reports no match', async () => {
	const e = await edit('find-options', 'Word words WORD');
	assert.equal(e.search({ text: 'word', caseSensitive: false, wholeWord: false }).count, 3);
	assert.equal(e.search({ text: 'word', caseSensitive: true, wholeWord: false }).count, 1);
	assert.equal(e.search({ text: 'word', caseSensitive: false, wholeWord: true }).count, 2);
	assert.deepEqual(e.search({ text: 'nothing', caseSensitive: false, wholeWord: false }), { count: 0, active: -1, truncated: false });
	assert.equal(e.findNext().active, -1);
});

test('find keeps its matches current while the document is edited', async () => {
	const e = await edit('find-edit', 'cat and cat');
	const seen: number[] = [];
	e.host = { ...e.host!, found: status => seen.push(status.count) };
	e.search({ text: 'cat', caseSensitive: false, wholeWord: false });
	e.view.dispatch(e.view.state.tr.insertText(' cat', e.view.state.doc.content.size - 1));
	assert.deepEqual(seen, [3]);
	assert.equal(marked(e).length, 3);
	e.load('no pets here', false, '');
	assert.deepEqual(seen, [3, 0]);
	assert.deepEqual(marked(e), []);
});

describe('find scrolls to what it found', () => {
	// ProseMirror의 `scrollIntoView`는 편집기에 포커스가 있을 때만 굴린다. 찾기 창에 글자를 치는 동안에는
	// 포커스가 그 입력 칸에 있어서, 결과가 선택되고 표시되는데도 화면은 제자리였다.

	/** 편집기를 600px 높이의 굴리는 창 안에 두고, 문단 하나를 20px 높이의 줄로 친다(jsdom에는 배치가 없다). */
	function inScroller(e: LiveEditor) {
		const scroller = document.createElement('div');
		scroller.style.overflowY = 'auto';
		document.body.append(scroller);
		scroller.append(e.root);
		Object.defineProperty(scroller, 'clientHeight', { value: 600 });
		Object.defineProperty(scroller, 'clientWidth', { value: 800 });
		vi.spyOn(e.view, 'coordsAtPos').mockImplementation((pos: number) => {
			const top = e.view.state.doc.resolve(pos).index(0) * 20 - scroller.scrollTop;
			return { top, bottom: top + 20, left: 100, right: 110 };
		});
		open.push({ root: scroller } as unknown as LiveEditor);
		return scroller;
	}

	test('typing a query in the find box brings the match on screen', async () => {
		const e = await edit('find-scroll', `${'filler line\n\n'.repeat(60)}needle here`);
		const scroller = inScroller(e);
		// 포커스는 찾기 창의 입력 칸에 있다.
		const input = document.createElement('input');
		document.body.append(input);
		input.focus();
		assert.ok(!e.view.hasFocus());

		const status = e.search({ text: 'needle', caseSensitive: false, wholeWord: false });
		assert.equal(status.active, 0);
		const at = e.view.state.selection.$from.index(0) * 20 - scroller.scrollTop;
		assert.ok(scroller.scrollTop > 0, 'the editor did not scroll to the match');
		assert.ok(at > 96 && at < 600 - 24, `the match landed at ${at}px, out of the visible part of the pane`);
		input.remove();
	});

	test('stepping to the next match scrolls to it, and a match already in view stays put', async () => {
		const e = await edit('find-scroll-step', `needle one\n\n${'filler line\n\n'.repeat(60)}needle two\n\nneedle three`);
		const scroller = inScroller(e);
		const query = { text: 'needle', caseSensitive: false, wholeWord: false };
		scroller.scrollTop = 0;
		e.search(query);
		const afterFirst = scroller.scrollTop;

		e.findNext();
		assert.ok(scroller.scrollTop > afterFirst, 'the next match is far down the document');
		const settled = scroller.scrollTop;
		// 바로 아래 줄의 결과는 이미 보인다: 읽던 자리를 옮기지 않는다.
		e.findNext();
		assert.equal(scroller.scrollTop, settled);
	});

	test('no match scrolls nothing', async () => {
		const e = await edit('find-scroll-none', `${'filler line\n\n'.repeat(60)}end`);
		const scroller = inScroller(e);
		scroller.scrollTop = 300;
		e.search({ text: 'absent', caseSensitive: false, wholeWord: false });
		e.endSearch();
		assert.equal(scroller.scrollTop, 300);
	});

	test('a match out of view is centred, and one inside the margins is left alone', () => {
		const margin = { before: 96, after: 24 };
		// 화면 아래에 있는 결과: 가운데로 온다.
		assert.equal(revealOffset({ start: 1000, end: 1020 }, 600, margin), 710);
		// 화면 위에 있는 결과.
		assert.equal(revealOffset({ start: -500, end: -480 }, 600, margin), -790);
		assert.equal(revealOffset({ start: 200, end: 220 }, 600, margin), 0);
		// 찾기 창 아래에 깔린 자리와 아래쪽 가장자리는 보이는 자리가 아니다.
		assert.notEqual(revealOffset({ start: 40, end: 60 }, 600, margin), 0);
		assert.notEqual(revealOffset({ start: 570, end: 590 }, 600, margin), 0);
	});
});

describe('replace', () => {
	const query = (text: string, options: { caseSensitive?: boolean; wholeWord?: boolean } = {}) =>
		({ text, caseSensitive: false, wholeWord: false, ...options });
	const selected = (e: LiveEditor) => e.view.state.doc.textBetween(e.view.state.selection.from, e.view.state.selection.to);

	test('replace swaps the match the selection is on and moves to the next one, past the inserted text', async () => {
		const e = await edit('replace-step', 'cat and cat\n\ncat');
		e.search(query('cat'));
		// "cats" 안에도 "cat"이 있다. 방금 넣은 글자를 다시 가리키면 같은 자리를 끝없이 바꾸게 된다.
		assert.deepEqual(e.replace('cats'), { count: 3, active: 1, truncated: false });
		assert.equal(e.source.text, 'cats and cat\n\ncat');
		assert.equal(e.view.state.selection.from, 10);
		assert.equal(selected(e), 'cat');
		e.replace('cats');
		e.replace('cats');
		assert.equal(e.source.text, 'cats and cats\n\ncats');
	});

	test('replace only moves to a match when the selection is not on one yet', async () => {
		const e = await edit('replace-first-look', 'one two one');
		e.search(query('one'));
		e.select(5);
		assert.equal(e.replace('1').active, 1);
		assert.equal(e.source.text, 'one two one');
		assert.equal(selected(e), 'one');
		e.replace('1');
		assert.equal(e.source.text, 'one two 1');
	});

	test('replacing keeps the formatting of the text it replaces, and an empty replacement deletes', async () => {
		const e = await edit('replace-marks', '**굵은** 글씨와 [굵은](https://example.com) 링크');
		e.search(query('굵은'));
		e.replace('진한');
		assert.equal(e.source.text, '**진한** 글씨와 [굵은](https://example.com) 링크');
		e.replace('');
		// 찾은 글자만 지우고 앞뒤 공백은 그대로 둔다.
		assert.equal(e.source.text, '**진한** 글씨와  링크');
	});

	test('replace all follows the find options, reports the count and undoes in one step', async () => {
		const e = await edit('replace-all', 'Word words WORD\n\nword');
		e.search(query('word', { wholeWord: true }));
		assert.equal(e.replaceAll('term'), 3);
		assert.equal(e.source.text, 'term words term\n\nterm');
		assert.equal(marked(e).length, 0);
		e.action('undo');
		assert.equal(e.source.text, 'Word words WORD\n\nword');
		e.search(query('word', { caseSensitive: true }));
		assert.equal(e.replaceAll('w'), 2);
		assert.equal(e.source.text, 'Word ws WORD\n\nw');
		assert.equal(e.replaceAll('x'), 0);
	});

	test('replace all leaves the caret beside the same text it was next to', async () => {
		const e = await edit('replace-all-caret', 'a b a c');
		e.search(query('a'));
		e.select(7);
		e.replaceAll('xyz');
		assert.equal(e.source.text, 'xyz b xyz c');
		assert.equal(e.view.state.doc.textBetween(e.view.state.selection.from, e.view.state.selection.from + 1), 'c');
	});

	// 찾기 표시는 MAX_FIND_MATCHES에서 멈추지만 모두 바꾸기는 문서 전체를 바꾼다. 강조를 그리면 jsdom에서
	// 몇 초가 걸리므로 편집기를 거치지 않고 트랜잭션을 직접 만든다.
	test('replace all is not capped at the number of matches find highlights', async () => {
		const e = await edit('replace-many', 'a '.repeat(MAX_FIND_MATCHES + 10).trim());
		const a = query('a');
		assert.equal(findRanges(e.view.state.doc, a).truncated, true);
		const result = replaceAllFind(e.view.state, a, 'b')!;
		assert.equal(result.count, MAX_FIND_MATCHES + 10);
		assert.equal(result.tr.doc.textContent, 'b '.repeat(MAX_FIND_MATCHES + 10).trim());
	});

	test('a read-only document is never changed by replace', async () => {
		const e = await edit('replace-read-only', 'cat');
		e.host = { ...e.host!, editable: () => false };
		e.search(query('cat'));
		e.replace('dog');
		assert.equal(e.replaceAll('dog'), 0);
		assert.equal(e.source.text, 'cat');
	});

	// 단축키 목록이 알리는 키가 실제로 바꾸기를 연다. macOS의 Ctrl+H는 글자 지우기라 그대로 둔다.
	test('the replace chords the shortcut list advertises open replace on each platform, and macOS keeps Ctrl+H', async () => {
		const e = await edit('replace-key', 'text');
		const row = SHORTCUTS.find(entry => entry.id === 'find-replace')!;
		const asked: string[] = [];
		let osType = 'windows';
		e.host = { ...e.host!, command: id => { asked.push(`${osType}:${id}`); }, platform: () => platformOf(osType) };
		const press = (init: KeyboardEventInit) => e.view.dom.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
		for (osType of ['windows', 'linux', 'macos']) {
			const mac = osType === 'macos';
			for (const chord of chordsFor(row, osType)) {
				const mods = chord.split('+');
				const key = mods.pop()!;
				const altKey = mods.includes('Alt');
				// macOS에서 Opt를 누른 채 F를 치면 key는 'ƒ'가 된다. 물리 키(code)로 읽어야 한다.
				press({ key: mac && altKey ? 'ƒ' : key.toLowerCase(), code: `Key${key}`, altKey,
					ctrlKey: !mac && mods.includes('Mod'), metaKey: mac && mods.includes('Mod'), shiftKey: mods.includes('Shift') });
			}
		}
		press({ key: 'h', code: 'KeyH', ctrlKey: true });
		assert.deepEqual(asked, ['windows:replace', 'linux:replace', 'macos:replace']);
	});
});

// VS Code의 '선택 영역에서 찾기'. 범위는 문서 위치로 기억하고 편집을 따라 옮긴다.
describe('find in selection', () => {
	const query = (text: string) => ({ text, caseSensitive: false, wholeWord: false });
	const TEXT = 'cat one\n\ncat two cat\n\ncat three';
	// 둘째 문단 "cat two cat"의 문서 위치.
	const FROM = 10;
	const TO = 21;
	const scoped = (e: LiveEditor) => Array.from(e.view.dom.querySelectorAll('.live-find-scope'), part => part.textContent).join('');

	test('only matches inside the selection count, and the range outlives the selection find moves', async () => {
		const e = await edit('scope', TEXT);
		e.select(FROM, TO);
		// 찾기 창을 열면 찾기가 선택을 첫 결과로 옮긴다. 그 뒤에 켜도 처음 고른 범위를 쓴다.
		assert.equal(e.search(query('cat')).count, 4);
		assert.deepEqual([e.view.state.selection.from, e.view.state.selection.to], [FROM, FROM + 3]);
		assert.deepEqual(e.searchInSelection(true), { count: 2, active: 0, truncated: false });
		assert.equal(scoped(e), 'cat two cat');
		// 범위 안에서만 돈다.
		assert.deepEqual([e.findNext().active, e.findNext().active, e.findNext(true).active], [1, 0, 1]);
		assert.ok(e.view.state.selection.from >= FROM && e.view.state.selection.to <= TO);
		// 찾을 말을 바꿔도 범위는 남는다.
		assert.equal(e.search(query('one')).count, 0);
		assert.equal(e.search(query('two')).count, 1);
		assert.equal(e.searchInSelection(false).count, 1);
		assert.equal(e.search(query('cat')).count, 4);
		assert.equal(scoped(e), '');
	});

	test('a match that only partly lies in the selection is left out', async () => {
		const e = await edit('scope-edge', TEXT);
		// "at two ca": 양 끝의 "cat"은 한 글자씩 범위 밖에 있다.
		e.select(FROM + 1, TO - 1);
		e.search(query('cat'));
		assert.equal(e.searchInSelection(true).count, 0);
		assert.equal(e.search(query('two')).count, 1);
	});

	test('replace all changes the selection only, and the range still covers the same text', async () => {
		const e = await edit('scope-replace-all', TEXT);
		e.select(FROM, TO);
		e.search(query('cat'));
		e.searchInSelection(true);
		assert.equal(e.replaceAll('lion'), 2);
		assert.equal(e.source.text, 'cat one\n\nlion two lion\n\ncat three');
		assert.equal(scoped(e), 'lion two lion');
		assert.equal(e.search(query('lion')).count, 2);
		assert.equal(e.search(query('cat')).count, 0);
		assert.equal(e.replaceAll('x'), 0);
		assert.equal(e.source.text, 'cat one\n\nlion two lion\n\ncat three');
	});

	test('replacing one match at a time stays inside the selection, edges included', async () => {
		const e = await edit('scope-replace', TEXT);
		e.select(FROM, TO);
		e.search(query('cat'));
		e.searchInSelection(true);
		e.replace('cats');
		e.replace('cats');
		assert.equal(e.source.text, 'cat one\n\ncats two cats\n\ncat three');
		// 범위 끝에 있던 결과를 바꾼 글자도 범위에 남는다.
		assert.equal(scoped(e), 'cats two cats');
	});

	test('the range follows edits, and goes away with the search or when the document is read again', async () => {
		const e = await edit('scope-edit', TEXT);
		e.select(FROM, TO);
		e.search(query('cat'));
		e.searchInSelection(true);
		e.view.dispatch(e.view.state.tr.insertText('cat ', FROM + 4));
		assert.equal(scoped(e), 'cat cat two cat');
		e.view.dispatch(e.view.state.tr.insertText('cat ', 1));
		assert.equal(e.search(query('cat')).count, 3);
		e.endSearch();
		assert.deepEqual([e.scopeStatus().scoped, scoped(e)], [false, '']);

		e.select(1, 4);
		e.search(query('cat'));
		assert.equal(e.searchInSelection(true).count, 1);
		e.load('cat again', false, '');
		assert.equal(e.scopeStatus().scoped, false);
		assert.equal(e.search(query('cat')).count, 1);
	});

	test('the host hears when there is a selection to search in and when the range is on', async () => {
		const e = await edit('scope-status', TEXT);
		const seen: string[] = [];
		e.host = { ...e.host!, scope: status => seen.push(`${status.scoped ? 'scoped' : 'whole'}/${status.available ? 'selection' : 'none'}`) };
		// 고른 것이 없으면 켜도 문서 전체에서 찾는다.
		e.search(query('cat'));
		assert.equal(e.searchInSelection(true).count, 4);
		assert.deepEqual(seen, []);
		e.select(FROM, TO);
		e.search(query('cat'));
		e.searchInSelection(true);
		// 다른 곳을 눌러 선택을 풀어도 켜 둔 범위는 남는다.
		e.select(1);
		e.endSearch();
		assert.deepEqual(seen, ['whole/selection', 'scoped/selection', 'scoped/none', 'whole/none']);
	});
});

// 상태 표시줄의 글자 수는 화면에 읽히는 글자를 센다. 원문 편집 창에서도 같은 수가 나와야 한다.
test('the character count reads the Markdown as text, the same in the live and source panes', async () => {
	const markdown = '---\ntitle: 머리말\n---\n\n# 제목\n\n**굵은** 글과 [링크](https://example.com) `코드`\n\n<div>html</div>\n';
	const live = await edit('count', markdown);
	const source = await openLiveEditor('count', 'source');
	const expected = countCharacters('제목굵은 글과 링크 코드');
	assert.deepEqual(countCharacters(live.plainText(markdown)), expected);
	assert.deepEqual(countCharacters(source.plainText(markdown)), expected);
});

// Notepad++의 Alt 선택(열 선택). jsdom은 글꼴을 잴 수 없어 고정폭 칸 수로 재므로, 한글은 두 칸이다.
describe('column selection', () => {
	function press(e: LiveEditor, key: string, init: KeyboardEventInit = {}) {
		const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
		e.view.dom.dispatchEvent(event);
		return event.defaultPrevented;
	}
	function extend(e: LiveEditor, key: string, times = 1) {
		for (let i = 0; i < times; i++) assert.ok(press(e, key, { altKey: true, shiftKey: true }));
	}
	function type(e: LiveEditor, text: string) {
		const { view } = e;
		const { from, to } = view.state.selection;
		assert.ok(view.someProp('handleTextInput', f => f(view, from, to, text, () => view.state.tr.insertText(text))));
	}
	/** 줄 번호(0부터)와 줄 안의 위치로 커서를 둔다. */
	function caret(e: LiveEditor, line: number, offset: number) {
		e.select(documentLines(e.view.state.doc)[line].from + offset);
	}
	function column(e: LiveEditor) {
		const { selection } = e.view.state;
		assert.ok(selection instanceof ColumnSelection);
		return selection;
	}

	test('Alt+Shift+arrows grow a rectangle from the caret and copy joins its rows with line breaks', async () => {
		const e = await edit('column-keys', 'abcd\nefgh\nij\nklmn', true);
		caret(e, 0, 1);
		extend(e, 'ArrowRight', 2);
		extend(e, 'ArrowDown', 3);
		assert.equal(column(e).ranges.length, 4);
		// 짧은 줄은 줄 끝까지만 고른다.
		assert.equal(e.selectedMarkdown(), 'bc\nfg\nj\nlm');
		assert.equal(e.view.dom.querySelectorAll('.column-selected').length, 4);
		assert.equal(e.view.dom.querySelectorAll('.column-caret').length, 4);
		extend(e, 'ArrowUp');
		extend(e, 'ArrowLeft');
		assert.equal(e.selectedMarkdown(), 'b\nf\nj');
		assert.ok(press(e, 'Escape'));
		assert.ok(e.view.state.selection instanceof TextSelection);
	});

	test('typing goes into every row and pads rows that end before the column with spaces', async () => {
		const e = await edit('column-type', 'abcd\ne\nfghi', true);
		caret(e, 0, 3);
		extend(e, 'ArrowDown', 2);
		type(e, 'X');
		type(e, 'Y');
		assert.equal(e.source.text, 'abcXYd\ne  XY\nfghXYi');
		assert.deepEqual(column(e).ranges.map(r => r.$from.pos - documentLines(e.view.state.doc)[0].from), [5, 12, 18]);
	});

	test('typing over a rectangle replaces only the chosen text in each row', async () => {
		const e = await edit('column-replace', 'a1b\na2b\na3b', true);
		caret(e, 0, 1);
		extend(e, 'ArrowRight');
		extend(e, 'ArrowDown', 2);
		type(e, '-');
		assert.equal(e.source.text, 'a-b\na-b\na-b');
	});

	test('Backspace and Delete remove one character per row without joining lines', async () => {
		const e = await edit('column-delete', 'abc\nd\nefg', true);
		caret(e, 0, 1);
		extend(e, 'ArrowDown', 2);
		assert.ok(press(e, 'Backspace'));
		assert.equal(e.source.text, 'bc\n\nfg');
		assert.ok(press(e, 'Backspace'));
		assert.equal(e.source.text, 'bc\n\nfg');
		assert.ok(press(e, 'Delete'));
		assert.equal(e.source.text, 'c\n\ng');
	});

	test('a column counts Hangul as two cells so it lines up with Latin text', async () => {
		const e = await edit('column-wide', '가나다\nabcdef', true);
		caret(e, 0, 1);
		extend(e, 'ArrowDown');
		extend(e, 'ArrowRight', 2);
		assert.equal(e.selectedMarkdown(), '나\ncd');
	});

	test('cut removes the rectangle and pasting the copied column at a caret puts one row on each line', async () => {
		const e = await edit('column-cut', 'a1b\na2b\na3b', true);
		caret(e, 0, 1);
		extend(e, 'ArrowRight');
		extend(e, 'ArrowDown', 2);
		const write = vi.spyOn(commands, 'clipboardWriteText').mockResolvedValue(null);
		await writeSelection(e, true);
		assert.deepEqual(write.mock.calls, [['1\n2\n3']]);
		assert.equal(e.source.text, 'ab\nab\nab');
		caret(e, 0, 2);
		e.insert('1\r\n2\r\n3');
		assert.equal(e.source.text, 'ab1\nab2\nab3');
		// 열에서 복사하지 않은 여러 줄 글은 평소처럼 붙인다.
		caret(e, 2, 3);
		e.insert('x\ny');
		assert.equal(e.source.text, 'ab1\nab2\nab3x\ny');
	});

	test('pasting into a column spreads lines over the rows, or repeats a single line in each', async () => {
		const e = await edit('column-paste', 'a\nb\nc', true);
		caret(e, 0, 1);
		extend(e, 'ArrowDown', 2);
		e.insert('1\n2\n3\n');
		assert.equal(e.source.text, 'a1\nb2\nc3');
		e.insert('!');
		assert.equal(e.source.text, 'a1!\nb2!\nc3!');
	});

	test('a column block pasted past the last line adds lines to the source', async () => {
		const e = await edit('column-grow', 'ab\ncd', true);
		caret(e, 0, 0);
		extend(e, 'ArrowDown');
		extend(e, 'ArrowRight');
		vi.spyOn(commands, 'clipboardWriteText').mockResolvedValue(null);
		await writeSelection(e, false);
		caret(e, 1, 2);
		e.insert('a\nc');
		assert.equal(e.source.text, 'ab\ncda\n  c');
	});

	test('IME text composed on the caret row is repeated on the other rows when composition ends', async () => {
		const e = await edit('column-ime', 'ab\ncd\ne', true);
		caret(e, 0, 1);
		extend(e, 'ArrowDown', 2);
		press(e, 'Process', { keyCode: 229 });
		// 조합은 커서 하나에서 한다.
		assert.ok(e.view.state.selection instanceof TextSelection);
		assert.equal(e.source.text, 'ab\ncd\ne');
		e.view.dispatch(e.view.state.tr.insertText('한'));
		assert.equal(e.source.text, 'ab\ncd\ne한');
		await new Promise(resolve => setTimeout(resolve, 0));
		assert.equal(e.source.text, 'a한b\nc한d\ne한');
		assert.equal(column(e).ranges.length, 3);
		type(e, '!');
		assert.equal(e.source.text, 'a한!b\nc한!d\ne한!');
	});

	test('rows in the live editor are its paragraphs and code lines', async () => {
		const e = await edit('column-live', 'one\n\ntwo\n\n```\nthree\nfour\n```');
		caret(e, 0, 0);
		extend(e, 'ArrowDown', 3);
		type(e, 'x ');
		assert.equal(e.source.text, 'x one\n\nx two\n\n```\nx three\nx four\n```');
	});

	test('Alt+drag selects a rectangle and a plain Alt+click leaves an ordinary caret', async () => {
		const e = await edit('column-mouse', 'abcd\nefgh\nijkl', true);
		const lines = documentLines(e.view.state.doc);
		// jsdom에는 배치가 없다. 줄 하나를 10px로 두고 가로 위치는 칸 수로 쓴다.
		vi.spyOn(e.view.dom, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 1000));
		vi.spyOn(e.view, 'posAtCoords').mockImplementation(({ top }) => ({ pos: lines[Math.max(0, Math.min(2, Math.floor(top / 10)))].from, inside: -1, affinity: 0 }));
		const mouse = (type: string, x: number, y: number, target: EventTarget = e.view.dom) =>
			target.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, altKey: true, button: 0, bubbles: true, cancelable: true }));
		mouse('mousedown', 1, 5);
		mouse('mousemove', 3, 25, window);
		mouse('mouseup', 3, 25, window);
		assert.equal(e.selectedMarkdown(), 'bc\nfg\njk');
		mouse('mousedown', 2, 15);
		mouse('mouseup', 2, 15, window);
		assert.ok(e.view.state.selection instanceof TextSelection);
		assert.equal(e.view.state.selection.head, lines[1].from + 2);
	});

	// 커서마다 CSS 애니메이션을 두었을 때는 입력으로 다시 그린 줄과 그대로 둔 줄의 깜빡임 박자가 어긋났다.
	test('every row caret blinks together and stays lit right after typing', async () => {
		const e = await edit('column-blink', 'abc\ndef\nghi', true);
		// 포커스를 흉내 내면 ProseMirror가 jsdom에 없는 배치를 재므로, 타이머를 돌리는 동안에만 포커스가 있다고 답한다.
		let focused = false;
		vi.spyOn(e.view, 'hasFocus').mockImplementation(() => focused);
		const wait = (ms: number, focus = true) => {
			focused = focus;
			vi.advanceTimersByTime(ms);
			focused = false;
		};
		vi.useFakeTimers();
		try {
			const lit = () => Array.from(e.view.dom.querySelectorAll<HTMLElement>('.column-caret'), c => c.style.visibility !== 'hidden');
			caret(e, 0, 1);
			extend(e, 'ArrowDown', 2);
			assert.deepEqual(lit(), [true, true, true]);
			wait(CARET_BLINK_MS);
			assert.deepEqual(lit(), [false, false, false]);
			type(e, 'x');
			assert.deepEqual(lit(), [true, true, true]);
			wait(CARET_BLINK_MS - 1);
			assert.deepEqual(lit(), [true, true, true]);
			wait(1);
			assert.deepEqual(lit(), [false, false, false]);
			wait(CARET_BLINK_MS);
			assert.deepEqual(lit(), [true, true, true]);
			// 포커스가 없으면 깜빡이지 않고 켜 둔다.
			wait(CARET_BLINK_MS * 3, false);
			assert.deepEqual(lit(), [true, true, true]);
		} finally {
			vi.useRealTimers();
		}
	});

	test('a read-only document can be column-selected and copied but not changed', async () => {
		const e = await edit('column-readonly', 'ab\ncd', true);
		e.host!.editable = () => false;
		caret(e, 0, 0);
		extend(e, 'ArrowDown');
		extend(e, 'ArrowRight');
		type(e, 'x');
		press(e, 'Backspace');
		e.insert('y');
		assert.equal(e.source.text, 'ab\ncd');
		assert.equal(e.selectedMarkdown(), 'a\nc');
	});
});

// 대소문자 변환. Notepad++의 대문자·소문자·단어 첫 글자·문장 첫 글자·반전과 같다.
describe('text case', () => {
	test('each mode converts the text the way its name says', () => {
		const text = "hello WORLD. it's 3 o'clock! 한글 straße";
		assert.deepEqual(convertCase([text], 'upper'), ["HELLO WORLD. IT'S 3 O'CLOCK! 한글 STRASSE"]);
		assert.deepEqual(convertCase([text], 'lower'), ["hello world. it's 3 o'clock! 한글 straße"]);
		assert.deepEqual(convertCase([text], 'title'), ["Hello World. It's 3 O'clock! 한글 Straße"]);
		assert.deepEqual(convertCase([text], 'sentence'), ["Hello world. It's 3 o'clock! 한글 straße"]);
		assert.deepEqual(convertCase([text], 'invert'), ["HELLO world. IT'S 3 O'CLOCK! 한글 STRASSE"]);
		// 줄이 바뀌면 새 문장이다.
		assert.deepEqual(convertCase(['first LINE\nsecond line'], 'sentence'), ['First line\nSecond line']);
	});

	test('words and sentences continue across pieces, so formatting boundaries do not restart them', () => {
		assert.deepEqual(convertCase(['he', 'LLO wo', 'rld'], 'title'), ['He', 'llo Wo', 'rld']);
		assert.deepEqual(convertCase(['ONE. ', 'TWO'], 'sentence'), ['One. ', 'Two']);
	});

	test('the live editor converts the selection and keeps its formatting and selection', async () => {
		const e = await edit('case-live', '**hello** world\n\nsecond PARAGRAPH');
		e.action('selectAll');
		e.action('case-title');
		assert.equal(e.source.text, '**Hello** World\n\nSecond Paragraph');
		e.action('case-sentence');
		assert.equal(e.source.text, '**Hello** world\n\nSecond paragraph');
		const { from, to } = e.view.state.selection;
		assert.equal(e.view.state.doc.textBetween(from, to, '\n'), 'Hello world\nSecond paragraph');
		e.view.dispatch(e.view.state.tr.setSelection(TextSelection.create(e.view.state.doc, 1, 3)));
		e.action('case-invert');
		assert.equal(e.source.text, '**hEllo** world\n\nSecond paragraph');
	});

	test('Ctrl+Shift+U and Ctrl+Shift+L convert the selection in the source editor too', async () => {
		const e = await edit('case-keys', 'Mixed Case text', true);
		e.select(1, 6);
		const press = (key: string, keyCode: number) => {
			const event = new KeyboardEvent('keydown', { key, keyCode, ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true });
			e.view.dom.dispatchEvent(event);
			assert.ok(event.defaultPrevented);
		};
		press('U', 85);
		assert.equal(e.source.text, 'MIXED Case text');
		e.select(7, 16);
		press('L', 76);
		assert.equal(e.source.text, 'MIXED case text');
		// 한 번의 실행 취소로 한 번의 변환이 되돌아간다.
		e.action('undo');
		assert.equal(e.source.text, 'MIXED Case text');
	});

	test('a column selection converts each row on its own', async () => {
		const e = await edit('case-column', 'ab cd\nef gh', true);
		const lines = documentLines(e.view.state.doc);
		e.view.dispatch(e.view.state.tr.setSelection(columnSelection(e.view.state.doc, cellMetrics, { line: 0, x: 0 }, { line: 1, x: 4 })));
		e.action('case-sentence');
		assert.equal(e.source.text, 'Ab cd\nEf gh');
		e.action('case-upper');
		assert.equal(e.source.text, 'AB Cd\nEF Gh');
		assert.ok(lines.length === 2);
	});

	test('nothing changes without a selection or in a read-only document', async () => {
		const e = await edit('case-none', 'keep me');
		e.select(2);
		e.action('case-upper');
		assert.equal(e.source.text, 'keep me');
		e.host!.editable = () => false;
		e.action('selectAll');
		e.action('case-upper');
		assert.equal(e.source.text, 'keep me');
	});
});

// 할 일 체크박스를 끌어서 여러 개를 한 번에 바꾼다. 끌기 자체는 tasks.spec.ts에서 본다.
describe('task checkbox drag', () => {
	function boxesOf(e: LiveEditor) {
		const boxes = Array.from(e.view.dom.querySelectorAll<HTMLInputElement>('li.live-task > input'));
		// jsdom에는 배치가 없다. i번째 상자의 세로 가운데를 i*20+10에 둔다.
		boxes.forEach((box, i) => vi.spyOn(box, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, i * 20, 16, 16)));
		return boxes;
	}
	const mouse = (type: string, y: number, target: EventTarget = window) =>
		target.dispatchEvent(new MouseEvent(type, { clientX: 5, clientY: y, button: 0, bubbles: true, cancelable: true }));

	test('dragging down a task list checks every box on the way and undoes in one step', async () => {
		const e = await edit('task-drag', '* [ ] one\n* [ ] two\n* [x] three\n* [ ] four');
		const boxes = boxesOf(e);
		mouse('mousedown', 10, boxes[0]);
		mouse('mousemove', 50);
		mouse('mouseup', 50);
		assert.equal(e.source.text, '* [x] one\n* [x] two\n* [x] three\n* [ ] four');
		e.action('undo');
		assert.equal(e.source.text, '* [ ] one\n* [ ] two\n* [x] three\n* [ ] four');
	});

	test('a read-only document keeps its boxes', async () => {
		const e = await edit('task-drag-readonly', '* [ ] one\n* [ ] two');
		e.host!.editable = () => false;
		const boxes = boxesOf(e);
		mouse('mousedown', 10, boxes[0]);
		mouse('mousemove', 30);
		mouse('mouseup', 30);
		assert.equal(e.source.text, '* [ ] one\n* [ ] two');
		assert.deepEqual(boxes.map(box => box.checked), [false, false]);
	});
});
