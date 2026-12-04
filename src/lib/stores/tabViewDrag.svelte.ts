import type { TabView } from './tabs.svelte.js';
import type { TabSlot } from '../utils/tabReorder.js';
import { slotContains, viewUnderPoint } from '../utils/tabViewDrop.js';

/** 지금 놓으면 일어날 일. */
export interface ViewDrop {
	view: TabView;
	action: 'move' | 'clone';
	/** 칠할 영역: 문서 위에서 놓을 때 탭이 차지할 자리. 탭 줄 위에서는 끼어들 자리에 선만 긋는다. */
	box: TabSlot | null;
	/** 탭 줄 위에서 놓을 때 끼어들 자리의 탭. 문서 위에서 놓으면 `null`이고 줄 끝으로 간다. */
	near: string | null;
	after: boolean;
}

/** 보기 하나의 탭 줄. 반대쪽 줄에서 끌려 온 탭이 놓일 수 있는 자리다. */
export interface ViewStrip {
	view: TabView;
	rect(): TabSlot;
	insertionAt(point: { x: number; y: number }): { near: string; after: boolean } | null;
}

/**
 * 분할 보기의 배치를 탭 줄과 문서 영역이 주고받는 곳.
 *
 * 탭을 끄는 쪽은 탭 줄(`TabList`)이고 놓는 자리는 문서 영역(`MarkdownViewer`)이나 반대쪽 탭 줄이라
 * 서로를 모른다. 문서 영역은 두 보기의 자리(`views`)와 나눔 막대의 자리(`splitEdge`)를 알리고,
 * 보기별 탭 줄은 자기 자리를 걸어 둔다(`registerStrip`). 끄는 탭 줄은 그 답으로 `drop`을 채우고,
 * 문서 영역과 놓일 탭 줄이 `drop`을 보고 놓일 자리를 표시한다.
 */
class TabViewDrag {
	drop = $state<ViewDrop | null>(null);
	/** 나눔 막대의 왼쪽 끝과 폭(화면 좌표). 제목 표시줄의 탭 줄이 이 자리에서 갈린다. */
	splitEdge = $state<{ left: number; width: number } | null>(null);
	/** 두 보기가 화면에서 차지하는 자리. 문서가 떠 있지 않으면 걸려 있지 않다. */
	views: (() => { left: TabSlot | null; right: TabSlot | null; ratio: number }) | null = null;
	private strips = new Set<ViewStrip>();

	registerStrip(strip: ViewStrip): () => void {
		this.strips.add(strip);
		return () => {
			this.strips.delete(strip);
		};
	}

	/** 포인터 아래의, `from` 보기가 아닌 탭 줄. 거기에 놓으면 끼어들 자리와 함께 답한다. */
	stripAt(point: { x: number; y: number }, from: TabView | undefined): Omit<ViewDrop, 'action'> | null {
		for (const strip of this.strips) {
			if (strip.view === from || !slotContains(strip.rect(), point)) continue;
			const insertion = strip.insertionAt(point);
			return { view: strip.view, box: null, near: insertion?.near ?? null, after: insertion?.after ?? true };
		}
		return null;
	}

	/** 포인터 아래의 보기(문서 영역). */
	viewAt(point: { x: number; y: number }): Omit<ViewDrop, 'action'> | null {
		const views = this.views?.();
		const hit = views ? viewUnderPoint(point, views, views.ratio) : null;
		return hit ? { ...hit, near: null, after: true } : null;
	}
}

export const tabViewDrag = new TabViewDrag();
