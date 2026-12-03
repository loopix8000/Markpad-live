/**
 * 가운데 정렬 툴팁(`translateX(-50%)`)이 창 밖으로 잘리지 않게 옮길 가로 거리.
 *
 * 툴팁은 버튼 가운데에 맞춰 뜨므로, 창 끝에 붙은 버튼(편집기 툴바 접기 버튼 등)에서는
 * 절반이 창 밖으로 나간다. 툴팁 양 끝이 창 가장자리에서 `margin` 안쪽에 오도록
 * 가운데를 옮기고, 창보다 넓으면 창 가운데에 둔다.
 */
export function tooltipShift(center: number, width: number, viewport: number, margin = 8): number {
	const half = width / 2;
	const min = margin + half;
	const max = viewport - margin - half;
	if (max < min) return viewport / 2 - center;
	return Math.min(max, Math.max(min, center)) - center;
}
