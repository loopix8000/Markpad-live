import type { TranslationKey } from './i18n.js';
/**
 * What an already-open document opens AS — the preference behind #183.
 *
 * One choice rather than two switches: the question the reader is answering
 * has three answers, so it is stored as three.
 *
 * 예전의 네 번째 답 `split`(라이브와 원문을 나란히)은 그 모드와 함께 없앴다. 그렇게 저장된
 * 설정은 기본값으로 읽는다(`resolveOpenFileMode`).
 *
 * This does NOT cover a new empty document — `Ctrl+N` has its own preference
 * (`newFileDefaultMode`), because "what should an empty buffer open as" and
 * "what should a file I picked open as" are not the same question.
 */
export type OpenFileMode = 'preview' | 'editor' | 'source';

export const DEFAULT_OPEN_FILE_MODE: OpenFileMode = 'editor';

/** The Settings select, in order: the one control, with its three answers. */
export const OPEN_FILE_MODE_OPTIONS: readonly { value: OpenFileMode; labelKey: TranslationKey }[] = [
	{ value: 'editor', labelKey: 'menu.liveEditor' },
	{ value: 'source', labelKey: 'menu.sourceEditor' },
	{ value: 'preview', labelKey: 'settings.preview' },
];

export function isOpenFileMode(value: unknown): value is OpenFileMode {
	return value === 'preview' || value === 'editor' || value === 'source';
}

// 저장된 모드와 이전 설정의 명시적인 미리보기 선택을 유지한다.
export function resolveOpenFileMode(stored: string | null, legacyStartInEditor: string | null): OpenFileMode {
	if (stored !== null) return isOpenFileMode(stored) ? stored : DEFAULT_OPEN_FILE_MODE;

	return legacyStartInEditor === 'false' ? 'preview' : DEFAULT_OPEN_FILE_MODE;
}
