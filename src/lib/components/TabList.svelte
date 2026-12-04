<script lang="ts">
	import { type Tab as TabData, type TabView, tabManager } from '../stores/tabs.svelte.js';
	import Tab from './Tab.svelte';
	import ContextMenu, { type ContextMenuItem } from './ContextMenu.svelte';
	import { t } from '../utils/i18n.js';
	import { settings } from '../stores/settings.svelte.js';
	import { emitToWindow } from '../windowEvents.js';
	import { getCurrentWindow } from '@tauri-apps/api/window';
	import { modifierFor, shortcutLabel } from '../utils/shortcuts.js';
	import { tabListMenuItems } from '../utils/tabContextMenu.js';
	import { duplicateNameSuffixes } from '../utils/duplicateTabNames.js';
	import { closestSlotIndex } from '../utils/tabReorder.js';
	import { insertionPoint, isOffStrip, viewDropAction } from '../utils/tabViewDrop.js';
	import { tabViewDrag, type ViewDrop } from '../stores/tabViewDrag.svelte.js';
	import { isHomePath } from '../utils/homeTab.js';

	import { flip } from 'svelte/animate';
	import { tick, untrack } from 'svelte';

	let {
		onnewTab,
		showHome = false,
		ontabclick,
		oncloseTab,
		orientation = 'horizontal',
		view,
		inPane = false,
	} = $props<{
		onnewTab: () => void;
		showHome?: boolean;
		ontabclick?: () => void;
		oncloseTab?: (id: string) => void;
		/** `vertical` lists the tabs down the tab column instead of across the title bar (#884). */
		orientation?: 'horizontal' | 'vertical';
		/** 분할 보기의 어느 쪽 탭 줄인지. 없으면 창의 모든 탭을 보인다. */
		view?: TabView;
		/** 제목 표시줄 밖에 놓인 탭 줄. 창을 끄는 영역이 아니다. */
		inPane?: boolean;
	}>();

	const tabs = $derived(view ? tabManager.tabsIn(view) : tabManager.tabs);
	const activeId = $derived(view ? tabManager.activeIdIn(view) : tabManager.activeTabId);

	const vertical = $derived(orientation === 'vertical');
	const axis = $derived(vertical ? 'y' : 'x');

	// Which tabs need a folder to be told apart, recomputed as the strip
	// changes: a suffix is a fact about the SET of open tabs, not about any one
	// of them, so it cannot live on the tab the way `title` does (#727).
	const folderSuffixes = $derived(
		settings.showFolderForDuplicateNames ? duplicateNameSuffixes(tabManager.tabs) : new Map<string, string>(),
	);

	let scrollContainer = $state<HTMLElement | null>(null);
	let wrapperEl = $state<HTMLElement | null>(null);

	/** 이 줄의 탭들이 화면에서 차지한 자리, 탭 순서대로. */
	function tabSlots(): DOMRect[] {
		return Array.from(scrollContainer?.children ?? [])
			.filter((child) => child.classList.contains('tab-item-wrapper'))
			.map((child) => child.getBoundingClientRect());
	}

	// 보기의 탭 줄은 반대쪽 줄에서 끌려 온 탭이 놓일 자리다. 줄 전체(빈 자리 포함)가 놓을 자리이고,
	// 포인터에 가장 가까운 탭의 앞이나 뒤에 끼어든다.
	$effect(() => {
		const strip = wrapperEl;
		if (!view || !strip) return;
		return tabViewDrag.registerStrip({
			view,
			rect: () => strip.getBoundingClientRect(),
			insertionAt: (point) => {
				const at = insertionPoint(tabSlots(), point, axis);
				const near = at ? tabs[at.index] : undefined;
				return at && near ? { near: near.id, after: at.after } : null;
			},
		});
	});
	// 이 줄에 놓일 때 끼어들 자리. 그 탭의 가장자리에 선을 긋는다.
	const insertion = $derived(view !== undefined && tabViewDrag.drop?.view === view ? tabViewDrag.drop : null);

	// Drag state
	let draggingId = $state<string | null>(null);
	let justDragged = false;
	// 끄는 탭이 탭 줄을 벗어났는지. 벗어나면 탭은 줄에 매이지 않고 포인터를 따라다닌다.
	let offStrip = $state(false);
	const floating = $derived(offStrip || tabViewDrag.drop !== null);
	let dragState = $state<{
		startX: number;
		startY: number;
		currentX: number;
		currentY: number;
		initialRect: DOMRect;
		tab: TabData;
		isDragging: boolean;
		/** 끌기 시작할 때 창 전체 탭 순서에서의 자리. 줄을 떠나면 여기로 되돌린다. */
		originIndex: number;
	} | null>(null);

	let tabListContextMenu = $state<{
		show: boolean;
		x: number;
		y: number;
		items: ContextMenuItem[];
	}>({
		show: false,
		x: 0,
		y: 0,
		items: [],
	});

	function selectTab(tab: TabData) {
		if (justDragged) return;
		tabManager.setActive(tab.id, view);
		ontabclick?.();
	}

	function handleMouseDown(e: MouseEvent, tab: TabData, element: HTMLElement) {
		if (e.button !== 0) return;
		e.stopPropagation();
		e.preventDefault();

		// The wrapper is as tall as the title bar; the drag proxy has to line up
		// with the tab drawn inside it.
		const rect = (element.firstElementChild ?? element).getBoundingClientRect();
		dragState = {
			startX: e.clientX,
			startY: e.clientY,
			currentX: e.clientX,
			currentY: e.clientY,
			initialRect: rect,
			tab: tab,
			isDragging: false,
			originIndex: tabManager.tabs.findIndex((t) => t.id === tab.id),
		};

		window.addEventListener('mousemove', handleWindowMouseMove);
		window.addEventListener('mouseup', handleWindowMouseUp);
		window.addEventListener('keydown', handleDragKeyDown, true);
	}

	function handleWindowMouseMove(e: MouseEvent) {
		if (!dragState || !scrollContainer) return;

		if (!dragState.isDragging) {
			// 줄을 따라 끌든 줄 밖으로 끌어내든 5px을 넘으면 끌기다.
			const moved = Math.max(Math.abs(e.clientX - dragState.startX), Math.abs(e.clientY - dragState.startY));
			if (moved > 5) {
				dragState.isDragging = true;
				draggingId = dragState.tab.id;
				document.body.classList.add('tab-dragging');
			} else {
				return;
			}
		}

		dragState.currentX = e.clientX;
		dragState.currentY = e.clientY;

		// 줄 밖으로 끌어낸 탭은 포인터를 따라다닌다. 반대쪽 보기의 문서나 탭 줄 위에 있으면 놓을 때
		// 그 보기로 간다. 그동안은 이 줄을 굴리거나 순서를 바꾸지 않는다.
		const point = { x: e.clientX, y: e.clientY };
		offStrip = isOffStrip(point, (wrapperEl ?? scrollContainer).getBoundingClientRect(), axis);
		tabViewDrag.drop = viewDropAt(e, point);
		document.body.classList.toggle('tab-drag-copy', tabViewDrag.drop?.action === 'clone');
		if (floating) {
			// 줄을 떠나는 길에 순서가 바뀌었으면 되돌린다: 비스듬히 끌어낸 탭이 제 줄을 흩뜨려 놓고
			// 가면, 놓지 않고 돌아오거나 양쪽에 띄웠을 때 엉뚱한 자리에 남는다.
			const current = tabManager.tabs.findIndex((t) => t.id === dragState?.tab.id);
			if (current !== -1 && dragState.originIndex !== -1 && current !== dragState.originIndex) {
				tabManager.reorderTabs(current, dragState.originIndex);
			}
			return;
		}

		const containerRect = scrollContainer.getBoundingClientRect();
		const scrollZone = 50;
		if (vertical) {
			if (e.clientY < containerRect.top + scrollZone) {
				scrollContainer.scrollTop -= 10;
			} else if (e.clientY > containerRect.bottom - scrollZone) {
				scrollContainer.scrollTop += 10;
			}
		} else if (e.clientX < containerRect.left + scrollZone) {
			scrollContainer.scrollLeft -= 10;
		} else if (e.clientX > containerRect.right - scrollZone) {
			scrollContainer.scrollLeft += 10;
		}

		const children = Array.from(scrollContainer.children) as HTMLElement[];
		const slots = children.map((child) => (child.classList.contains('tab-item-wrapper') ? child.getBoundingClientRect() : null));
		const closestIndex = closestSlotIndex(slots, { x: e.clientX, y: e.clientY }, axis);

		if (closestIndex !== -1) {
			// 이 줄의 자리(`closestIndex`)를 창 전체 탭 순서의 자리로 바꿔 옮긴다.
			const globalIndex = (tab: TabData | undefined) => (tab ? tabManager.tabs.findIndex((t) => t.id === tab.id) : -1);
			const from = globalIndex(tabs.find((t) => t.id === draggingId));
			const to = globalIndex(tabs[closestIndex]);
			if (from !== -1 && to !== -1 && from !== to) {
				tabManager.reorderTabs(from, to);
			}
		}
	}

	/** 끌고 있는 탭을 포인터 자리에 놓으면 일어날 일. 놓을 자리가 아니면 `null`. */
	function viewDropAt(e: MouseEvent, point: { x: number; y: number }): ViewDrop | null {
		const tab = dragState?.tab;
		if (!tab || isHomePath(tab.path)) return null;
		// 반대쪽 탭 줄은 같은 높이에 있어서(제목 표시줄) 줄을 벗어나지 않고도 닿는다.
		const hit = tabViewDrag.stripAt(point, view) ?? (offStrip ? tabViewDrag.viewAt(point) : null);
		if (!hit) return null;
		const action = viewDropAction({
			tabView: tab.view,
			target: hit.view,
			splitOpen: tabManager.splitOpen,
			tabCount: tabManager.tabs.length,
			copy: e.ctrlKey || e.altKey,
		});
		if (!action) return null;
		// 양쪽에 띄우는 탭은 자리를 옮기지 않으므로 끼어들 자리도 없다.
		return action === 'clone' ? { ...hit, action, near: null } : { ...hit, action };
	}

	function endDrag() {
		tabViewDrag.drop = null;
		offStrip = false;
		draggingId = null;
		dragState = null;
		document.body.classList.remove('tab-dragging', 'tab-drag-copy');
		window.removeEventListener('mousemove', handleWindowMouseMove);
		window.removeEventListener('mouseup', handleWindowMouseUp);
		window.removeEventListener('keydown', handleDragKeyDown, true);
	}

	// Esc는 끌기를 그만둔다. 탭은 제자리에 남는다.
	function handleDragKeyDown(e: KeyboardEvent) {
		if (e.key !== 'Escape' || !dragState?.isDragging) return;
		e.preventDefault();
		e.stopPropagation();
		endDrag();
	}

	function handleWindowMouseUp() {
		// 반대쪽 보기에 놓았다: 탭 메뉴의 "오른쪽 화면으로 이동", "오른쪽 화면에도 열기"와 같은 길로 보낸다.
		// 문서 위에 놓은 탭은 그 보기의 줄 끝으로, 탭 줄 위에 놓은 탭은 가리킨 자리로 간다.
		const drop = tabViewDrag.drop;
		const dropped = dragState?.tab;
		if (drop && dropped) {
			void emitToWindow(
				getCurrentWindow().label,
				drop.action === 'clone' ? 'menu-tab-clone-view' : 'menu-tab-move-view',
				drop.action === 'clone'
					? { tabId: dropped.id, ...(view && { view }) }
					: { tabId: dropped.id, ...(view && { view }), near: drop.near, after: drop.after },
			);
		}

		if (dragState?.isDragging) {
			justDragged = true;
			setTimeout(() => {
				justDragged = false;
			}, 50);
		}

		endDrag();
	}

	/*
	 * Reveal the active tab only when it is out of view. Centring it on every
	 * switch scrolled the strip back while the tabs were still sliding into a
	 * closed tab's gap. `offsetLeft` ignores that slide's transform.
	 */
	$effect(() => {
		revealTab(tabs.findIndex((t) => t.id === activeId));
	});

	/*
	 * A flashed tab (#1087) is revealed as the active one is, without being
	 * activated. The class comes off first so a second flash restarts it.
	 */
	let flashingId = $state<string | null>(null);
	$effect(() => {
		const flash = tabManager.flashedTab;
		if (!flash || Date.now() - flash.at > 700) return;
		untrack(() => revealTab(tabs.findIndex((t) => t.id === flash.id)));
		flashingId = null;
		const start = requestAnimationFrame(() => (flashingId = flash.id));
		const stop = setTimeout(() => (flashingId = null), 700);
		return () => {
			cancelAnimationFrame(start);
			clearTimeout(stop);
		};
	});

	function revealTab(index: number) {
		const strip = scrollContainer;
		if (index === -1 || !strip || draggingId) return;
		tick().then(() => {
			const el = strip.children[index] as HTMLElement | undefined;
			if (!el) return;
			// Each side's own padding: counting padding the strip lacks scrolled it mid-flip.
			const pad = getComputedStyle(strip);
			if (vertical) {
				const top = el.offsetTop - strip.offsetTop - parseFloat(pad.paddingTop);
				const bottom = el.offsetTop - strip.offsetTop + el.offsetHeight + parseFloat(pad.paddingBottom);
				const targetTop = top < strip.scrollTop ? top : bottom > strip.scrollTop + strip.clientHeight ? bottom - strip.clientHeight : null;
				if (targetTop === null) return;
				strip.scrollTo({ top: targetTop, behavior: settings.animateJumpScroll ? 'smooth' : 'instant' });
				return;
			}
			const left = el.offsetLeft - strip.offsetLeft - parseFloat(pad.paddingLeft);
			const right = el.offsetLeft - strip.offsetLeft + el.offsetWidth + parseFloat(pad.paddingRight);
			const target = left < strip.scrollLeft ? left : right > strip.scrollLeft + strip.clientWidth ? right - strip.clientWidth : null;
			if (target === null) return;
			// 'instant', not 'auto': the strip's CSS `scroll-behavior: smooth` animates 'auto'.
			strip.scrollTo({ left: target, behavior: settings.animateJumpScroll ? 'smooth' : 'instant' });
		});
	}

	function handleContainerContextMenu(e: MouseEvent) {
		if (e.target !== e.currentTarget && !(e.target as HTMLElement).classList.contains('tab-list-spacer')) return;
		e.preventDefault();

		tabListContextMenu = {
			show: true,
			x: e.clientX,
			y: e.clientY,
			items: tabListMenuItems(settings.language, settings.osType, (event) => emitToWindow(getCurrentWindow().label, event)),
		};
	}
