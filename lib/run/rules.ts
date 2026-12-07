/**
 * 런 시뮬레이터의 규칙 상수.
 *
 * 규칙은 여기 한 곳이다. 시뮬레이터 어느 쪽도 숫자를 따로 박지 않는다.
 */

/** 키워드 7종 — 축 id 그대로. `BULLET` 은 대상 밖이다 */
export const KEYWORDS = [
	'COMBUSTION',
	'LACERATION',
	'VIBRATION',
	'BURST',
	'SINKING',
	'BREATH',
	'CHARGE',
] as const;
export type Keyword = (typeof KEYWORDS)[number];

export const KEYWORD_KO: Record<Keyword, string> = {
	COMBUSTION: '화상',
	LACERATION: '출혈',
	VIBRATION: '진동',
	BURST: '파열',
	SINKING: '침잠',
	BREATH: '호흡',
	CHARGE: '충전',
};

export const RULES = {
	difficulty: 'hard',
	/** 층마다 보이는 팩 후보 수 */
	packOffers: 3,
	/** 팩에서 보이는 기프트 후보 수(1개 선택) */
	giftOffers: 3,
	seeds: [1, 2, 3],
	/** 출격(순서 1–7) */
	fieldSize: 7,
	/** 대기(순서 8–12) */
	backupSize: 5,
	/** 단일 게이트: 출격 7 중 부여 인격 수 */
	singleGate: 5,
	/** 듀얼 게이트: 키워드마다 최소 */
	dualEach: 3,
	/** 듀얼 게이트: 합집합 최소(양쪽 부여 인격은 양쪽에 센다) */
	dualUnion: 5,
	/** 기프트 점수의 켜짐 가중 — 값 × 가중 + 합성 증분 */
	fireWeight: { on: 1, possible: 0.5, off: 0 },
} as const;
