import type { TabView } from '../stores/tabs.svelte.js';
import type { TabAxis, TabSlot } from './tabReorder.js';

/**
 * 탭을 끌어 반대쪽 보기에 놓기.
 *
 * 탭 줄 안에서 끄는 것은 순서 바꾸기(`tabReorder.ts`)다. 탭을 줄 밖으로 끌어내면 탭은 포인터를
 * 따라다니고, 반대쪽 보기의 문서 위나 그 보기의 탭 줄 위에서 놓으면 그 보기로 간다. 분할이 닫혀
 * 있을 때는 분할하면 오른쪽 보기가 될 자리가 놓을 자리라서, 거기에 놓으면 분할이 열린다.
 * 화면을 읽지 않는 계산이라 탭 줄이 가로든 세로든 같은 함수로 시험한다.
 */

/** 포인터 아래의 보기와, 놓을 수 있음을 알리려고 칠할 영역. */
export interface ViewDropHit {
	view: TabView;
	box: TabSlot;
}

/** 탭 줄의 위아래(세로 줄이면 좌우)로 이만큼은 벗어나야 줄 밖으로 끌어낸 것으로 본다. */
export const STRIP_SLACK = 24;

function contains(box: TabSlot, point: { x: number; y: number }): boolean {
	return point.x >= box.left && point.x <= box.left + box.width && point.y >= box.top && point.y <= box.top + box.height;
}

export { contains as slotContains };

/**
 * 포인터가 탭 줄을 벗어났는지. 줄이 놓인 축으로는 얼마를 가든 벗어난 것이 아니다:
 * 가로 탭 줄의 끝을 지나 옆으로 끄는 것은 맨 끝으로 옮기려는 것이다.
 */
export function isOffStrip(point: { x: number; y: number }, strip: TabSlot, axis: TabAxis, slack = STRIP_SLACK): boolean {
	return axis === 'x'
		? point.y < strip.top - slack || point.y > strip.top + strip.height + slack
		: point.x < strip.left - slack || point.x > strip.left + strip.width + slack;
}

/**
 * `views`는 두 보기가 화면에서 차지하는 자리다. 분할이 닫혀 있으면 `right`가 없고,
 * 문서가 떠 있지 않으면(홈 화면) `left`도 없다. `ratio`는 분할했을 때 왼쪽 보기의 몫이다:
 * 분할이 닫혀 있으면 그 비율로 나뉠 오른쪽 자리가 놓을 자리이고, 칠하는 영역도 그 자리라서
 * 놓기 전에 본 모습과 놓은 뒤의 모습이 같다.
 */
export function viewUnderPoint(
	point: { x: number; y: number },
	views: { left: TabSlot | null; right: TabSlot | null },
	ratio = 0.5,
): ViewDropHit | null {
	const { left, right } = views;
	if (!left) return null;
	if (right) {
		if (contains(right, point)) return { view: 'right', box: right };
		if (contains(left, point)) return { view: 'left', box: left };
		return null;
	}
	if (!contains(left, point)) return null;
	const leftWidth = left.width * ratio;
	const onRight = point.x >= left.left + leftWidth;
	return {
		view: onRight ? 'right' : 'left',
		box: {
			left: onRight ? left.left + leftWidth : left.left,
			top: left.top,
			width: onRight ? left.width - leftWidth : leftWidth,
			height: left.height,
		},
	};
}

/**
 * 탭을 `target` 보기에 놓으면 일어날 일. `null`이면 놓을 자리가 아니다.
 *
 * - 이미 그 보기에 있는 탭, 양쪽에 떠 있는 탭은 옮길 곳이 없다.
 * - `copy`(Ctrl이나 Alt를 누른 채 놓기)는 옮기지 않고 양쪽에 띄운다.
 * - 분할이 닫혀 있고 창에 탭이 하나뿐이면 옮겨도 왼쪽이 비어 그대로다. 나누는 길은 양쪽에
 *   띄우는 것뿐이라 그렇게 한다.
 */
export function viewDropAction(drag: {
	tabView: TabView | 'both';
	target: TabView;
	splitOpen: boolean;
	tabCount: number;
	copy: boolean;
}): 'move' | 'clone' | null {
	if (drag.tabView === 'both' || drag.tabView === drag.target) return null;
	if (drag.copy) return 'clone';
	if (!drag.splitOpen && drag.tabCount < 2) return 'clone';
	return 'move';
}

/**
 * 탭 줄 위에서 놓을 때 끼어들 자리: 포인터에 가장 가까운 탭과, 그 탭의 앞인지 뒤인지.
 * `slots`는 그 줄의 탭들이 차지한 자리다. 탭이 없으면 `null`.
 */
export function insertionPoint(
	slots: readonly TabSlot[],
	point: { x: number; y: number },
	axis: TabAxis,
): { index: number; after: boolean } | null {
	let best: { index: number; after: boolean } | null = null;
	let minDist = Infinity;
	slots.forEach((slot, index) => {
		const center = axis === 'x' ? slot.left + slot.width / 2 : slot.top + slot.height / 2;
		const offset = (axis === 'x' ? point.x : point.y) - center;
		if (Math.abs(offset) < minDist) {
			minDist = Math.abs(offset);
			best = { index, after: offset > 0 };
		}
	});
	return best;
}
