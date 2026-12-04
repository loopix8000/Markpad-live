import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { DEFAULT_EDITOR_TOOLBAR_ORDER, getEditorToolbarAdjacentMove, getEditorToolbarReorderMove, getEditorToolbarTools, getVisibleEditorToolbarTools, normalizeEditorToolbarHidden, normalizeEditorToolbarOrder } from '../src/lib/utils/editorToolbar.js';
import { DEFAULT_TITLEBAR_TOOLBAR_ORDER, getConfiguredTitlebarToolbarIds, getTitlebarToolbarActions, getTitlebarToolbarAdjacentMove, getTitlebarToolbarReorderMove, normalizeTitlebarToolbarHidden, normalizeTitlebarToolbarOrder, normalizeTitlebarToolbarPlacement, migrateLegacyTitlebarToolbarPlacement, viewModeOf, visibleTitlebarActionIds } from '../src/lib/utils/titlebarToolbar.js';

describe('editor toolbar', () => {
	/**
	 * `DEFAULT_EDITOR_TOOLBAR_ORDER` is `EDITOR_TOOLBAR_TOOLS.map((tool) => tool.id)`,
	 * so an expected value written in terms of it says nothing about what is in the
	 * catalogue: deleting the Underline tool outright left every assertion in this
	 * file green. The two tests below are the ones that hold the catalogue still —
	 * the same job `shortcuts.toolbar.test.ts` does with its literal id lists — and
	 * the derived expectations above are then free to describe the *reordering*,
	 * which is what they are actually about.
	 */
	test('the default order is the whole tool catalogue, in the order the toolbar renders it', () => {
		assert.deepEqual(DEFAULT_EDITOR_TOOLBAR_ORDER, [
			'fmt-bold',
			'fmt-italic',
			'fmt-underline',
			'fmt-strikethrough',
			'fmt-inline-code',
			'fmt-code-block',
			'fmt-quote',
			'fmt-heading-1',
			'fmt-heading-2',
			'fmt-heading-3',
			'fmt-bullet-list',
			'fmt-numbered-list',
			'fmt-checklist',
			'fmt-link',
			'fmt-image',
			'insert-table-simple',
		]);
	});

	test('each tool carries the label, name and shortcut the toolbar renders', () => {
		const byId = new Map(getEditorToolbarTools(null).map((tool) => [tool.id, tool]));

		assert.deepEqual(
			getEditorToolbarTools(null)
				.filter((tool) => tool.group === 'inline')
				.map((tool) => tool.id),
			['fmt-bold', 'fmt-italic', 'fmt-underline', 'fmt-strikethrough', 'fmt-inline-code'],
		);

		// The inline tools whose accelerator the editor also binds; a tool that
		// loses its shortcut still renders, so nothing else would notice.
		assert.equal(byId.get('fmt-bold')?.shortcut?.('Ctrl'), 'Ctrl+B');
		assert.equal(byId.get('fmt-italic')?.shortcut?.('Cmd'), 'Cmd+I');
		assert.equal(byId.get('fmt-underline')?.shortcut?.('Ctrl'), 'Ctrl+U');
		assert.equal(byId.get('fmt-underline')?.label, 'U');
		assert.equal(byId.get('fmt-underline')?.labelKey, 'menu.underline');
		assert.equal(byId.get('fmt-strikethrough')?.shortcut?.('Cmd'), 'Cmd+Shift+X');
		assert.equal(byId.get('fmt-strikethrough')?.label, 'S');
		assert.equal(byId.get('fmt-strikethrough')?.labelKey, 'menu.strikethrough');
		assert.equal(byId.get('insert-table-simple')?.shortcut?.('Cmd'), 'Cmd+Opt+T');

		// The four buttons that gained a hint when the keymap was reworked. Three list
		// buttons had actions and no key at all, and Link — the chord four independent
		// editors agree on — had none either, so the tooltip had nothing to print.
		assert.equal(byId.get('fmt-link')?.shortcut?.('Cmd'), 'Cmd+K');
		assert.equal(byId.get('fmt-numbered-list')?.shortcut?.('Ctrl'), 'Ctrl+Shift+7');
		assert.equal(byId.get('fmt-bullet-list')?.shortcut?.('Ctrl'), 'Ctrl+Shift+8');
		assert.equal(byId.get('fmt-checklist')?.shortcut?.('Cmd'), 'Cmd+Shift+9');
	});

	test('normalizeEditorToolbarOrder drops unknown ids, deduplicates, and appends new defaults', () => {
		assert.deepEqual(
			normalizeEditorToolbarOrder([
				'fmt-heading-1',
				'unknown-tool',
				'fmt-bold',
				'fmt-heading-1',
			]),
			[
				'fmt-heading-1',
				'fmt-bold',
				...DEFAULT_EDITOR_TOOLBAR_ORDER.filter((id) => id !== 'fmt-heading-1' && id !== 'fmt-bold'),
			],
		);
	});

	test('normalizeEditorToolbarHidden keeps only known toolbar ids', () => {
		assert.deepEqual(
			normalizeEditorToolbarHidden(['fmt-bold', 'unknown-tool', 'fmt-italic']),
			['fmt-bold', 'fmt-italic'],
		);
	});

	test('getVisibleEditorToolbarTools applies saved order and hidden ids', () => {
		const tools = getVisibleEditorToolbarTools(['fmt-italic', 'fmt-bold'], ['fmt-bold']);

		assert.equal(tools[0]?.id, 'fmt-italic');
		assert.equal(tools.some((tool) => tool.id === 'fmt-bold'), false);
		// 16 tools in the catalogue, one hidden. Counted rather than derived from
		// the default order: `DEFAULT_EDITOR_TOOLBAR_ORDER.length - 1` shrinks with
		// the catalogue and stays true.
		assert.equal(tools.length, 15);
	});

	test('toolbar reorder helpers resolve drag and keyboard moves', () => {
		const order = ['fmt-bold', 'fmt-italic', 'fmt-link'];

		assert.deepEqual(getEditorToolbarReorderMove(order, 'fmt-link', 'fmt-bold'), { fromIndex: 2, toIndex: 0 });
		assert.deepEqual(getEditorToolbarAdjacentMove(order, 'fmt-italic', 'down'), { fromIndex: 1, toIndex: 2 });
		assert.equal(getEditorToolbarReorderMove(order, 'fmt-bold', 'fmt-bold'), null);
		assert.equal(getEditorToolbarAdjacentMove(order, 'fmt-bold', 'up'), null);
	});
});

