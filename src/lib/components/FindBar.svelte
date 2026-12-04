<script lang="ts">
	import { fly } from 'svelte/transition';
	import { tick } from 'svelte';
	import { t } from '../utils/i18n.js';
	import type { LanguageCode } from '../utils/i18n.js';
	import { collapsedFoldsAround } from '../utils/foldState.js';
	import { FOLD_TRANSITION_MS } from '../utils/foldLayout.js';
	import { settings } from '../stores/settings.svelte.js';
	import { jumpScrollBehavior } from '../utils/motion.js';
	import { findMatches, markMatches } from '../utils/findText.js';

	// Stepping between matches is a jump, so it answers the same preference the
	// table of contents and back/forward do.
	const jumpBehavior = $derived(jumpScrollBehavior(settings.animateJumpScroll));

	let {
		open = $bindable(false),
		contentRoot,
		onunfold,
		language,
	} = $props<{
		open: boolean;
		/**
		 * The element holding the document being read — the active tab's
		 * `.markdown-blocks`, not the `.markdown-body` article around it. The
		 * article now holds one such host per open tab and all but one of them
		 * are `display: none`, so a search rooted there would count, highlight
		 * and step through matches in documents the reader cannot see. Find
		 * never needs the scroller: it reveals a match with `scrollIntoView` on
		 * the mark itself.
		 */
		contentRoot: HTMLElement | null;
		/** Open the fold with this key. Only the owner of the fold state can. */
		onunfold?: (key: string) => void;
		/**
		 * Required, and deliberately without a default. `= 'en'` here was a
		 * caller that forgot the prop silently rendering an English find bar in
		 * a Chinese window — the compiler's one chance to catch that, given
		 * away for a default nobody wants.
		 */
		language: LanguageCode;
	}>();

	const FIND_MARK_CLASS = 'markpad-find-match';
	const FIND_MARK_ACTIVE_CLASS = 'active';
	const MAX_MATCHES = 5000;
	const DEBOUNCE_MS = 80;

	// A collapsed fold keeps its text in the DOM behind `height: 0; overflow:
	// hidden`, so matches inside one were counted but could never be shown —
	// a state none of the reference implementations produce. VS Code unfolds
	// the region it navigates into, and Chrome makes `hidden=until-found` and
	// closed `<details>` content matchable precisely because it can reveal it
	// (content the browser cannot reveal, `display: none`, is not matched at
	// all). So the matches stay in the count and the fold opens on the way to
	// them.

	let inputEl = $state<HTMLInputElement>();
	let query = $state('');
	let caseSensitive = $state(false);
	let wholeWord = $state(false);
	let matchCount = $state(0);
	let activeIndex = $state(-1);
	let truncated = $state(false);
	let debounceTimer: ReturnType<typeof setTimeout> | null = null;

	function isHostElement(el: Element | null): boolean {
		if (!el) return false;
		// Skip elements whose text is not user-visible (script/style/noscript,
		// KaTeX's hidden MathML copy of each formula) and our own find marks
		// (to avoid re-walking already-highlighted text).
		// CODE and PRE intentionally NOT skipped: code blocks contain real
		// content the user expects to be searchable, even when highlight.js
		// has wrapped tokens in nested <span>s.
		const tag = el.tagName;
		return (
			tag === 'SCRIPT' ||
			tag === 'STYLE' ||
			tag === 'NOSCRIPT' ||
			el.classList.contains('katex-mathml') ||
			el.classList.contains(FIND_MARK_CLASS)
		);
	}

	function isInsideHost(node: Node, root: Element): boolean {
		let curr: Node | null = node.parentNode;
		while (curr && curr !== root) {
			if (curr.nodeType === Node.ELEMENT_NODE && isHostElement(curr as Element)) return true;
			curr = curr.parentNode;
		}
		return false;
	}

	/**
	 * Opens every collapsed fold between `mark` and the preview root.
	 *
	 * Clearing `is-collapsed` here would work for exactly one frame: the fold
	 * state belongs to the tab, the render re-applies the class from it, and
	 * the outline reads the same set. Asking its owner is what keeps that
	 * bookkeeping the single source of truth — the same reason Chrome fires
	 * `beforematch` before it reveals `hidden=until-found` content.
	 *
	 * This used to say so by building a `MouseEvent` and firing it at the
	 * chevron, so that the viewer's delegated click handler would treat find
	 * like a user. That coupled three modules through a class name and a
	 * synthetic event: the fold key is a string now, and `onunfold` is a
	 * function.
	 */
	function revealFoldsAround(mark: HTMLElement): boolean {
		const root = contentRoot as HTMLElement | null;
		if (!root) return false;

		// Outermost first, so a nested fold is already on screen by the time its
		// own height is measured.
		const folds = collapsedFoldsAround(mark, root);
		for (const fold of folds) onunfold?.(fold.key);
		return folds.length > 0;
	}

	export function clearHighlights() {
		const root = contentRoot as HTMLElement | null;
		if (!root) return;
		const marks = Array.from(
			root.querySelectorAll(`mark.${FIND_MARK_CLASS}`),
		) as HTMLElement[];
		for (const mark of marks) {
			const parent = mark.parentNode;
			if (!parent) continue;
			while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
			parent.removeChild(mark);
			parent.normalize();
		}
	}

	function applyHighlights() {
		if (!contentRoot) {
			matchCount = 0;
			activeIndex = -1;
			truncated = false;
			return;
		}
		clearHighlights();
		if (!query) {
			matchCount = 0;
			activeIndex = -1;
			truncated = false;
			return;
		}

		const root = contentRoot;
		const { matches, truncated: hitCap } = findMatches(
			root,
			query,
			{ caseSensitive, wholeWord },
			(node) => isInsideHost(node, root),
			MAX_MATCHES,
		);
		markMatches(matches, FIND_MARK_CLASS);
		const total = matches.length;

		matchCount = total;
		truncated = hitCap;
		if (total === 0) {
			activeIndex = -1;
		} else {
			activeIndex = 0;
			setActive(0);
		}
	}

	/** The marks of each match, in order: one per text node the match covers. */
	function getMatches(): HTMLElement[][] {
		const root = contentRoot as HTMLElement | null;
		if (!root) return [];
		const groups = new Map<string, HTMLElement[]>();
		for (const mark of root.querySelectorAll<HTMLElement>(`mark.${FIND_MARK_CLASS}`)) {
			const key = mark.dataset.findMatch ?? '';
			const group = groups.get(key);
			if (group) group.push(mark);
			else groups.set(key, [mark]);
		}
		return [...groups.values()];
	}

	function setActive(index: number, scroll: boolean = true) {
		const matches = getMatches();
		if (matches.length === 0) {
			activeIndex = -1;
			return;
		}
		const safe = ((index % matches.length) + matches.length) % matches.length;
		matches.forEach((marks, i) => {
			for (const m of marks) m.classList.toggle(FIND_MARK_ACTIVE_CLASS, i === safe);
		});
		activeIndex = safe;
		if (scroll) {
			const target = matches[safe][0];
			const revealed = revealFoldsAround(target);
			target.scrollIntoView({ block: 'center', behavior: jumpBehavior });
			if (revealed) {
				// The fold animates its height open, so the scroll above aimed
				// at a target that was still moving. Re-aim once it settles.
				// A match that has since been cleared is detached, and the
				// isConnected guard keeps the late timer from scrolling the
				// preview for a search that is already gone.
				setTimeout(() => {
					if (!target.isConnected) return;
					target.scrollIntoView({ block: 'center', behavior: jumpBehavior });
				}, FOLD_TRANSITION_MS);
			}
		}
	}

	export function next() {
		if (matchCount === 0) return;
		setActive(activeIndex + 1);
	}

	export function prev() {
		if (matchCount === 0) return;
		setActive(activeIndex - 1);
	}

	function cancelPendingApply() {
		if (debounceTimer) {
			clearTimeout(debounceTimer);
			debounceTimer = null;
		}
	}

	function scheduleApply() {
		cancelPendingApply();
		debounceTimer = setTimeout(() => {
			debounceTimer = null;
			// Guard against a stale timer firing after the bar has closed
			// (e.g. parent flips `open` to false on tab switch without
			// going through close()).
			if (!open) return;
			applyHighlights();
		}, DEBOUNCE_MS);
	}

	/**
	 * Put the caret back in the input with the previous query selected.
	 * Re-opening an already-open bar is a no-op — `open` never changes, so
	 * the effect below does not re-run — which left Cmd/Ctrl+F doing nothing
	 * once the user had clicked into the document (#559). Chrome, Firefox and
	 * VS Code all re-focus and re-select on a repeated find shortcut.
	 */
	export function focusInput() {
		tick().then(() => {
			inputEl?.focus();
			inputEl?.select();
		});
	}

	/**
	 * Put a query in the box from outside — what Cmd/Ctrl+F does with the text the
	 * user had selected in the preview.
	 *
	 * Only the assignment: the `query` effect below is what schedules the search,
	 * so a seed behaves exactly like typing, including the debounce and the guard
	 * that holds the search back until the bar is open.
	 */
	export function setQuery(value: string) {
		query = value;
	}

	export function reapply() {
		// Public hook for parent: call after the preview HTML is replaced
		// so existing matches survive across re-renders.
		applyHighlights();
	}

	function close() {
		cancelPendingApply();
		clearHighlights();
		query = '';
		matchCount = 0;
		activeIndex = -1;
		truncated = false;
		open = false;
	}

	$effect(() => {
		// Re-run search when query/options change.
		// Touch reactive dependencies explicitly so $effect tracks them.
		query;
		caseSensitive;
		wholeWord;
		if (!open) return;
		scheduleApply();
	});

	$effect(() => {
		if (!open) {
			// External close (e.g. parent flipping `open` on tab switch).
			// Drop any pending debounced re-search so it can't fire after
			// we've already cleared the DOM.
			cancelPendingApply();
			clearHighlights();
			return;
		}
		// On open, focus and select the input so typing replaces.
		focusInput();
	});

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			close();
			return;
		}
		if (e.key === 'Enter') {
			e.preventDefault();
			e.stopPropagation();
			if (e.shiftKey) prev();
			else next();
			return;
		}
		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'g') {
			e.preventDefault();
			e.stopPropagation();
			if (e.shiftKey) prev();
			else next();
		}
	}

	function countLabel(): string {
		if (!query) return '';
		if (matchCount === 0) return t('find.noMatches', language);
		const total = truncated ? `${MAX_MATCHES}+` : String(matchCount);
		return t('find.matchCount', language)
			.replace('{{current}}', String(activeIndex + 1))
			.replace('{{total}}', total);
	}
