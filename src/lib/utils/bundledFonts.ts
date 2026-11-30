/**
 * 앱에 내장한 폰트. `src/fonts.css`가 이 패밀리들의 `@font-face`를 싣는다.
 *
 * `family`는 각 패키지의 CSS가 선언한 이름 그대로다. 설정에 저장되는 값도
 * 이 이름이라, 바꾸면 이미 고른 사용자의 설정이 시스템 폰트 목록에서 찾지
 * 못하는 이름이 된다. 화면에는 `label`을 보여 준다.
 */
export interface BundledFont {
	family: string;
	label: string;
}

export const BUNDLED_FONTS: readonly BundledFont[] = [
	{ family: 'Pretendard Variable', label: 'Pretendard' },
	{ family: 'Noto Sans KR Variable', label: 'Noto Sans KR (본고딕)' },
	{ family: 'Nanum Gothic', label: 'Nanum Gothic (나눔고딕)' },
	{ family: 'Nanum Myeongjo', label: 'Nanum Myeongjo (나눔명조)' },
	{ family: 'Nanum Gothic Coding', label: 'Nanum Gothic Coding (나눔고딕코딩)' },
];

const BUNDLED_FAMILIES = new Set(BUNDLED_FONTS.map((font) => font.family));

/** 내장 폰트와 이름이 같은 시스템 폰트는 내장 쪽이 이기므로 시스템 목록에서 뺀다. */
export function systemOnlyFonts(systemFonts: readonly string[]): string[] {
	return systemFonts.filter((family) => !BUNDLED_FAMILIES.has(family));
}

/**
 * 시스템 목록에도 내장 목록에도 없는 저장값. 폰트를 지운 뒤에도 선택 상자가
 * 빈칸이 되지 않도록 그 이름을 따로 보여 준다.
 */
export function isUnlistedFont(family: string, systemFonts: readonly string[]): boolean {
	return family !== '' && !BUNDLED_FAMILIES.has(family) && !systemFonts.includes(family);
}
