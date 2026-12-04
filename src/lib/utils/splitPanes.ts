/**
 * 분할 보기의 나눔 막대가 창 폭의 `fraction`만큼 오른쪽으로 간 뒤 왼쪽 보기가 차지할 비율.
 * `fraction`이 음수면 왼쪽으로 간 것이다.
 *
 * 끌기와 화살표 키가 모두 여기를 거친다. 범위(0.1~0.9)는 `TabManager.setSplitRatio`가 잡으므로
 * 결과는 일부러 자르지 않는다.
 */
export function splitRatioAfterMove(startRatio: number, fraction: number): number {
	return startRatio + fraction;
}

/** 화살표 키: 한 번에 5%, 끌기와 같은 단위다. 다른 키는 `null`. */
export function splitRatioAfterKey(ratio: number, key: string): number | null {
	const step = key === 'ArrowLeft' ? -0.05 : key === 'ArrowRight' ? 0.05 : 0;
	if (step === 0) return null;
	return splitRatioAfterMove(ratio, step);
}

/** 포인터: `startX`에서 움직인 거리를 나뉘는 영역의 폭에 대한 비율로 본다. */
export function splitRatioAfterDrag(startRatio: number, startX: number, clientX: number, containerWidth: number): number {
	return splitRatioAfterMove(startRatio, (clientX - startX) / containerWidth);
}
