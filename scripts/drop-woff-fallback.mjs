/**
 * `@font-face`의 `src`에서 woff 예비 파일을 뺀다.
 *
 * fontsource는 `url(….woff2) format('woff2'), url(….woff) format('woff')`처럼 두 형식을
 * 함께 선언한다. 이 앱이 쓰는 웹뷰(WebView2, WKWebView, WebKitGTK)는 모두 woff2를 읽으므로
 * woff는 쓰이지 않는데, 선언이 남아 있으면 Vite가 파일을 빌드에 넣어 한글 폰트 용량이
 * 두 배 가까이 된다. woff 말고 남는 형식이 없으면 선언을 그대로 둔다.
 *
 * @param {string} value `src` 선언의 값
 * @returns {string}
 */
export function dropWoffSources(value) {
	const sources = value.split(/,(?![^(]*\))/).map((source) => source.trim());
	const kept = sources.filter((source) => !/format\(\s*(['"])woff\1\s*\)/i.test(source));
	return kept.length > 0 && kept.length < sources.length ? kept.join(', ') : value;
}

/** Vite의 `css.postcss.plugins`에 넣는 PostCSS 플러그인. */
export const dropWoffFallback = {
	postcssPlugin: 'drop-woff-fallback',
	/** @param {import('postcss').Declaration} decl */
	Declaration(decl) {
		if (decl.prop !== 'src') return;
		const parent = decl.parent;
		if (parent?.type !== 'atrule' || /** @type {import('postcss').AtRule} */ (parent).name !== 'font-face') return;
		decl.value = dropWoffSources(decl.value);
	},
};
