/**
 * The view mode switch's slide: panes move across the window without their
 * text re-wrapping.
 *
 * The layout jumps to its final widths in one frame and only `transform`
 * animates, so text never re-wraps mid-slide and the reading position can be
 * restored at once (`restoreAfterLeavingEditor`).
 *
 * - The pane that appears slides in from its outer edge, and the splitter rides
 *   on its inner edge, so the divider still travels across the window.
 * - The pane that leaves has no width any more. The preview stays mounted, so
 *   it is pinned at its old box for the slide. The editor's content unmounts,
 *   so a static copy slides instead: Monaco renders only the visible lines, so
 *   the copy is small. The splitter unmounts too and is copied the same way.
 * - With a pane sliding in over it, the leaving one stays put underneath.
 *   Otherwise it slides out and uncovers the pane that widened.
 */

import type { ViewMode } from './titlebarToolbar.js';

type PaneSide = 'editor' | 'viewer';
type PanesShown = { editor: boolean; viewer: boolean };
type PaneSlidePlan = { entering: PaneSide | null; leaving: PaneSide | null };

const PANE_SLIDE: KeyframeAnimationOptions = { duration: 300, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' };

/** 보기 모드마다 떠 있는 창. 원문 편집기는 viewer 창에 뜬다. */
const PANES: Record<ViewMode, PanesShown> = {
	preview: { editor: false, viewer: true },
	edit: { editor: true, viewer: false },
	source: { editor: false, viewer: true },
};

/** 왼쪽 보기가 보여 주는 것: 어느 탭을, 분할이 열린 채로, 어느 보기 모드로. */
export type PaneScreen = { tabId: string | null; split: boolean; mode: ViewMode };

/**
 * 들어오는 창과 나가는 창. 미끄러지지 않을 때는 null.
 *
 * 같은 배치에서 미리보기가 나타나거나 사라질 때만 미끄러진다.
 * - 탭을 바꾸거나 분할을 열고 닫으면 모드가 함께 바뀌어도 배치를 한 번에 바꾼다. 분할을 열면
 *   미리보기로 보던 탭이 편집기가 되고(분할 보기의 창은 모두 편집기다), 닫으면 왼쪽 보기가
 *   오른쪽 보기의 원문 편집을 넘겨받을 수 있다. 이때 미끄러지면 예전 미리보기가 잘린 채 반쪽
 *   보기에 고정되고, 그 위로 편집기가 미끄러져 들어온다.
 * - 라이브 편집과 원문 편집 사이는 편집기를 바꾸는 것이라 미끄러지지 않는다.
 */
export function planPaneSlide(last: PaneScreen | null, now: PaneScreen): PaneSlidePlan | null {
	if (!last || last.tabId !== now.tabId || last.split !== now.split) return null;
	if ((last.mode === 'preview') === (now.mode === 'preview')) return null;
	const was = PANES[last.mode];
	const is = PANES[now.mode];
	const entering = !was.editor && is.editor ? 'editor' : !was.viewer && is.viewer ? 'viewer' : null;
	const leaving = was.editor && !is.editor ? 'editor' : was.viewer && !is.viewer ? 'viewer' : null;
	return entering || leaving ? { entering, leaving } : null;
}

/** +1 when the pane's outer edge is the window's right edge, -1 for the left. */
export function outwardSign(side: PaneSide, editorOnRight: boolean): 1 | -1 {
	return (side === 'editor') === editorOnRight ? 1 : -1;
}

type Box = { left: number; top: number; width: number; height: number };
type Panes = { container: HTMLElement; editor: HTMLElement; viewer: HTMLElement };

const PINNED = ['position', 'left', 'top', 'width', 'height', 'flex', 'opacity', 'z-index', 'pointer-events'];

function boxIn(el: HTMLElement, container: HTMLElement): Box {
	const r = el.getBoundingClientRect();
	const o = container.getBoundingClientRect();
	return { left: r.left - o.left, top: r.top - o.top, width: r.width, height: r.height };
}

// `!important` because the mode rules hide a pane with `width: 0 !important`.
function pin(el: HTMLElement, box: Box, z: number) {
	const values: Record<string, string> = {
		position: 'absolute', left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`,
		height: `${box.height}px`, flex: 'none', opacity: '1', 'z-index': String(z), 'pointer-events': 'none',
	};
	for (const k of PINNED) el.style.setProperty(k, values[k], 'important');
}

function unpin(el: HTMLElement) {
	for (const k of PINNED) el.style.removeProperty(k);
}

function copyOf(el: HTMLElement, container: HTMLElement, keepClass: boolean): HTMLElement {
	const box = boxIn(el, container);
	const copy = el.cloneNode(true) as HTMLElement;
	// The editor pane's classes match the mode rules that collapse it.
	if (!keepClass) {
		copy.className = '';
		copy.style.cssText = 'display: flex; flex-direction: column; overflow: hidden; background: var(--color-canvas-default)';
	}
	copy.removeAttribute('tabindex');
	copy.setAttribute('aria-hidden', 'true');
	pin(copy, box, 5);
	return copy;
}

function splitter(container: HTMLElement): HTMLElement | null {
	return container.querySelector<HTMLElement>(':scope > .split-bar');
}

/**
 * One slide at a time. `capture` runs before the DOM update (it needs the old
 * boxes and the editor's content), `play` after it. A switch that arrives
 * mid-slide ends the running one first, so nothing is measured while pinned.
 */
export function createPaneSlider() {
	let pending: { plan: PaneSlidePlan; viewerBox: Box | null; editorCopy: HTMLElement | null; barCopy: HTMLElement | null } | null = null;
	let running: { animations: Animation[]; cleanup: () => void } | null = null;

	// 재생하지 않은 측정도 버린다. 남겨 두면 다음 재생이 이미 지나간 배치를 미끄러뜨린다.
	function settle() {
		pending = null;
		const r = running;
		running = null;
		if (!r) return;
		for (const a of r.animations) a.cancel();
		r.cleanup();
	}

	function capture(panes: Panes, plan: PaneSlidePlan) {
		settle();
		const { container, editor, viewer } = panes;
		const bar = splitter(container);
		pending = {
			plan,
			viewerBox: plan.leaving === 'viewer' ? boxIn(viewer, container) : null,
			editorCopy: plan.leaving === 'editor' ? copyOf(editor, container, false) : null,
			barCopy: plan.leaving && bar ? copyOf(bar, container, true) : null,
		};
	}

	function play(panes: Panes) {
		const p = pending;
		pending = null;
		if (!p) return;
		const { container, editor, viewer } = panes;
		const { entering, leaving } = p.plan;
		const editorOnRight = container.classList.contains('editor-on-right');
		const animations: Animation[] = [];
		const raised: HTMLElement[] = [];
		const slide = (el: HTMLElement, from: number, to: number) =>
			animations.push(el.animate([{ transform: `translateX(${from}px)` }, { transform: `translateX(${to}px)` }], PANE_SLIDE));

		if (entering) {
			const pane = entering === 'editor' ? editor : viewer;
			const distance = outwardSign(entering, editorOnRight) * pane.getBoundingClientRect().width;
			const bar = leaving ? null : splitter(container);
			for (const el of [pane, bar]) {
				if (!el) continue;
				el.style.zIndex = '6';
				raised.push(el);
				slide(el, distance, 0);
			}
		}

		let pinnedViewer = false;
		if (leaving) {
			let el: HTMLElement | null = null;
			if (p.editorCopy) el = container.appendChild(p.editorCopy);
			else if (p.viewerBox) {
				pin(viewer, p.viewerBox, 5);
				pinnedViewer = true;
				el = viewer;
			}
			if (p.barCopy) container.appendChild(p.barCopy);
			// Under a pane sliding in, it stays put until that slide ends.
			if (!entering) {
				const distance = outwardSign(leaving, editorOnRight) * (el?.getBoundingClientRect().width ?? 0);
				for (const moving of [el, p.barCopy]) if (moving) slide(moving, 0, distance);
			}
		}

		const cleanup = () => {
			for (const el of raised) el.style.zIndex = '';
			if (pinnedViewer) unpin(viewer);
			p.editorCopy?.remove();
			p.barCopy?.remove();
		};
		const current = { animations, cleanup };
		running = current;
		Promise.all(animations.map((a) => a.finished)).then(
			() => { if (running === current) settle(); },
			() => {},
		);
	}

	return { capture, play, settle };
}
