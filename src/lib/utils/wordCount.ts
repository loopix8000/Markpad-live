/**
 * The number the status bar shows.
 *
 * The old expression was `\S+` tokens filtered by `/\w/`, and both halves are
 * Latin-only. `\w` is `[A-Za-z0-9_]`, so it dropped every token written in a
 * script that has no ASCII in it — Korean, Cyrillic, Greek, Arabic, Thai — and
 * a document in one of those counted zero. That is what `\p{L}`/`\p{N}` fixes,
 * and it is the whole fix for every script that puts spaces between words.
 *
 * Chinese and Japanese do not, so whitespace tokens are the wrong unit there:
 * a whole paragraph arrives as one token. Han, Hiragana and Katakana are
 * counted per character instead, which is what Word, Typora and Obsidian
 * report and what a Chinese or Japanese reader means by 字数. Hangul is
 * deliberately not in that set — Korean is spaced, so counting it per syllable
 * would inflate every Korean document.
 *
 * CJK punctuation (`，`, `。`, `、`) is Script=Common, not Script=Han, so it
 * falls to the whitespace pass and is rejected there like `.` and `,`.
 */
const CJK_CHARACTER = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

export function countWords(text: string): number {
	const cjk = text.match(CJK_CHARACTER)?.length ?? 0;
	// Replaced with a space rather than removed: in `第1章和第2章` the digits
	// are separate words, and deleting the run around them would glue them
	// into one.
	const spaced = text.replace(CJK_CHARACTER, ' ');
	const words = (spaced.match(/\S+/g) || []).filter((w) =>
		HAS_LETTER_OR_DIGIT.test(w),
	).length;
	return cjk + words;
}

export interface CharacterCount {
	/** 줄바꿈을 뺀 모든 글자. */
	total: number;
	/** 공백 문자까지 뺀 글자. */
	withoutSpaces: number;
}

function codePointLength(text: string): number {
	let length = 0;
	for (const _ of text) length++;
	return length;
}

/**
 * 상태 표시줄의 글자 수. 한글 원고에서 흔히 쓰는 '공백 포함'과 '공백 제외'를 함께 센다.
 *
 * UTF-16 길이가 아니라 코드 포인트로 센다. 한글 음절은 어느 쪽이든 한 글자지만,
 * 이모지나 확장 한자는 UTF-16으로 세면 두 글자가 된다. 줄바꿈은 문단의 경계일
 * 뿐 글자가 아니므로 공백 포함 수에서도 뺀다.
 */
export function countCharacters(text: string): CharacterCount {
	const visible = text.replace(/[\r\n]/g, '');
	return {
		total: codePointLength(visible),
		withoutSpaces: codePointLength(visible.replace(/\s/g, '')),
	};
}

/** 읽는 사람에게 보이지 않는 노드. 머리말, 원시 HTML, 참조 정의가 해당한다. */
const HIDDEN_NODES = new Set(['yaml', 'toml', 'html', 'definition']);

interface MarkdownNode {
	type: string;
	value?: unknown;
	children?: MarkdownNode[];
}

/**
 * Markdown 구문 트리에서 읽히는 글자만 꺼낸다. `#`, `**`, 링크 주소 같은 표시는
 * 트리에 글자로 남지 않으므로 저절로 빠진다.
 *
 * 노드 사이는 줄바꿈으로 잇는다. 줄바꿈은 `countCharacters`가 세지 않으므로,
 * 인라인 노드 사이에 끼어도 글자 수는 달라지지 않는다.
 */
export function markdownPlainText(node: MarkdownNode): string {
	if (HIDDEN_NODES.has(node.type)) return '';
	if (typeof node.value === 'string') return node.value;
	return node.children?.map(markdownPlainText).join('\n') ?? '';
}
