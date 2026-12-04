import type { EditorView } from '@milkdown/kit/prose/view';

/**
 * 한 축에서 `target`이 보이게 하려면 얼마나 굴려야 하는지.
 *
 * `target`은 굴리는 영역의 시작 가장자리에서 잰 구간이고, `size`는 그 영역의 보이는 길이다.
 * 구간이 양쪽 여백 안에 이미 들어와 있으면 0이다: 보이는 것을 다시 옮기면 읽던 자리를 잃는다.
 * 밖에 있으면 가운데로 가져온다. 가장자리에 겨우 걸치게 하면 앞뒤 글이 보이지 않는다.
 */
export function revealOffset(target: { start: number; end: number }, size: number, margin: { before: number; after: number }): number {
	if (target.start >= margin.before && target.end <= size - margin.after) return 0;
	return (target.start + target.end) / 2 - size / 2;
}

/** 찾기 창은 편집 창의 위쪽 가장자리에 떠 있다. 그 아래에 깔린 자리는 보이는 자리로 치지 않는다. */
const TOP_CLEARANCE = 96;
const EDGE_CLEARANCE = 24;

function scrollParent(el: HTMLElement): HTMLElement | null {
	for (let parent = el.parentElement; parent; parent = parent.parentElement) {
		if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent;
	}
	return null;
}

/**
 * 선택이 보이도록 편집 창을 굴린다.
 *
 * ProseMirror의 `tr.scrollIntoView()`는 편집기가 선택을 쥐고 있을 때, 곧 편집기에 포커스가 있을 때만
 * 굴린다. 찾기 창에 글자를 치거나 Enter로 다음 결과로 가는 동안에는 포커스가 그 입력 칸에 있어서,
 * 결과는 선택되는데 화면이 따라가지 않는다. 그래서 찾기는 이 함수로 직접 굴린다.
 */
export function revealSelection(view: EditorView): void {
	const scroller = scrollParent(view.dom);
	if (!scroller) return;
	const { from, to } = view.state.selection;
	const start = view.coordsAtPos(from, 1);
	const end = view.coordsAtPos(to, -1);
	const box = scroller.getBoundingClientRect();
	scroller.scrollTop += revealOffset(
		{ start: Math.min(start.top, end.top) - box.top, end: Math.max(start.bottom, end.bottom) - box.top },
		scroller.clientHeight,
		{ before: TOP_CLEARANCE, after: EDGE_CLEARANCE },
	);
	// 줄바꿈을 끈 문서에서는 결과가 옆으로도 화면 밖에 있을 수 있다.
	scroller.scrollLeft += revealOffset(
		{ start: Math.min(start.left, end.left) - box.left, end: Math.max(start.right, end.right) - box.left },
		scroller.clientWidth,
		{ before: EDGE_CLEARANCE, after: EDGE_CLEARANCE },
	);
}
