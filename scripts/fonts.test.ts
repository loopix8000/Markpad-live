import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { BUNDLED_FONTS, isUnlistedFont, systemOnlyFonts } from '../src/lib/utils/bundledFonts.js';
import { dropWoffSources } from './drop-woff-fallback.mjs';

describe('bundled font list', () => {
	test('a system font with a bundled family name is listed once, as the bundled one', () => {
		assert.deepEqual(systemOnlyFonts(['Arial', 'Nanum Gothic', 'Pretendard Variable', 'Pretendard']), ['Arial', 'Pretendard']);
	});

	test('a stored family found in neither list is shown on its own so the select is not blank', () => {
		const system = ['Arial'];
		assert.equal(isUnlistedFont('Removed Font', system), true);
		assert.equal(isUnlistedFont('Arial', system), false);
		assert.equal(isUnlistedFont(BUNDLED_FONTS[0].family, system), false);
		assert.equal(isUnlistedFont('', system), false);
	});
});

// fontsource는 woff2와 woff를 함께 선언한다. woff가 남으면 빌드에 파일이 하나씩 더 들어간다.
describe('woff fallbacks in bundled font faces', () => {
	test('the woff source is dropped and the woff2 source kept', () => {
		assert.equal(
			dropWoffSources("url(./files/a-400-normal.woff2) format('woff2'), url(./files/a-400-normal.woff) format('woff')"),
			"url(./files/a-400-normal.woff2) format('woff2')",
		);
	});

	test('a face with no other source keeps its woff, and a woff2-only face is untouched', () => {
		const woffOnly = "url(./a.woff) format('woff')";
		assert.equal(dropWoffSources(woffOnly), woffOnly);
		const variable = "url('./woff2/PretendardVariable.woff2') format('woff2-variations')";
		assert.equal(dropWoffSources(variable), variable);
	});

	test('a comma inside url() does not split the source list', () => {
		assert.equal(
			dropWoffSources('url("data:font/woff2;base64,AA,BB") format("woff2"), url(a.woff) format("woff")'),
			'url("data:font/woff2;base64,AA,BB") format("woff2")',
		);
	});
});