</script>

<div bind:this={wrapperEl} class="tab-list-wrapper" class:vertical class:unfocused={view !== undefined && tabManager.focusedView !== view}>
	<div class="scroll-viewport">
		<!-- The column is not part of the title bar, so it is not a window drag region. -->
		<div
			bind:this={scrollContainer}
			class="tab-list-container"
			data-tauri-drag-region={vertical || inPane ? undefined : true}
			role="tablist"
			aria-orientation={orientation}
			tabindex="-1"
			oncontextmenu={handleContainerContextMenu}
			onwheel={(e) => {
				// A vertical column scrolls natively; only the strip turns the wheel sideways.
				if (!vertical && e.deltaY !== 0) {
					e.preventDefault();
					e.currentTarget.scrollLeft += e.deltaY;
				}
			}}>
			{#each tabs as tab (tab.id)}
				<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<div
					class="tab-item-wrapper"
					animate:flip={{ duration: 200 }}
					role="listitem"
					class:drag-opacity={draggingId === tab.id && !floating}
					class:drag-origin={draggingId === tab.id && floating}
					class:insert-before={insertion?.near === tab.id && !insertion.after}
					class:insert-after={insertion?.near === tab.id && insertion.after}
					class:tab-flash={flashingId === tab.id}
					onmousedown={(e) => handleMouseDown(e, tab, e.currentTarget as HTMLElement)}
					onclick={(e) => {
						// Only reachable when maximized, where the wrapper reaches up to
						// the screen edge (#823). Clicks inside the tab are the tab's own.
						if (e.target === e.currentTarget) selectTab(tab);
					}}>
					<Tab
						{tab}
						{vertical}
						{view}
						folderSuffix={folderSuffixes.get(tab.id)}
						isActive={!showHome && activeId === tab.id}
						onclick={() => selectTab(tab)}
						onclose={() => oncloseTab?.(tab.id)} />
				</div>
			{/each}
		</div>

		{#if draggingId && dragState}
			<div
				class="drag-proxy"
				class:floating
				class:inserting={tabViewDrag.drop?.near != null}
				style:left="{dragState.initialRect.left + (vertical && !floating ? 0 : dragState.currentX - dragState.startX)}px"
				style:top="{dragState.initialRect.top + (vertical || floating ? dragState.currentY - dragState.startY : 0)}px"
				style:width={vertical ? `${dragState.initialRect.width}px` : null}>
				<Tab tab={dragState.tab} {vertical} folderSuffix={folderSuffixes.get(dragState.tab.id)} isActive={!showHome && activeId === dragState.tab.id} onclick={() => {}} onclose={() => {}} />
			</div>
		{/if}
	</div>

	<button class="new-tab-btn" onclick={onnewTab} onmousedown={(e) => e.preventDefault()} title={`${t('tooltip.newTab', settings.language)} (${shortcutLabel('file-new', modifierFor(settings.osType))})`}>
		<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
			><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
	</button>

	{#if !vertical}
		<div class="tab-list-spacer" data-tauri-drag-region={inPane ? undefined : true}></div>
	{/if}
</div>

<style>
	.tab-list-wrapper {
		--tab-radius: 4px;
		display: flex;
		align-items: center;
		height: 100%;
		overflow: hidden;
		flex: 1;
		min-width: 0;
	}

	.scroll-viewport {
		position: relative;
		display: flex;
		flex: 0 1 auto;
		height: 100%;
		overflow: hidden;
		min-width: 0;
		max-width: 100%;
	}

	.tab-list-container {
		display: flex;
		flex-direction: row;
		align-items: center;
		overflow-x: auto;
		overflow-y: hidden;
		gap: 4px;
		height: 100%;
		padding-left: 10px;
		scroll-behavior: smooth;

		scrollbar-width: none;
		-ms-overflow-style: none;
	}

	.tab-list-container::-webkit-scrollbar {
		display: none;
	}

	.new-tab-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		margin: 4px 4px 4px 4px;
		border: none;
		background: transparent;
		color: var(--color-fg-muted);
		border-radius: 8px;
		cursor: pointer;
		flex-shrink: 0;
		transition:
			background 0.1s,
			color 0.1s;
		z-index: 21;
	}

	.new-tab-btn:hover {
		background: var(--color-neutral-muted);
		color: var(--color-fg-default);
	}

	.tab-list-spacer {
		flex: 1;
		height: 100%;
		min-width: 20px;
	}

	.tab-item-wrapper {
		transition: opacity 0.1s;
		border-radius: var(--tab-radius);
	}

	/* "Already open here" (#1087): a short accent wash behind the tab. */
	.tab-item-wrapper.tab-flash {
		animation: tab-flash 700ms ease-out;
	}

	@keyframes tab-flash {
		0%,
		30% {
			background-color: color-mix(in srgb, var(--color-accent-emphasis) 30%, transparent);
		}
		100% {
			background-color: transparent;
		}
	}

	/* No motion: the same highlight, held still for as long as the class is on. */
	@media (prefers-reduced-motion: reduce) {
		.tab-item-wrapper.tab-flash {
			animation: none;
			background-color: color-mix(in srgb, var(--color-accent-emphasis) 30%, transparent);
		}
	}

	/* Maximized on Windows/Linux, the strip above a tab is the screen's top
	   edge. Give it to the tab, as Chrome does, so a flick to the edge picks the
	   tab instead of dragging the window (#823). Only the top strip: the one
	   below is not an edge and stays drag region, as do restored windows. */
	:global(.custom-title-bar.maximized) .tab-item-wrapper {
		position: relative;
	}

	:global(.custom-title-bar.maximized) .tab-item-wrapper::before {
		content: '';
		position: absolute;
		bottom: 100%;
		inset-inline: 0;
		height: 100%;
	}

	/* 분할 보기에서 포커스가 없는 쪽의 고른 탭은 흐리게 보인다. */
	.tab-list-wrapper.unfocused :global(.tab.active) {
		opacity: 0.6;
	}

	.tab-item-wrapper.drag-opacity {
		opacity: 0;
		pointer-events: none;
	}

	/* 줄 밖으로 끌려 나간 탭의 원래 자리. 놓을 곳이 아니면 여기로 돌아온다. */
	.tab-item-wrapper.drag-origin {
		opacity: 0.35;
		pointer-events: none;
	}

	/* 반대쪽 줄에서 끌려 온 탭이 끼어들 자리. 탭의 가장자리 안쪽에 선을 긋는다:
	   줄의 마지막 탭 바깥은 줄이 잘라 내는 자리라서 선이 보이지 않는다. */
	.tab-item-wrapper.insert-before,
	.tab-item-wrapper.insert-after {
		position: relative;
	}

	.tab-item-wrapper.insert-before::after,
	.tab-item-wrapper.insert-after::after {
		content: '';
		position: absolute;
		top: 6px;
		bottom: 6px;
		width: 2px;
		border-radius: 1px;
		background: var(--color-accent-fg);
	}

	.tab-item-wrapper.insert-before::after {
		left: 0;
	}

	.tab-item-wrapper.insert-after::after {
		right: 0;
	}

	.vertical .tab-item-wrapper.insert-before::after,
	.vertical .tab-item-wrapper.insert-after::after {
		top: auto;
		bottom: auto;
		left: 5px;
		right: 5px;
		width: auto;
		height: 2px;
	}

	.vertical .tab-item-wrapper.insert-before::after {
		top: 0;
	}

	.vertical .tab-item-wrapper.insert-after::after {
		bottom: 0;
	}

	/* 끄는 동안에는 어디 위에서든 잡은 손 모양이다. 글자 입력 커서가 비치지 않는다. */
	:global(body.tab-dragging),
	:global(body.tab-dragging *) {
		cursor: grabbing !important;
		user-select: none !important;
	}

	:global(body.tab-drag-copy),
	:global(body.tab-drag-copy *) {
		cursor: copy !important;
	}

	/* Tab column (#884): the same list, stacked, with the new-tab button underneath. */
	.tab-list-wrapper.vertical {
		--tab-radius: 8px;
		flex-direction: column;
		align-items: stretch;
		height: 100%;
		width: 100%;
	}

	.vertical .scroll-viewport {
		flex: 0 1 auto;
		min-height: 0;
		height: auto;
		width: 100%;
	}

	.vertical .tab-list-container {
		flex-direction: column;
		align-items: stretch;
		overflow-x: hidden;
		overflow-y: auto;
		gap: 2px;
		width: 100%;
		height: auto;
		padding: 6px 6px 0 6px;
		box-sizing: border-box;
		scrollbar-width: thin;
	}

	.vertical .tab-list-container::-webkit-scrollbar {
		display: block;
		width: 6px;
	}

	.vertical .tab-list-container::-webkit-scrollbar-thumb {
		background: var(--color-neutral-muted);
		border-radius: 3px;
	}

	.vertical .new-tab-btn {
		align-self: flex-start;
		margin: 4px 6px;
	}

	.drag-proxy {
		position: fixed;
		z-index: 10000;
		pointer-events: none;
		opacity: 0.9;
		will-change: left, top;
		border-radius: var(--tab-radius);
		transition: box-shadow 0.12s ease, transform 0.12s ease;
	}

	/* 줄에서 떨어져 나온 탭은 살짝 떠 보인다. */
	.drag-proxy.floating {
		opacity: 0.96;
		transform: scale(1.03);
		box-shadow: 0 6px 18px rgba(0, 0, 0, 0.22), 0 1px 3px rgba(0, 0, 0, 0.12);
		background: var(--color-canvas-default);
	}

	/* 반대쪽 줄 위에서는 끼어들 자리의 선을 가리지 않게 줄 아래로 내려와 매달린다. */
	.drag-proxy.inserting {
		transform: translateY(22px) scale(0.96);
	}

	@media (prefers-reduced-motion: reduce) {
		.drag-proxy {
			transition: none;
		}
	}
</style>

<ContextMenu {...tabListContextMenu} onhide={() => tabListContextMenu.show = false} />
