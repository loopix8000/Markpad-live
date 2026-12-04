import type { ContextMenuItem } from '../components/ContextMenu.svelte';
import { isHomePath } from './homeTab.js';
import { type LanguageCode, t } from './i18n.js';
import { modifierFor, shortcutLabel } from './shortcuts.js';
import { hasRealFilePath } from './tabFileActions.js';
import type { TabRef, WindowEventName } from '../windowEvents.js';

/** Sends a tab-menu event to this window. */
type Emit = (event: WindowEventName, payload?: string | TabRef) => void;

// ContextMenu prints `shortcut` into the same `<span class="menu-shortcut">`
// the app menu uses, so a literal here sits a keystroke away from the app
// menu's registry-derived chord and disagrees with it on macOS.

/** The menu on the empty part of the tab strip. */
export function tabListMenuItems(language: LanguageCode, osType: string, emit: Emit): ContextMenuItem[] {
	const modifier = modifierFor(osType);
	return [
		{ label: t('menu.newFile', language), shortcut: shortcutLabel('file-new', modifier), onClick: () => emit('menu-tab-new') },
		{ label: t('menu.undoCloseTab', language), shortcut: shortcutLabel('tab-undo-close', modifier), onClick: () => emit('menu-tab-undo') },
	];
}

/** The menu on one tab. */
export function tabMenuItems(menu: {
	tab: { id: string; path: string; view?: 'left' | 'right' | 'both' };
	/** 분할 보기에서 메뉴를 연 탭 줄의 보기. 양쪽에 떠 있는 탭은 이쪽에서만 닫히고 옮겨진다. */
	view?: 'left' | 'right';
	language: LanguageCode;
	osType: string;
	tabCount: number;
	fileActionItems: ContextMenuItem[];
	moveToWindowItems: ContextMenuItem[];
	emit: Emit;
}): ContextMenuItem[] {
	const { tab, language: currentLang, emit } = menu;
	const modifier = modifierFor(menu.osType);
	const ref: TabRef = { tabId: tab.id, ...(menu.view && { view: menu.view }) };
	// 분할 보기 밖에서는 예전처럼 탭 id만 보낸다.
	const closeRef = menu.view ? ref : tab.id;
	// 탭이 갈 쪽을 문구에 밝힌다. 양쪽에 떠 있는 탭은 메뉴를 연 탭 줄에서 빠져 반대쪽에 남는다.
	const from = tab.view === 'both' || tab.view === undefined ? (menu.view ?? 'left') : tab.view;
	const toRight = from === 'left';
	return [
		{ label: t('menu.newFile', currentLang), shortcut: shortcutLabel('file-new', modifier), onClick: () => emit('menu-tab-new') },
		{ label: t('menu.undoCloseTab', currentLang), shortcut: shortcutLabel('tab-undo-close', modifier), onClick: () => emit('menu-tab-undo') },
		{
			label: t('menu.rename', currentLang),
			// Rename renames the file on disk; untitled and home tabs have
			// no file.
			disabled: !hasRealFilePath(tab.path),
			onClick: () => emit('menu-tab-rename', tab.id),
		},
		{ separator: true },
		...menu.fileActionItems,
		{ separator: true },
		{
			label: t('menu.moveToNewWindow', currentLang),
			// Moving the only tab would just churn windows, and the home
			// tab is recreatable anywhere; both stay in place.
			disabled: isHomePath(tab.path) || menu.tabCount < 2,
			onClick: () => emit('menu-tab-detach', tab.id),
		},
		...menu.moveToWindowItems,
		{ separator: true },
		{
			label: t(toRight ? 'menu.moveToRightView' : 'menu.moveToLeftView', currentLang),
			// 홈 탭은 문서가 아니다. 창에 하나뿐인 탭은 옮겨도 그 보기가 다시 왼쪽이 될 뿐이다
			// (양쪽에 떠 있는 탭은 한쪽에서 내리는 것이라 하나뿐이어도 된다).
			disabled: isHomePath(tab.path) || (menu.tabCount < 2 && tab.view !== 'both'),
			onClick: () => emit('menu-tab-move-view', ref),
		},
		{
			label: t(toRight ? 'menu.cloneToRightView' : 'menu.cloneToLeftView', currentLang),
			disabled: isHomePath(tab.path) || tab.view === 'both',
			onClick: () => emit('menu-tab-clone-view', ref),
		},
		{ separator: true },
		{ label: t('menu.closeFile', currentLang), shortcut: shortcutLabel('file-close', modifier), onClick: () => emit('menu-tab-close', closeRef) },
		{ label: t('menu.closeOtherTabs', currentLang), onClick: () => emit('menu-tab-close-others', closeRef) },
		{ label: t('menu.closeTabsToRight', currentLang), onClick: () => emit('menu-tab-close-right', closeRef) },
	];
}
