/*
 * 할 일 체크박스를 끌어서 여러 개를 한 번에 바꾼다.
 *
 * 체크박스 하나를 누르면 그 상자가 바뀔 상태(지금의 반대)가 정해지고, 누른 채 위아래로 끌면
 * 누른 상자부터 포인터에 가장 가까운 상자까지가 모두 그 상태가 된다. 다시 끌어 범위에서 빠진 상자는
 * 원래대로 돌아가므로, 놓기 전까지는 얼마든지 고칠 수 있다. 놓으면 바뀐 상자들을 한 번에 저장하고,
 * Esc를 누르면 모두 되돌린다. 끌지 않고 누르기만 하면 그 상자 하나만 바뀐다(평소의 클릭과 같다).
 *
 * 미리보기와 실시간 편집기가 함께 쓴다. 저장은 각자 `commit`으로 한다.
 */

export type TaskChange = { readonly box: HTMLInputElement; readonly checked: boolean };

export type TaskDragOptions = {
	/** 함께 바꿀 수 있는 체크박스. 문서 순서대로. */
	boxes(): HTMLInputElement[];
	/** 놓았을 때 바뀐 상자들. false를 돌려주면(저장하지 못하면) 모두 되돌린다. */
	commit(changes: readonly TaskChange[]): boolean | Promise<boolean>;
};

/** 포인터가 화면 끝에 닿았을 때 한 번에 굴리는 거리의 한계. */
const SCROLL_STEP = 40;
const SCROLL_EDGE = 16;

function scrollParent(element: Element): HTMLElement | null {
	for (let node = element.parentElement; node; node = node.parentElement) {
		if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
	}
	return null;
}

/** 세로로 포인터에 가장 가까운 상자의 번호. */
function nearest(boxes: readonly HTMLInputElement[], y: number): number {
	let best = 0;
	let distance = Infinity;
	boxes.forEach((box, i) => {
		const rect = box.getBoundingClientRect();
		const d = Math.abs((rect.top + rect.bottom) / 2 - y);
		if (d < distance) {
			best = i;
			distance = d;
		}
	});
	return best;
}

/**
 * 체크박스 위의 mousedown에서 부른다. 끌기를 시작했으면 true.
 * 기본 동작(클릭으로 바뀌는 것)은 이 함수가 맡으므로, 뒤따르는 click은 막는다.
 */
export function startTaskDrag(event: MouseEvent, options: TaskDragOptions): boolean {
	if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return false;
	const boxes = options.boxes();
	const start = boxes.indexOf(event.target as HTMLInputElement);
	if (start < 0 || boxes[start].disabled) return false;
	event.preventDefault();
	const original = boxes.map(box => box.checked);
	const value = !original[start];
	const scroller = scrollParent(boxes[start]);

	const show = (current: number) => {
		const low = Math.min(start, current);
		const high = Math.max(start, current);
		boxes.forEach((box, i) => {
			if (!box.disabled) box.checked = i >= low && i <= high ? value : original[i];
		});
	};
	const revert = () => boxes.forEach((box, i) => { box.checked = original[i]; });

	// 놓을 때 포인터가 상자 위에 있으면 브라우저가 click으로 상자를 한 번 더 뒤집는다. 그 click 하나는 막는다.
	const swallowClick = () => {
		const block = (e: MouseEvent) => {
			if (e.target instanceof HTMLInputElement && e.target.type === 'checkbox') e.preventDefault();
		};
		window.addEventListener('click', block, true);
		setTimeout(() => window.removeEventListener('click', block, true), 0);
	};

	const move = (e: MouseEvent) => {
		if (scroller) {
			const box = scroller.getBoundingClientRect();
			if (e.clientY > box.bottom - SCROLL_EDGE) scroller.scrollTop += Math.min(SCROLL_STEP, e.clientY - box.bottom + SCROLL_EDGE);
			else if (e.clientY < box.top + SCROLL_EDGE) scroller.scrollTop -= Math.min(SCROLL_STEP, box.top + SCROLL_EDGE - e.clientY);
		}
		show(nearest(boxes, e.clientY));
	};
	const finish = () => {
		window.removeEventListener('mousemove', move);
		window.removeEventListener('mouseup', up);
		window.removeEventListener('keydown', key, true);
		swallowClick();
	};
	const up = () => {
		finish();
		const changes = boxes.flatMap((box, i) => box.checked !== original[i] ? [{ box, checked: box.checked }] : []);
		if (!changes.length) return;
		void Promise.resolve(options.commit(changes)).then(ok => { if (!ok) revert(); }, revert);
	};
	const key = (e: KeyboardEvent) => {
		if (e.key !== 'Escape') return;
		e.preventDefault();
		e.stopPropagation();
		finish();
		revert();
	};

	show(start);
	window.addEventListener('mousemove', move);
	window.addEventListener('mouseup', up);
	window.addEventListener('keydown', key, true);
	return true;
}

/** 미리보기 체크박스가 나타내는 원문 줄. 렌더러가 목록 항목에 적은 `data-sourcepos`에서 읽는다. */
export function taskSourceLine(box: HTMLInputElement): number | null {
	const line = Number(box.closest('li')?.getAttribute('data-sourcepos')?.match(/^(\d+):/)?.[1]);
	return Number.isInteger(line) && line >= 1 ? line : null;
}

/**
 * 미리보기에서 바꾼 상자들을 원문에 적는다. `write`는 줄 번호별 상태를 받아 원문을 고치고 저장한다.
 * 적었으면 항목에 완료 표시(`task-done`)를 맞추고 true를 돌려준다.
 */
export async function commitPreviewTasks(
	changes: readonly TaskChange[],
	write: (states: ReadonlyMap<number, boolean>) => Promise<boolean>,
): Promise<boolean> {
	const states = new Map<number, boolean>();
	for (const { box, checked } of changes) {
		const line = taskSourceLine(box);
		if (line === null) return false;
		states.set(line, checked);
	}
	if (!(await write(states))) return false;
	for (const { box, checked } of changes) box.closest('li')?.classList.toggle('task-done', checked);
	return true;
}
