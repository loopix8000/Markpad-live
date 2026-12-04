<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { getEditorToolbarTools } from '../utils/editorToolbar.js';
	import { editorReadingPosition } from '../utils/editorPosition.js';
	import { clipboardMarkdown, embedFile, writeSelection } from '../live/clipboard.js';
	import type { LiveEditor } from '../live/editor.js';
	import { isReplaceKey, MAX_FIND_MATCHES, type FindScopeStatus, type FindStatus } from '../live/find.js';
	import { settings, wheelZoomFactor } from '../stores/settings.svelte.js';
	import { tabManager, type TabView } from '../stores/tabs.svelte.js';
	import { fontFamilyValue } from '../utils/fontFamily.js';
	import { platformOf } from '../utils/platform.js';
	import { modifierFor, shortcutLabel } from '../utils/shortcuts.js';
	import { t } from '../utils/i18n.js';
	import { asBufferLine, editorTopLineForTabAnchor, lineCoordinates, type BufferLine } from '../utils/lineCoordinates.js';
	import type { ScrollSyncPosition } from '../utils/scrollSync.js';
	import { countCharacters, countWords, type CharacterCount } from '../utils/wordCount.js';
	import { fly } from 'svelte/transition';
	import Modal from './Modal.svelte';
	import '@milkdown/kit/prose/view/style/prosemirror.css';
	import '@milkdown/kit/prose/tables/style/tables.css';

	let { tabId, view = 'left', value, language, sourceMode = false, focusOnMount = true, onswitchmode, readOnly, zoomLevel, sharedCursor, onscrollsync, oncursor, onerror } = $props<{
		tabId: string;
		/** 분할 보기의 어느 쪽 창에 놓였는지. 편집기는 이 보기에서 고른 탭일 때만 편집을 받는다. */
		view?: TabView;
		value: string; language: string; sourceMode?: boolean; focusOnMount?: boolean; onswitchmode?: () => void; readOnly: boolean; zoomLevel: number;
		sharedCursor: { line: number; column: number } | null;
		onscrollsync: (position: ScrollSyncPosition) => void;
		oncursor: (line: BufferLine, column: number) => void;
		onerror: (message: string) => void;
	}>();
	let host: HTMLDivElement;
	let pane: HTMLDivElement;
	let live = $state.raw<LiveEditor>();
	let cursor = $state({ line: 1, column: 1 });
	let words = $state(0);
	let characters = $state<CharacterCount>({ total: 0, withoutSpaces: 0 });
	let failed = $state(false);
	let dialog = $state<'link' | 'image' | null>(null);
	let address = $state('');
	let palette = $state(false);
	let filter = $state('');
	const actions = $derived(getEditorToolbarTools(settings.editorToolbarOrder).filter(tool =>
		t(tool.labelKey, settings.language).toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase())));
	let findOpen = $state(false);
	let query = $state('');
	let caseSensitive = $state(false);
	let wholeWord = $state(false);
	let found = $state<FindStatus>({ count: 0, active: -1, truncated: false });
	let searchInput = $state<HTMLInputElement>();
	let replaceOpen = $state(false);
	let replacement = $state('');
	let replaceInput = $state<HTMLInputElement>();
	// 모두 바꾸기 뒤에 바꾼 개수를 잠시 보여준다. 다시 찾거나 옮기면 지운다.
	let replacedCount = $state<number | null>(null);
	// 선택 영역에서 찾기: 범위가 켜져 있는지, 범위로 삼을 선택이 있는지.
	let scope = $state<FindScopeStatus>({ scoped: false, available: false });
	const platform = $derived(platformOf(settings.osType));
	const replaceChord = $derived(shortcutLabel('find-replace', modifierFor(settings.osType)));
	const findLabel = $derived(replacedCount !== null ? t('find.replacedCount', settings.language).replace('{{count}}', String(replacedCount))
		: !query ? '' : found.count === 0 ? t('find.noMatches', settings.language)
		: t('find.matchCount', settings.language).replace('{{current}}', String(found.active + 1))
			.replace('{{total}}', found.truncated ? `${MAX_FIND_MATCHES}+` : String(found.count)));
	let drag = $state<{ x: number; y: number; height: number } | null>(null);
	let lastEditable: boolean | undefined;
	let pending: (() => void) | undefined;
	// 활성 탭이 아니라 이 편집기의 탭이다: 분할 보기에서는 포커스가 없는 창에도 편집기가 떠 있다.
	const tab = $derived(tabManager.tabs.find(item => item.id === tabId));
	const path = $derived(tab?.path ?? '');
	const shown = () => tabManager.activeIdIn(view) === tabId;
	const writable = () => !readOnly && shown();
	function sync(instance: LiveEditor) {
		instance.load(value, sourceMode || language !== 'markdown', path);
		if (lastEditable !== writable()) {
			lastEditable = writable();
			instance.view.setProps({ editable: writable });
		}
	}
	onMount(() => {
		let current = true;
		const id = tabId;
		const wheel = (e: WheelEvent) => {
			if (!e.ctrlKey && !e.metaKey) return;
			e.preventDefault();
			settings.zoomBy(wheelZoomFactor(e.deltaY));
		};
		pane.addEventListener('wheel', wheel, { passive: false });
		import('../live/editor.js').then(module => current ? module.openLiveEditor(id, sourceMode ? 'source' : 'live', view) : undefined).then(instance => {
			if (!instance || !current || !shown()) return;
			host.append(instance.root);
			instance.host = {
				editable: writable, path: () => path,
				changed: text => { if (writable() && tab?.rawContent !== text) tabManager.updateTabRawContent(id, text); },
				cursor: (line, column) => {
					cursor = { line, column };
					oncursor(asBufferLine(line), column);
					if (settings.typewriterMode && instance.view.hasFocus() && !instance.view.composing) {
						const caret = instance.view.coordsAtPos(instance.view.state.selection.head);
						pane.scrollTop += caret.top - pane.getBoundingClientRect().top - pane.clientHeight / 2;
					}
				},
				command: runEditorAction,
				found: status => { found = status; },
				scope: status => { scope = status; },
				platform: () => platform,
			};
			const restored = !!instance.source && instance.source.text === value;
			sync(instance);
			live = instance;
			instance.view.dom.setAttribute('aria-label', t(sourceMode ? 'menu.sourceEditor' : 'menu.liveEditor', settings.language));
			if (focusOnMount) instance.view.focus();
			if (restored) pane.scrollTop = instance.scroll;
			else if (sharedCursor) setCursor(sharedCursor.line, sharedCursor.column);
			else if (tab && tab.anchorLine > 0) {
				const line = editorTopLineForTabAnchor(lineCoordinates(instance.source.text), tab.anchorLine);
				syncScrollToPosition({section: 'body', line, ratio: tab.scrollPercentage ?? 0});
			} else pane.scrollTop = (tab?.scrollPercentage ?? 0) * (pane.scrollHeight - pane.clientHeight);
			pending?.();
			if (instance.view.hasFocus()) instance.reportCursor();
		}).catch(reason => { if (current) { failed = true; onerror(String(reason)); } });
		return () => {
			current = false;
			pane.removeEventListener('wheel',wheel);
			if (live) {
				if (live.view.hasFocus()) flushPositionTo(id);
				live.scroll = pane.scrollTop;
				// 편집기는 탭에 남아 다시 쓰이므로 검색창과 함께 강조도 지운다.
				live.endSearch();
				live.host = undefined;
				live.root.remove();
			}
		};
	});
	$effect(() => {
		const instance = live;
		void [value, language, readOnly, path, sourceMode];
		if (instance) untrack(() => sync(instance));
	});
	// 맞춤법 검사는 설정을 따른다. ProseMirror의 attributes 속성에 두지 않아 덮어쓰이지 않는다.
	$effect(() => {
		live?.view.dom.setAttribute('spellcheck', String(settings.spellcheck));
	});
	$effect(() => {
		const source = value;
		const instance = live;
		const countingWords = settings.wordCount;
		const countingCharacters = settings.characterCount;
		if (!settings.statusBar || (!countingWords && !countingCharacters)) return;
		const markdown = language === 'markdown';
		const timer = setTimeout(() => {
			if (countingWords) words = countWords(source);
			if (!countingCharacters) return;
			let text = source;
			// Markdown은 표시 기호를 빼고 센다. 해석에 실패하면 원문 그대로 센다.
			if (markdown && instance) {
				try { text = instance.plainText(source); } catch { /* 원문을 센다. */ }
			}
			characters = countCharacters(text);
		}, 250);
		return () => clearTimeout(timer);
	});

	export function scrollSyncPosition(): ScrollSyncPosition | null {
		if (!live) return null;
		const rect = pane.getBoundingClientRect();
		const pos = live.view.posAtCoords({ left: rect.left + rect.width / 2, top: rect.top + 2 })?.pos;
		const index = pos == null ? 0 : live.view.state.doc.resolve(pos).index(0);
		const line = sourceMode && pos != null
			? asBufferLine(1 + (live.view.state.doc.textBetween(0, pos).match(/\n/g)?.length ?? 0))
			: asBufferLine(live.source.lines[index] ?? 1);
		const ratio = pane.scrollTop / Math.max(1,pane.scrollHeight - pane.clientHeight);
		return { section: line <= lineCoordinates(live.source.text).frontMatterLines ? 'frontmatter' : 'body', ratio, line };
	}
	let following = false;
	export function syncScrollToPosition(position: ScrollSyncPosition, options?: {cursorIntoView?: boolean}) {
		if (!live) { pending = () => syncScrollToPosition(position, options); return; }
		following = true;
		if (position.line) {
			const pos = live.position(Math.floor(position.line));
			const rect = live.view.coordsAtPos(pos);
			pane.scrollTop += rect.top - pane.getBoundingClientRect().top;
			if (options?.cursorIntoView) live.select(pos);
		} else pane.scrollTop = position.ratio * (pane.scrollHeight - pane.clientHeight);
		requestAnimationFrame(() => { following = false; });
	}
	export function focus() { live?.view.focus(); }
	export function setCursor(line: number, column: number) {
		if (!live) { pending = () => setCursor(line,column); return; }
		live.select(live.position(line,column));
	}
	export function revealSourceRange(from: number, to: number) {
		if (!live) { pending = () => revealSourceRange(from,to); return; }
		live.select(live.position(from),live.position(to,Number.MAX_SAFE_INTEGER));
		live.view.focus();
	}
	export function revealHeader(line: BufferLine | null, text: string) {
		if (!live) { pending = () => revealHeader(line,text); return; }
		if (line != null) setCursor(line,1);
		else live.view.state.doc.forEach((n,p) => { if (n.type.name === 'heading' && n.textContent === text) live?.select(p + 1); });
	}
	export function flushPositionTo(id: string) {
		if (id !== tabId || !live) return;
		const position = scrollSyncPosition();
		if (!position) return;
		const reading = editorReadingPosition({ scrollTop: pane.scrollTop, contentHeight: pane.scrollHeight,
			viewportHeight: pane.clientHeight, topLine: position.line ?? null, text: live.source.text });
		if (reading.scrollPercentage != null) tabManager.updateTabScrollPercentage(id,reading.scrollPercentage);
		if (reading.anchorLine != null) tabManager.updateTabAnchorLine(id,reading.anchorLine);
	}
	export function updateDragCaret(x: number, y: number) {
		if (!live || !writable()) return;
		const hit = live.view.posAtCoords({left:x,top:y});
		if (!hit) { hideDragCaret(); return; }
		const r = live.view.coordsAtPos(hit.pos);
		drag = { x:r.left, y:r.top, height:r.bottom-r.top };
	}
	export function hideDragCaret() { drag = null; }

	export async function handleDroppedFile(file: string, x: number, y: number) {
		const instance = live;
		if (!instance || !writable()) return;
		const hit = instance.view.posAtCoords({left:x,top:y});
		if (hit) instance.select(hit.pos);
		const state = instance.view.state;
		try {
			const embed = await embedFile(file,path,settings.imageDirectory);
			if (instance.host && writable() && state === instance.view.state) instance.insert(embed);
		} catch (reason) { onerror(String(reason)); }
	}

	export async function pasteFromClipboard() {
		const instance = live;
		if (!instance || !writable()) return;
		const state = instance.view.state;
		const dest = path;
		try {
			const text = await clipboardMarkdown(dest,settings.imageDirectory,settings.macosImageScaling);
			if (!text || !instance.host || !writable() || state !== instance.view.state) return;
			instance.view.focus();
			if (!sourceMode && language === 'markdown' && !state.selection.empty && state.selection.ranges.length === 1 && /^https?:\/\/\S+$/i.test(text) && !state.selection.$from.parent.type.spec.code)
				instance.view.dispatch(state.tr.addMark(state.selection.from,state.selection.to,state.schema.marks.link.create({href:text})));
			else instance.insert(text);
		} catch (reason) { onerror(String(reason)); }
	}
	export async function copyToClipboard() {
		if (live) try { await writeSelection(live,false); } catch (reason) { onerror(String(reason)); }
	}
	export async function cutToClipboard() {
		if (live && writable()) try { await writeSelection(live,true); } catch (reason) { onerror(String(reason)); }
	}
	export function undo() { runEditorAction('undo'); }
	export function redo() { runEditorAction('redo'); }
	export function selectAll() { runEditorAction('selectAll'); }
	export async function triggerFind(withReplace = false) {
		// 한 줄 안에서 고른 글자가 있으면 그 글자를 찾는다. 브라우저와 VS Code의 Ctrl+F와 같다.
		const selection = live?.view.state.selection;
		if (live && selection && !selection.empty && selection.$from.sameParent(selection.$to)) {
			const text = live.view.state.doc.textBetween(selection.from, selection.to);
			if (text.trim() && !/[\r\n]/.test(text) && text.length <= 200) query = text;
		}
		findOpen = true;
		if (withReplace && writable()) replaceOpen = true;
		if (live) scope = live.scopeStatus();
		search();
		await tick();
		// 바꾸기로 열었고 찾을 말이 이미 있으면 바로 바꿀 말을 쓸 수 있게 한다.
		const target = withReplace && replaceOpen && query ? replaceInput : searchInput;
		target?.focus();
		target?.select();
	}
	function search() {
		replacedCount = null;
		if (live) found = live.search({ text: query, caseSensitive, wholeWord });
	}
	function step(back = false) {
		replacedCount = null;
		if (live) found = live.findNext(back);
	}
	function replaceOne() {
		replacedCount = null;
		if (live && writable()) found = live.replace(replacement);
	}
	function replaceEvery() {
		if (!live || !writable()) return;
		replacedCount = live.replaceAll(replacement);
	}
	function toggleScope() {
		if (!live) return;
		replacedCount = null;
		found = live.searchInSelection(!scope.scoped);
		scope = live.scopeStatus();
	}
	async function toggleReplace() {
		replaceOpen = !replaceOpen;
		await tick();
		(replaceOpen ? replaceInput : searchInput)?.focus();
	}
	function closeFind() {
		findOpen = false;
		replacedCount = null;
		live?.endSearch();
		live?.view.focus();
	}
	function findKeydown(e: KeyboardEvent) {
		if (e.isComposing) return;
		const inReplace = e.target === replaceInput;
		if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
		else if (isReplaceKey(e, platform)) { e.preventDefault(); void triggerFind(true); }
		// 바꿀 말 칸에서 Enter는 하나 바꾸기, Ctrl+Alt+Enter(macOS는 Cmd+Opt+Enter)는 모두 바꾸기. VS Code와 같다.
		else if (inReplace && e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.altKey) { e.preventDefault(); replaceEvery(); }
		else if (inReplace && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); replaceOne(); }
		else if (e.key === 'Enter' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'g')) { e.preventDefault(); step(e.shiftKey); }
	}
	export function runEditorAction(id: string, payload?: {rows?:number; cols?:number}) {
		if (!live) return;
		if (id === 'switch-editor') { onswitchmode?.(); return; }
		if (id === 'command-palette' && sourceMode) return;
		if (id === 'command-palette') { filter = ''; palette = true; return; }
		if (id === 'find') { void triggerFind(); return; }
		if (id === 'replace') { void triggerFind(true); return; }
		if (id === 'copy') { void copyToClipboard(); return; }
		if (id === 'cut') { void cutToClipboard(); return; }
		if (id === 'paste') { void pasteFromClipboard(); return; }
		live.view.focus();
		if ((id === 'fmt-link' || id === 'fmt-image') && writable()) {
			const {selection} = live.view.state;
			const image = selection.$from.nodeAfter;
			address = id === 'fmt-image' && image?.type.name === 'image' ? image.attrs.src :
				selection.$from.marks().find(m => m.type.name === 'link')?.attrs.href ?? '';
			dialog = id === 'fmt-image' ? 'image' : 'link';
			return;
		}
		live.action(id,payload?.rows,payload?.cols);
	}
	function applyAddress() {
		if (!live || !writable()) return;
		const { state, dispatch } = live.view;
		const {from,to,$from: start} = state.selection;
		const url = address.trim();
		const tr = state.tr;
		if (dialog === 'image') {
			const image = start.nodeAfter;
			if (url && image?.type.name === 'image') tr.setNodeAttribute(from,'src',url);
			else if (url) tr.replaceSelectionWith(state.schema.nodes.image.create({src:url,alt:state.doc.textBetween(from,to)}));
		} else {
			const mark = state.schema.marks.link;
			let a = from, b = to;
			const current = mark.isInSet(start.marks()) ?? mark.isInSet(start.nodeAfter?.marks ?? []);
			if (a === b && current) {
				while (a > start.start() && current.isInSet(state.doc.resolve(a).nodeBefore?.marks ?? [])) a--;
				while (b < start.end() && current.isInSet(state.doc.resolve(b).nodeAfter?.marks ?? [])) b++;
			}
			if (a === b && url) { tr.insertText(url,a); b += url.length; }
			tr.removeMark(a,b,mark);
			if (url) tr.addMark(a,b,mark.create({href:url}));
		}
		dispatch(tr.scrollIntoView());
		dialog = null;
		live.view.focus();
	}
