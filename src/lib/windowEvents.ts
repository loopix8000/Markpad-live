import { emitTo } from '@tauri-apps/api/event';

/**
 * The events one window's frontend sends to a window's frontend (its own or
 * another's). Rust-emitted events are `events.*` in bindings.ts; these never
 * reach Rust, so their names and payloads are declared here, once, and both
 * the sender and the viewer's listener table are checked against them.
 */
/**
 * 탭 메뉴나 탭 끌기가 가리키는 탭. 분할 보기의 탭 줄에서는 그 줄의 보기(`view`)도 싣는다.
 * `near`는 끌어서 놓은 탭이 끼어들 자리다: 그 탭의 앞(`after`가 false)이나 뒤이고, `null`이면
 * 옮겨 간 보기의 줄 끝이다. 메뉴로 옮길 때는 없고, 탭은 창 전체의 순서를 그대로 지닌다.
 */
export type TabRef = { tabId: string; view?: 'left' | 'right'; near?: string | null; after?: boolean };

export type WindowEvents = {
	'menu-tab-new': undefined;
	'menu-tab-undo': undefined;
	'menu-tab-rename': string;
	'menu-tab-close': string | TabRef;
	'menu-tab-detach': string;
	/** 분할 보기: 탭을 반대쪽 보기로 옮기거나(move) 반대쪽에도 띄운다(clone). */
	'menu-tab-move-view': TabRef;
	'menu-tab-clone-view': TabRef;
	'menu-tab-close-others': string | TabRef;
	'menu-tab-close-right': string | TabRef;
	'menu-tab-move': { tabId: string; targetLabel: string };
	'merge-into': string;
	'window-identify': string;
	/** The answer to another window's open-file picker: open these here, without asking. */
	'open-files-here': string[];
};

export type WindowEventName = keyof WindowEvents;

/** Sends `event` to the window labelled `label`. */
export function emitToWindow<E extends WindowEventName>(label: string, event: E, payload?: WindowEvents[E]): Promise<void> {
	return emitTo(label, event, payload);
}
