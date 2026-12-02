import type { Command } from '@milkdown/kit/prose/state';
import type { Node as DocNode } from '@milkdown/kit/prose/model';

/*
 * 대소문자 변환. Notepad++의 "대소문자 변환"과 같은 다섯 가지다.
 *
 * 선택한 글자만 바꾸고, 글자 노드마다 따로 바꿔 굵게·링크 같은 서식은 그대로 둔다.
 * 단어와 문장의 경계는 서식이 바뀌는 곳을 넘어 이어서 본다. 블록이나 줄이 바뀌면 새 문장으로 본다.
 */

export type TextCase = 'upper' | 'lower' | 'title' | 'sentence' | 'invert';

export const TEXT_CASES: readonly TextCase[] = ['upper', 'lower', 'title', 'sentence', 'invert'];

const LETTER = /\p{L}/u;
// 단어 안에 이어지는 글자. 숫자와 결합 문자, 단어 가운데의 아포스트로피(don't)도 단어로 본다.
const WORD = /[\p{L}\p{M}\p{N}'’]/u;
const SENTENCE_END = /[.!?。！？]/u;

/**
 * 이어진 글 조각들을 한꺼번에 바꾼다. 조각 사이의 문맥(단어·문장 안인지)은 이어지고,
 * 결과는 조각마다 돌려준다. 글자 수는 바뀔 수 있다(ß → SS).
 */
export function convertCase(pieces: readonly string[], mode: TextCase): string[] {
	let inWord = false;
	let sentenceStart = true;
	let ended = false;
	return pieces.map(piece => {
		let out = '';
		for (const char of piece) {
			const upper = char.toUpperCase();
			const lower = char.toLowerCase();
			if (mode === 'upper') out += upper;
			else if (mode === 'lower') out += lower;
			else if (mode === 'invert') out += char === upper ? lower : upper;
			else if (mode === 'title') {
				out += LETTER.test(char) ? (inWord ? lower : upper) : char;
				// 아포스트로피는 단어 안에서만 단어를 잇는다. 'quoted' 의 첫 글자는 대문자가 된다.
				inWord = /['’]/.test(char) ? inWord : WORD.test(char);
			} else {
				if (LETTER.test(char)) {
					out += sentenceStart ? upper : lower;
					sentenceStart = false;
					ended = false;
				} else {
					out += char;
					if (SENTENCE_END.test(char)) ended = true;
					else if (char === '\n') sentenceStart = true;
					else if (/\s/.test(char) && ended) sentenceStart = true;
					// 숫자는 문장을 시작한 것으로 본다. "3 apples" 의 a는 소문자로 둔다.
					else if (/\p{N}/u.test(char)) sentenceStart = false;
				}
			}
		}
		return out;
	});
}

type Piece = { from: number; to: number; node: DocNode | null };

/** 선택한 글자를 `mode`로 바꾼다. 고른 글자가 없으면 아무것도 하지 않는다. */
export function textCaseCommand(mode: TextCase): Command {
	return (state, dispatch) => {
		const { selection, doc } = state;
		if (selection.empty) return false;
		// 범위(열 선택의 줄)와 블록 사이에는 줄바꿈 조각을 끼워 새 문장으로 보게 한다.
		const pieces: Piece[] = [];
		const texts: string[] = [];
		const push = (piece: Piece, text: string) => {
			pieces.push(piece);
			texts.push(text);
		};
		for (const range of selection.ranges) {
			const from = range.$from.pos;
			const to = range.$to.pos;
			if (from === to) continue;
			push({ from, to: from, node: null }, '\n');
			doc.nodesBetween(from, to, (node, pos) => {
				if (node.isTextblock && pos + 1 > from) push({ from: pos, to: pos, node: null }, '\n');
				else if (node.isText) {
					const start = Math.max(from, pos);
					const end = Math.min(to, pos + node.nodeSize);
					push({ from: start, to: end, node }, node.text!.slice(start - pos, end - pos));
				} else if (node.isInline && node.type.name === 'hardbreak') push({ from: pos, to: pos, node: null }, '\n');
				return true;
			});
		}
		const converted = convertCase(texts, mode);
		const tr = state.tr;
		pieces.forEach((piece, i) => {
			if (!piece.node || converted[i] === texts[i]) return;
			const from = tr.mapping.map(piece.from);
			const to = tr.mapping.map(piece.to, -1);
			tr.replaceWith(from, to, state.schema.text(converted[i], piece.node.marks));
		});
		if (!tr.docChanged) return false;
		dispatch?.(tr.scrollIntoView());
		return true;
	};
}