</script>

{#if findOpen}
	<!-- 본문 위에 떠 있는 찾기 창. 높이가 0인 기준점에 붙여 본문을 밀어내지 않는다. -->
	<div class="live-find-anchor">
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<div class="live-find" role="search" onkeydown={findKeydown} transition:fly={{ y: -6, duration: 120 }}>
			{#if writable()}
				<!-- 바꾸기 줄을 여닫는다. 두 줄 높이에 걸쳐 왼쪽에 서고, 열려 있으면 화살표가 아래를 향한다. -->
				<button type="button" class="live-find-expand" class:open={replaceOpen} aria-expanded={replaceOpen}
					title="{t('find.toggleReplace',settings.language)} ({replaceChord})" aria-label={t('find.toggleReplace',settings.language)}
					onclick={toggleReplace}>
					<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
				</button>
			{/if}
			<div class="live-find-rows">
			<div class="live-find-row">
				<div class="live-find-field">
					<svg class="live-find-glyph" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></svg>
					<input bind:this={searchInput} bind:value={query} oninput={search} spellcheck="false" autocomplete="off"
						aria-label={t('find.placeholder',settings.language)} placeholder={t('find.placeholder',settings.language)} />
					<span class="live-find-count" class:missed={!!query && found.count === 0 && replacedCount === null} role="status">{findLabel}</span>
					<button type="button" class="live-find-option" class:active={caseSensitive} aria-pressed={caseSensitive}
						title={t('find.caseSensitive',settings.language)} aria-label={t('find.caseSensitive',settings.language)}
						onclick={() => { caseSensitive = !caseSensitive; search(); }}>Aa</button>
					<button type="button" class="live-find-option whole-word" class:active={wholeWord} aria-pressed={wholeWord}
						title={t('find.wholeWord',settings.language)} aria-label={t('find.wholeWord',settings.language)}
						onclick={() => { wholeWord = !wholeWord; search(); }}>ab</button>
				</div>
				<button type="button" class="live-find-button" disabled={found.count === 0} title={t('find.previous',settings.language)} aria-label={t('find.previous',settings.language)} onclick={() => step(true)}>
					<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 7-7 7 7" /><path d="M12 19V5" /></svg>
				</button>
				<button type="button" class="live-find-button" disabled={found.count === 0} title={t('find.next',settings.language)} aria-label={t('find.next',settings.language)} onclick={() => step()}>
					<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14" /><path d="m19 12-7 7-7-7" /></svg>
				</button>
				<!-- 고른 범위가 없으면 켤 수 없다. 켜진 뒤에는 선택이 결과로 옮겨 가도 끌 수 있어야 한다. -->
				<button type="button" class="live-find-button" class:active={scope.scoped} aria-pressed={scope.scoped} disabled={!scope.scoped && !scope.available}
					title={t('find.inSelection',settings.language)} aria-label={t('find.inSelection',settings.language)} onclick={toggleScope}>
					<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16" /><path d="M4 12h16" /><path d="M4 18h9" /></svg>
				</button>
				<button type="button" class="live-find-button" title={t('find.close',settings.language)} aria-label={t('find.close',settings.language)} onclick={closeFind}>
					<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18" /><path d="m6 6 12 12" /></svg>
				</button>
			</div>
			{#if replaceOpen && writable()}
				<div class="live-find-row">
					<div class="live-find-field">
						<input bind:this={replaceInput} bind:value={replacement} spellcheck="false" autocomplete="off"
							aria-label={t('find.replacePlaceholder',settings.language)} placeholder={t('find.replacePlaceholder',settings.language)} />
					</div>
					<button type="button" class="live-find-button" disabled={found.count === 0} title={t('find.replace',settings.language)} aria-label={t('find.replace',settings.language)} onclick={replaceOne}>
						<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4a2 2 0 0 1 2-2" /><path d="M16 10a2 2 0 0 1-2-2" /><path d="M20 2a2 2 0 0 1 2 2" /><path d="M22 8a2 2 0 0 1-2 2" /><path d="m3 7 3 3 3-3" /><path d="M6 10V5a3 3 0 0 1 3-3h1" /><rect x="2" y="14" width="8" height="8" rx="2" /></svg>
					</button>
					<button type="button" class="live-find-button" disabled={found.count === 0} title={t('find.replaceAll',settings.language)} aria-label={t('find.replaceAll',settings.language)} onclick={replaceEvery}>
						<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2" /><path d="M14 4a2 2 0 0 1 2-2" /><path d="M16 10a2 2 0 0 1-2-2" /><path d="M20 14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2" /><path d="M20 2a2 2 0 0 1 2 2" /><path d="M22 8a2 2 0 0 1-2 2" /><path d="m3 7 3 3 3-3" /><path d="M6 10V5a3 3 0 0 1 3-3h1" /><rect x="2" y="14" width="8" height="8" rx="2" /></svg>
					</button>
				</div>
			{/if}
			</div>
		</div>
	</div>
{/if}
<div class="live-scroll" bind:this={pane} onscroll={() => { const p = scrollSyncPosition(); if (p && !following) onscrollsync(p); }}>
	<div class="live-body" class:markdown-body={!sourceMode} class:source-body={sourceMode} class:focused={settings.focusMode} class:nowrap={settings.wordWrap === 'off'} bind:this={host}
		style:--live-font={fontFamilyValue(settings.editorFont, sourceMode ? 'monospace' : 'sans-serif')}
		style:--live-size={settings.editorFontSize * zoomLevel / 100 + 'px'}></div>
	{#if failed}<pre>{value}</pre>{/if}
</div>
{#if drag}<div class="drop-caret" style:left={drag.x+'px'} style:top={drag.y+'px'} style:height={drag.height+'px'}></div>{/if}

{#if settings.statusBar}
	<div class="live-status">
		<span>{t('editor.status.lineCol',settings.language).replace('{{line}}',String(cursor.line)).replace('{{col}}',String(cursor.column))}</span>
		{#if settings.wordCount}<span>{t('editor.status.words',settings.language).replace('{{count}}',String(words))}</span>{/if}
		{#if settings.characterCount}<span>{t('editor.status.characters',settings.language).replace('{{count}}',characters.total.toLocaleString()).replace('{{withoutSpaces}}',characters.withoutSpaces.toLocaleString())}</span>{/if}
		<span>{language}</span><span>{tab?.encoding ?? 'UTF-8'}</span>
	</div>
{/if}
<Modal show={palette} title={t('menu.commandPalette',settings.language)} message="" showInput bind:inputValue={filter}
	confirmLabel={t('editor.runCommand', settings.language)} confirmDisabled={actions.length === 0}
	onkeydown={e => { if (e.key === 'Enter' && e.target instanceof HTMLButtonElement && e.target.closest('.palette-list')) { e.preventDefault(); e.target.click(); } }}
	onconfirm={() => { if (actions[0]) { palette = false; runEditorAction(actions[0].id); } }}
	oncancel={() => { palette = false; }}>
	<div class="palette-list">
		{#each actions as tool (tool.id)}
			<button onclick={() => { palette = false; runEditorAction(tool.id); }}>{t(tool.labelKey,settings.language)}</button>
		{/each}
	</div>
</Modal>
<Modal show={dialog !== null} title={dialog === 'image' ? t('menu.image',settings.language) : t('menu.link',settings.language)}
	message="URL" showInput bind:inputValue={address} confirmLabel={t('editor.apply', settings.language)}
	onconfirm={applyAddress} oncancel={() => { dialog = null; live?.view.focus(); }} />

<style>
	.live-scroll { flex: 1; min-height: 0; overflow: auto; background: var(--color-canvas-default); color: var(--color-fg-default); }
	.live-body {
		--gutter: clamp(1em, 4%, 3em);
		font-family: var(--live-font);
		font-size: var(--live-size);
		line-height: 1.6;
		max-width: var(--live-width);
		margin: auto;
		padding: 1.25em max(var(--gutter), var(--editor-inset-right, 0px)) 3em max(var(--gutter), var(--editor-inset-left, 0px));
		box-sizing: border-box;
	}
	.live-body :global(.ProseMirror) { min-height: 65vh; overflow-wrap: anywhere; outline: none; }
	.live-body :global(.ProseMirror:focus-visible) { caret-color: var(--color-accent-fg); }
	.live-body :global(.live-task) { display: flex; gap: .5em; align-items: flex-start; list-style: none; }
	.live-body :global(.live-task > div) { flex: 1; min-width: 0; }
	.focused :global(.ProseMirror :is(p,h1,h2,h3,h4,h5,h6,pre):not(.live-current)) { opacity: .5; }
	.nowrap :global(.ProseMirror p) { white-space: pre; }
	.live-body :global(pre) { white-space: pre-wrap; }
	.source-body :global(pre.source-block) { margin: 0; padding: 0; background: transparent; }
	.source-body :global(pre.source-block code) { font: inherit; }
	.source-body :global(.ProseMirror) { min-height: max(65vh, 6em); }
	.source-body.nowrap :global(pre.source-block) { white-space: pre; }
	.live-body :global(.selectedCell) { background: var(--color-accent-subtle); }
	/* 열 선택(Alt+끌기). 브라우저 선택 대신 줄마다 칠하고 커서를 그린다. 표시는 글자 자리를 차지하지 않는다. */
	.live-body :global(.column-selected) { background: var(--color-accent-subtle, rgba(67, 138, 243, 0.25)); }
	.live-body :global(.column-marker) { position: relative; display: inline-block; width: 0; height: 1.2em; vertical-align: text-bottom; pointer-events: none; }
	.live-body :global(.column-fill) { position: absolute; top: 0; bottom: 0; background: var(--color-accent-subtle, rgba(67, 138, 243, 0.25)); }
	.live-body :global(.column-caret) { position: absolute; top: 0; bottom: 0; margin-left: -1px; border-left: 2px solid var(--color-accent-fg); }
	.live-status { display: flex; flex: none; align-items: center; gap: 1em; padding: 4px 12px; color: var(--color-fg-muted); background: var(--color-canvas-subtle); font-size: 12px; }
	/*
	 * 찾기 창은 본문 오른쪽 위에 떠 있다. 높이 0인 기준점을 본문 앞에 두어 편집기 도구 막대 바로 아래에 붙인다.
	 * 접힌 목차 버튼도 편집 창 위 모서리에 떠 있으므로, 본문이 그 버튼을 피하는 여백
	 * (--editor-inset-left/right, 버튼이 편집 창 위에 있을 때만 정해진다)만큼 찾기 창도 비켜선다.
	 */
	.live-find-anchor { position: relative; flex: none; height: 0; z-index: 20; }
	.live-find {
		--find-control: 30px;
		position: absolute;
		top: 8px;
		right: calc(max(16px, var(--editor-inset-right, 0px) + 8px));
		width: 440px;
		max-width: calc(100% - 32px - var(--editor-inset-left, 0px));
		box-sizing: border-box;
		display: flex;
		gap: 4px;
		padding: 8px;
		color: var(--color-fg-default);
		background: var(--color-canvas-overlay, var(--color-canvas-default));
		border: 1px solid var(--color-border-muted);
		border-radius: 8px;
		box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12), 0 1px 3px rgba(0, 0, 0, 0.08);
		font-size: 13px;
	}
	.live-find svg { flex: none; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
	.live-find-rows { display: grid; gap: 6px; flex: 1; min-width: 0; }
	.live-find-row { display: flex; align-items: center; gap: 2px; min-width: 0; }
	/* 입력 칸은 줄의 남는 폭을 다 쓴다. 단추가 둘뿐인 바꾸기 줄의 칸이 그만큼 더 길다. */
	.live-find-field {
		display: flex;
		align-items: center;
		gap: 6px;
		flex: 1;
		min-width: 0;
		box-sizing: border-box;
		height: var(--find-control);
		padding: 0 5px 0 9px;
		margin-right: 4px;
		background: var(--color-canvas-default);
		border: 1px solid var(--color-border-default, var(--color-border-muted));
		border-radius: 5px;
		transition: border-color 0.1s, box-shadow 0.1s;
	}
	.live-find-field:focus-within { border-color: var(--color-accent-fg); box-shadow: 0 0 0 2px var(--color-accent-subtle, rgba(67, 138, 243, 0.25)); }
	.live-find-glyph { color: var(--color-fg-muted); }
	.live-find-field input {
		flex: 1;
		min-width: 0;
		padding: 0;
		color: inherit;
		background: transparent;
		border: 0;
		font: inherit;
		outline: none;
	}
	.live-find-field input::placeholder { color: var(--color-fg-muted); opacity: 0.8; }
	.live-find-count { flex: none; color: var(--color-fg-muted); font-size: 12px; white-space: nowrap; font-variant-numeric: tabular-nums; }
	.live-find-count:empty { display: none; }
	.live-find-count.missed { color: var(--color-danger-fg, #d73a49); }
	.live-find button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: none;
		padding: 0;
		color: var(--color-fg-muted);
		background: transparent;
		border: 0;
		border-radius: 5px;
		font: inherit;
		cursor: pointer;
		transition: background-color 0.1s, color 0.1s;
	}
	.live-find button:hover:not(:disabled) { color: var(--color-fg-default); background: var(--color-neutral-muted, rgba(128, 128, 128, 0.15)); }
	.live-find button:focus-visible { outline: 2px solid var(--color-accent-fg); outline-offset: -1px; }
	.live-find button:disabled { opacity: 0.35; cursor: default; }
	/* 테두리 없는 아이콘 단추. */
	.live-find .live-find-button { width: var(--find-control); height: var(--find-control); }
	/* 바꾸기 줄을 펼치는 단추는 줄 높이를 다 차지한다. 펼치면 화살표가 아래를 향한다. */
	.live-find .live-find-expand { align-self: stretch; width: 22px; }
	.live-find-expand svg { transition: transform 0.15s; }
	.live-find-expand.open svg { transform: rotate(90deg); }
	/* 입력 칸 안의 옵션 단추는 한 단계 작게 둔다. */
	.live-find .live-find-option { width: 24px; height: 22px; font-size: 11px; font-weight: 600; letter-spacing: -0.02em; border-radius: 4px; }
	.live-find .live-find-option.whole-word { text-decoration: underline; text-underline-offset: 2px; }
	/* 포인터를 올려도 켜진 색이 남게 hover 규칙과 같은 무게로 쓴다. */
	.live-find button.live-find-option.active,
	.live-find button.live-find-button.active { color: var(--color-accent-fg); background: var(--color-accent-subtle, rgba(67, 138, 243, 0.2)); }
	/* 찾는 범위. 결과 표시가 같은 요소에 겹치므로 결과 규칙을 뒤에 둬서 결과 색이 이기게 한다. */
	.live-body :global(.live-find-scope) { background-color: color-mix(in srgb, var(--color-accent-fg) 14%, transparent); }
	.live-body :global(.live-find-match) { background-color: var(--highlight-color, rgba(255, 208, 0, 0.4)); border-radius: 2px; }
	.live-body :global(.live-find-match.active) { background-color: #ff8c00; color: #000; }
	.palette-list { display: grid; max-height: 40vh; overflow: auto; }
	.palette-list button { text-align: start; padding: .4em .7em; color: inherit; background: transparent; border: 0; }
	.palette-list button:is(:hover,:focus-visible) { background: var(--color-canvas-subtle); }
	.drop-caret { position: fixed; pointer-events: none; width: 2px; background: var(--color-accent-fg); z-index: 5; }
</style>