</script>

{#if open}
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		class="find-bar"
		role="search"
		transition:fly={{ y: -8, duration: 120 }}
		onkeydown={handleKeydown}>
		<div class="find-input-wrap">
			<svg class="find-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<circle cx="11" cy="11" r="8"></circle>
				<path d="m21 21-4.3-4.3"></path>
			</svg>
			<input
				bind:this={inputEl}
				bind:value={query}
				type="text"
				class="find-input"
				placeholder={t('find.placeholder', language)}
				aria-label={t('find.placeholder', language)}
				spellcheck="false"
				autocomplete="off" />
			<span class="find-count" class:no-matches={!!query && matchCount === 0}>
				{countLabel()}
			</span>
			<!-- 옵션 단추는 편집기의 찾기 창처럼 입력 칸 안에 둔다. -->
			<button
				type="button"
				class="find-toggle"
				class:active={caseSensitive}
				title={t('find.caseSensitive', language)}
				aria-label={t('find.caseSensitive', language)}
				aria-pressed={caseSensitive}
				onclick={() => (caseSensitive = !caseSensitive)}>
				Aa
			</button>
			<button
				type="button"
				class="find-toggle whole-word"
				class:active={wholeWord}
				title={t('find.wholeWord', language)}
				aria-label={t('find.wholeWord', language)}
				aria-pressed={wholeWord}
				onclick={() => (wholeWord = !wholeWord)}>
				ab
			</button>
		</div>

		<button
			type="button"
			class="find-btn"
			title={t('find.previous', language)}
			aria-label={t('find.previous', language)}
			disabled={matchCount === 0}
			onclick={prev}>
			<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<path d="m5 12 7-7 7 7"></path>
				<path d="M12 19V5"></path>
			</svg>
		</button>
		<button
			type="button"
			class="find-btn"
			title={t('find.next', language)}
			aria-label={t('find.next', language)}
			disabled={matchCount === 0}
			onclick={next}>
			<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<path d="M12 5v14"></path>
				<path d="m19 12-7 7-7-7"></path>
			</svg>
		</button>
		<button
			type="button"
			class="find-btn"
			title={t('find.close', language)}
			aria-label={t('find.close', language)}
			onclick={close}>
			<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<path d="M18 6 6 18"></path>
				<path d="m6 6 12 12"></path>
			</svg>
		</button>
	</div>
{/if}

<style>
	/* 편집기의 찾기 창(`Editor.svelte`의 `.live-find`)과 같은 모양이다. */
	.find-bar {
		position: absolute;
		top: 8px;
		right: 16px;
		z-index: 50;
		display: flex;
		align-items: center;
		gap: 2px;
		width: 440px;
		max-width: calc(100% - 32px);
		box-sizing: border-box;
		padding: 8px;
		background: var(--color-canvas-overlay, var(--color-canvas-default));
		border: 1px solid var(--color-border-muted);
		border-radius: 8px;
		box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12), 0 1px 3px rgba(0, 0, 0, 0.08);
		font-family: var(--win-font, 'Segoe UI', sans-serif);
		font-size: 13px;
		color: var(--color-fg-default);
		user-select: none;
	}

	.find-input-wrap {
		display: flex;
		align-items: center;
		gap: 6px;
		flex: 1;
		min-width: 0;
		box-sizing: border-box;
		height: 30px;
		padding: 0 5px 0 9px;
		margin-right: 4px;
		background: var(--color-canvas-default);
		border: 1px solid var(--color-border-default, var(--color-border-muted));
		border-radius: 5px;
		transition: border-color 0.1s, box-shadow 0.1s;
	}

	.find-input-wrap:focus-within {
		border-color: var(--color-accent-fg);
		box-shadow: 0 0 0 2px var(--color-accent-subtle, rgba(67, 138, 243, 0.25));
	}

	.find-icon {
		flex-shrink: 0;
		color: var(--color-fg-muted);
	}

	.find-input {
		flex: 1;
		min-width: 0;
		border: none;
		outline: none;
		background: transparent;
		color: inherit;
		font: inherit;
		padding: 0;
	}

	.find-input::placeholder {
		color: var(--color-fg-muted);
		opacity: 0.8;
	}

	.find-count {
		flex-shrink: 0;
		font-size: 12px;
		color: var(--color-fg-muted);
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}

	.find-count:empty {
		display: none;
	}

	.find-count.no-matches {
		color: var(--color-danger-fg, #d73a49);
	}

	.find-toggle,
	.find-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: none;
		padding: 0;
		border: 0;
		border-radius: 5px;
		background: transparent;
		color: var(--color-fg-muted);
		font: inherit;
		cursor: pointer;
		transition: background-color 0.1s, color 0.1s;
	}

	.find-toggle {
		width: 24px;
		height: 22px;
		border-radius: 4px;
		font-size: 11px;
		font-weight: 600;
		letter-spacing: -0.02em;
	}

	.find-toggle.whole-word {
		text-decoration: underline;
		text-underline-offset: 2px;
	}

	.find-btn {
		width: 30px;
		height: 30px;
	}

	.find-toggle:hover,
	.find-btn:hover:not(:disabled) {
		color: var(--color-fg-default);
		background: var(--color-neutral-muted, rgba(128, 128, 128, 0.15));
	}

	.find-toggle:focus-visible,
	.find-btn:focus-visible {
		outline: 2px solid var(--color-accent-fg);
		outline-offset: -1px;
	}

	.find-toggle.active {
		background: var(--color-accent-subtle, rgba(67, 138, 243, 0.2));
		color: var(--color-accent-fg);
	}

	.find-btn:disabled {
		opacity: 0.35;
		cursor: default;
	}

	:global(.markdown-body mark.markpad-find-match) {
		background-color: var(--highlight-color, rgba(255, 208, 0, 0.4));
		color: inherit;
		padding: 0;
		border-radius: 2px;
		box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.05);
	}

	:global(.markdown-body mark.markpad-find-match.active) {
		background-color: #ff8c00;
		color: #000;
		box-shadow: 0 0 0 1px #ff8c00, 0 0 0 3px rgba(255, 140, 0, 0.25);
	}
</style>