describe('title bar toolbar', () => {
	test('normalizeTitlebarToolbarOrder drops unknown ids, deduplicates, and appends defaults', () => {
		assert.deepEqual(
			normalizeTitlebarToolbarOrder([
				'settings',
				'unknown-action',
				'reload',
				'settings',
			]),
			[
				'settings',
				'reload',
				...DEFAULT_TITLEBAR_TOOLBAR_ORDER.filter((id) => id !== 'settings' && id !== 'reload'),
			],
		);
	});

	test('normalizeTitlebarToolbarHidden keeps only known optional actions', () => {
		assert.deepEqual(
			normalizeTitlebarToolbarHidden(['reload', 'settings', 'unknown-action', 'find']),
			['reload', 'find'],
		);
	});

	test('normalizeTitlebarToolbarPlacement keeps known bar and menu values', () => {
		const placement = normalizeTitlebarToolbarPlacement({
			reload: 'menu',
			find: 'bar',
			settings: 'bar',
			unknown: 'bar',
			fullWidth: 'hidden',
		});

		assert.equal(placement.reload, 'menu');
		assert.equal(placement.find, 'bar');
		assert.equal(placement.settings, 'bar');
		assert.equal(placement.fullWidth, 'bar');
		assert.equal('unknown' in placement, false);
	});

	test('Reload from Disk and Auto-Reload sit in the More menu by default', () => {
		const placement = normalizeTitlebarToolbarPlacement(null);
		assert.equal(placement.reload, 'menu');
		assert.equal(placement.live, 'menu');
	});

	// 0.1.9까지의 기본 배치는 두 버튼이 막대에 있었다. 저장된 배치는 전체가
	// 한 값이라, 옛 기본값 그대로인지로만 사용자가 고른 배치와 구분한다.
	test('a placement left at the old default moves both buttons to the More menu', () => {
		const oldDefault = { ...normalizeTitlebarToolbarPlacement(null), reload: 'bar', live: 'bar', sync: 'bar' };
		const migrated = migrateLegacyTitlebarToolbarPlacement(oldDefault);
		assert.deepEqual(migrated, normalizeTitlebarToolbarPlacement(null));
	});

	test('a placement the user changed keeps both buttons where they were', () => {
		const customized = { ...normalizeTitlebarToolbarPlacement(null), reload: 'bar', live: 'bar', theme: 'bar' };
		const migrated = migrateLegacyTitlebarToolbarPlacement(customized);
		assert.equal(migrated.reload, 'bar');
		assert.equal(migrated.live, 'bar');
		assert.equal(migrated.theme, 'bar');
	});

	test('no stored placement takes the current default', () => {
		assert.deepEqual(migrateLegacyTitlebarToolbarPlacement(null), normalizeTitlebarToolbarPlacement(null));
	});

	test('getConfiguredTitlebarToolbarIds applies context, order, hidden ids, and placement', () => {
		const configured = getConfiguredTitlebarToolbarIds(
			['back', 'forward', 'reload', 'find', 'settings', 'open_loc'],
			['settings', 'find', 'reload', 'back', 'forward'],
			['forward'],
			{ find: 'bar', reload: 'menu', settings: 'menu' },
		);

		assert.deepEqual(configured.visibleIds, ['settings', 'find', 'reload', 'back']);
		assert.deepEqual(configured.barIds, ['find', 'back']);
		assert.deepEqual(configured.menuIds, ['settings', 'reload']);
	});

	test('titlebar toolbar reorder helpers resolve drag and keyboard moves', () => {
		const order = ['back', 'reload', 'settings'];

		assert.deepEqual(getTitlebarToolbarReorderMove(order, 'settings', 'back'), { fromIndex: 2, toIndex: 0 });
		assert.deepEqual(getTitlebarToolbarAdjacentMove(order, 'reload', 'down'), { fromIndex: 1, toIndex: 2 });
		assert.equal(getTitlebarToolbarReorderMove(order, 'back', 'back'), null);
		assert.equal(getTitlebarToolbarAdjacentMove(order, 'back', 'up'), null);
	});

	/*
	 * #692: editing a file in Markpad while VS Code writes the same file, and
	 * Markpad not noticing until the mode was toggled.
	 *
	 * Auto-Reload is what that user wanted and it already existed. Its two
	 * surfaces disagreed about where it existed, and their answers were exact
	 * complements: the button was drawn only in the preview (`!isEditing`),
	 * while `Mod+L` was only an `editorAction` in shortcuts.ts and therefore
	 * only on Monaco — which exists only while editing. Whether a
	 * user got the feature depended on which surface they happened to find, and
	 * pressing the chord in the editor armed the watcher with nothing on screen
	 * to show it had.
	 *
	 * The answer is one condition, in one place, with the chord routed through
	 * the same `toggleLiveMode` (`shortcuts.test.ts` holds the chord end
	 * up, `documents.load.spec.ts` holds the reload end).
	 */

	const documentContext = {
		hasActiveTab: true,
		showHome: false,
		currentFile: '/notes/a.md',
		isEditing: false,
	};

	test('Auto-Reload is offered in every mode that has a file on disk', () => {
		// An external writer can surprise all three equally: what varies between
		// them is which pane is on screen, not whether the file can change.
		for (const mode of [
			{ label: 'preview' },
			{ label: 'edit', isEditing: true },
			{ label: 'source', isEditing: true, sourceOnly: true },
		]) {
			assert.ok(
				visibleTitlebarActionIds({ ...documentContext, ...mode }).includes('live'),
				`Auto-Reload was missing in ${mode.label} mode`,
			);
		}
	});

	test('Auto-Reload needs a file on disk to watch', () => {
		assert.ok(
			!visibleTitlebarActionIds({ ...documentContext, currentFile: '' }).includes('live'),
		);
	});

	test('the rest of the toolbar still answers to the mode it is in', () => {
		const view = visibleTitlebarActionIds(documentContext);
		const edit = visibleTitlebarActionIds({ ...documentContext, isEditing: true });
		const source = visibleTitlebarActionIds({ ...documentContext, isEditing: true, sourceOnly: true });
		assert.ok([view, edit, source].every((ids) => ids.includes('fullWidth')));

		// Find stays in every mode: in pure edit it opens the editor's find, as Mod+F does.
		assert.deepEqual([view, edit, source].map((ids) => ids.includes('find')), [true, true, true]);
		// The formatting toolbar is for the live editor: source editing is typed by hand.
		assert.deepEqual([view, edit, source].map((ids) => ids.includes('editorToolbar')), [false, true, false]);
		// The mode buttons stay in every mode, so switching never makes them jump (#806).
		assert.deepEqual([view, edit, source].map((ids) => ids.includes('viewMode')), [true, true, true]);
		// 없앤 옛 분할 보기의 단추(스크롤 동기화, 창 바꾸기)는 어느 모드에도 없다.
		for (const ids of [view, edit, source]) assert.ok(!ids.includes('sync') && !ids.includes('swap'));
	});

	test('a non-Markdown file gets none of the Markdown actions', () => {
		// `.txt` would not do here: it is in MARKDOWN_LINK_EXTENSIONS.
		const ids = visibleTitlebarActionIds({ ...documentContext, currentFile: '/notes/data.json' });
		for (const id of ['toc', 'fullWidth', 'live', 'viewMode', 'find']) {
			assert.ok(!ids.includes(id), `${id} was offered for a .json file`);
		}
		// An unsaved buffer has no extension to read and is treated as Markdown.
		assert.ok(visibleTitlebarActionIds({ ...documentContext, currentFile: '' }).includes('viewMode'));
	});

	test('the home screen offers only the actions that are not about a document', () => {
		// Home over a tab keeps its own toggle, so the tab underneath is one click back.
		assert.deepEqual(visibleTitlebarActionIds({ ...documentContext, showHome: true }), [
			'home',
			'theme',
			'settings',
		]);
		assert.deepEqual(visibleTitlebarActionIds({ ...documentContext, hasActiveTab: false }), [
			'theme',
			'settings',
		]);
	});

	test('Reset Zoom appears only away from 100%', () => {
		assert.ok(!visibleTitlebarActionIds({ ...documentContext, zoomLevel: 100 }).includes('zoom'));
		assert.ok(!visibleTitlebarActionIds(documentContext).includes('zoom'));
		assert.ok(visibleTitlebarActionIds({ ...documentContext, zoomLevel: 125 }).includes('zoom'));
	});

	/* #806: Split and Edit became one three-mode control. */

	const legacyDefaultOrder = [
		'back', 'forward', 'reload', 'toc', 'fullWidth', 'live', 'sync', 'swap', 'split', 'edit',
		'editorToolbar', 'find', 'zen', 'tabs', 'zoom', 'theme', 'settings',
	];

	test('a never-reordered toolbar moves to the new default', () => {
		assert.deepEqual(normalizeTitlebarToolbarOrder(legacyDefaultOrder), DEFAULT_TITLEBAR_TOOLBAR_ORDER);
	});

	test('the mode group sits right of every bar button that comes and goes with the mode', () => {
		// The bar is right-aligned, so only what is to the right of it can move it.
		const order = DEFAULT_TITLEBAR_TOOLBAR_ORDER;
		for (const id of ['editorToolbar', 'reload', 'live']) {
			assert.ok(order.indexOf(id) < order.indexOf('viewMode'), id);
		}
	});

	test('a reordered toolbar puts the group where Edit was', () => {
		const order = normalizeTitlebarToolbarOrder(['edit', 'settings', 'split', 'back']);
		assert.deepEqual(order.slice(0, 3), ['viewMode', 'settings', 'back']);
		assert.ok(!order.includes('edit') && !order.includes('split'));
	});

	test('the group is hidden only if both old buttons were', () => {
		assert.deepEqual(normalizeTitlebarToolbarHidden(['split', 'edit', 'find']), ['find', 'viewMode']);
		assert.deepEqual(normalizeTitlebarToolbarHidden(['split', 'find']), ['find']);
		assert.deepEqual(normalizeTitlebarToolbarHidden(['viewMode']), ['viewMode']);
	});

	test('the group inherits Split View placement, and a stored one wins', () => {
		assert.equal(normalizeTitlebarToolbarPlacement({ split: 'menu', edit: 'bar' }).viewMode, 'menu');
		assert.equal(normalizeTitlebarToolbarPlacement({ edit: 'menu' }).viewMode, 'menu');
		assert.equal(normalizeTitlebarToolbarPlacement({ split: 'menu', viewMode: 'bar' }).viewMode, 'bar');
		assert.equal(normalizeTitlebarToolbarPlacement({}).viewMode, 'bar');
	});

	test('the mode is read off the two tab flags', () => {
		assert.equal(viewModeOf({ isEditing: false }), 'preview');
		assert.equal(viewModeOf({ isEditing: true }), 'edit');
		assert.equal(viewModeOf({ isEditing: true, sourceOnly: true }), 'source');
		// 미리보기에서는 원문 편집 표시가 남아 있어도 미리보기다.
		assert.equal(viewModeOf({ isEditing: false, sourceOnly: true }), 'preview');
	});

	test('a stored toolbar that names the removed Sync Scroll button loads without it', () => {
		// 스크롤 동기화는 옛 분할 보기와 함께 없앴다. 저장된 순서·숨김·자리에 남은 이름은 무시한다.
		assert.ok(!normalizeTitlebarToolbarOrder(['sync', 'find', 'viewMode']).includes('sync'));
		assert.deepEqual(normalizeTitlebarToolbarHidden(['sync', 'find']), ['find']);
		assert.ok(!('sync' in normalizeTitlebarToolbarPlacement({ sync: 'menu' })));
	});

	test('Settings gives a condition to exactly the buttons that can go missing in a Markdown document', () => {
		const contexts = [
			{ isEditing: false },
			{ isEditing: true },
			{ isEditing: true, sourceOnly: true },
			{ currentFile: '' },
			{ zoomLevel: 150 },
		].map((context) => visibleTitlebarActionIds({ ...documentContext, zoomLevel: 100, ...context }));

		for (const action of getTitlebarToolbarActions(null)) {
			// Its note lists the three modes rather than a condition.
			if (action.id === 'viewMode') continue;
			const alwaysThere = contexts.every((ids) => ids.includes(action.id));
			assert.equal(!action.hintKey, alwaysThere, action.id);
		}
	});
});
