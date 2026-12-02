import assert from 'node:assert/strict';
import { afterEach, describe, test, vi } from 'vitest';
import { commitPreviewTasks, startTaskDrag, taskSourceLine, type TaskChange } from '../src/lib/utils/taskDrag.js';

// 할 일 체크박스를 끌어서 여러 개를 한 번에 바꾼다. jsdom에는 배치가 없으므로
// 상자마다 세로 20px짜리 자리를 만들어 준다(i번째 상자의 가운데는 i*20+10).
function list(states: readonly boolean[]) {
	document.body.innerHTML = '<ul>' + states.map((checked, i) =>
		`<li data-sourcepos="${i + 3}:1-${i + 3}:9"><input type="checkbox" data-task-checkbox${checked ? ' checked' : ''}> item ${i}</li>`).join('') + '</ul>';
	const boxes = Array.from(document.querySelectorAll<HTMLInputElement>('input'));
	boxes.forEach((box, i) => vi.spyOn(box, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, i * 20, 16, 16)));
	return boxes;
}
const checked = (boxes: readonly HTMLInputElement[]) => boxes.map(box => box.checked);
const mouse = (type: string, y: number, target: EventTarget = window) =>
	target.dispatchEvent(new MouseEvent(type, { clientX: 5, clientY: y, button: 0, bubbles: true, cancelable: true }));

function drag(boxes: HTMLInputElement[], commit: (changes: readonly TaskChange[]) => boolean | Promise<boolean> = () => true) {
	const calls: (readonly TaskChange[])[] = [];
	boxes[0].ownerDocument.body.addEventListener('mousedown', event => {
		startTaskDrag(event, { boxes: () => boxes, commit: changes => { calls.push(changes); return commit(changes); } });
	}, { once: true });
	return calls;
}

afterEach(() => {
	vi.restoreAllMocks();
	document.body.innerHTML = '';
});

describe('dragging across task checkboxes', () => {
	test('every box from the pressed one to the pointer takes the state the pressed box changes to', () => {
		const boxes = list([false, true, false, false]);
		const calls = drag(boxes);
		mouse('mousedown', 10, boxes[0]);
		assert.deepEqual(checked(boxes), [true, true, false, false]);
		mouse('mousemove', 50);
		assert.deepEqual(checked(boxes), [true, true, true, false]);
		mouse('mouseup', 50);
		// 이미 그 상태였던 상자는 바뀐 것으로 치지 않는다.
		assert.deepEqual(calls.map(changes => changes.map(c => [boxes.indexOf(c.box), c.checked])), [[[0, true], [2, true]]]);
	});

	test('boxes the drag leaves again go back to what they were', () => {
		const boxes = list([true, false, true, true]);
		const calls = drag(boxes);
		mouse('mousedown', 70, boxes[3]);
		mouse('mousemove', 10);
		assert.deepEqual(checked(boxes), [false, false, false, false]);
		mouse('mousemove', 50);
		assert.deepEqual(checked(boxes), [true, false, false, false]);
		mouse('mouseup', 50);
		assert.deepEqual(calls[0].map(c => [boxes.indexOf(c.box), c.checked]), [[2, false], [3, false]]);
	});

	test('a press without a drag changes only that box, and the click that follows does not flip it back', () => {
		const boxes = list([false, false]);
		const calls = drag(boxes);
		mouse('mousedown', 30, boxes[1]);
		mouse('mouseup', 30);
		// 브라우저는 놓은 뒤 상자에 click을 보내 한 번 더 뒤집으려 한다.
		const click = new MouseEvent('click', { bubbles: true, cancelable: true });
		boxes[1].dispatchEvent(click);
		assert.ok(click.defaultPrevented);
		assert.deepEqual(checked(boxes), [false, true]);
		assert.equal(calls.length, 1);
	});

	test('Escape puts every box back and saves nothing', () => {
		const boxes = list([false, false, false]);
		const calls = drag(boxes);
		mouse('mousedown', 10, boxes[0]);
		mouse('mousemove', 50);
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
		mouse('mouseup', 50);
		assert.deepEqual(checked(boxes), [false, false, false]);
		assert.equal(calls.length, 0);
	});

	test('a save that fails puts the boxes back', async () => {
		const boxes = list([false, false]);
		drag(boxes, () => Promise.resolve(false));
		mouse('mousedown', 10, boxes[0]);
		mouse('mousemove', 30);
		mouse('mouseup', 30);
		await new Promise(resolve => setTimeout(resolve, 0));
		assert.deepEqual(checked(boxes), [false, false]);
	});

	test('a press with a modifier or on something that is not a listed box is left alone', () => {
		const boxes = list([false]);
		const shifted = new MouseEvent('mousedown', { button: 0, shiftKey: true, cancelable: true });
		assert.equal(startTaskDrag(shifted, { boxes: () => boxes, commit: () => true }), false);
		const other = new MouseEvent('mousedown', { button: 0, cancelable: true });
		document.body.dispatchEvent(other);
		assert.equal(startTaskDrag(other, { boxes: () => boxes, commit: () => true }), false);
		assert.equal(other.defaultPrevented, false);
	});
});

describe('preview task commits', () => {
	test('the changed boxes are written by source line and their items marked done', async () => {
		const boxes = list([false, true]);
		const write = vi.fn((states: ReadonlyMap<number, boolean>) => Promise.resolve(states.size > 0));
		assert.equal(taskSourceLine(boxes[1]), 4);
		assert.equal(await commitPreviewTasks([{ box: boxes[0], checked: true }, { box: boxes[1], checked: false }], write), true);
		assert.deepEqual([...write.mock.calls[0][0]], [[3, true], [4, false]]);
		assert.deepEqual(boxes.map(box => box.closest('li')!.classList.contains('task-done')), [true, false]);
	});

	test('a box with no source line or a refused write changes nothing', async () => {
		const boxes = list([false]);
		boxes[0].closest('li')!.removeAttribute('data-sourcepos');
		const write = vi.fn(() => Promise.resolve(true));
		assert.equal(await commitPreviewTasks([{ box: boxes[0], checked: true }], write), false);
		assert.equal(write.mock.calls.length, 0);
		const refused = list([false]);
		assert.equal(await commitPreviewTasks([{ box: refused[0], checked: true }], () => Promise.resolve(false)), false);
		assert.equal(refused[0].closest('li')!.classList.contains('task-done'), false);
	});
});
