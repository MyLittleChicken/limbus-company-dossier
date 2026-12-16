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
	/** 층마다 보이는 팩 후보 수 — 은총 없을 때(사용자 확인). 은총이 더한다(`runShape`) */
	packOffers: 3,
	/** 팩에서 보이는 기프트 후보 수(1개 선택) */
	giftOffers: 3,
	/**
	 * 팩을 고른 뒤 보상 횟수 — 회마다 기프트 후보 `giftOffers` 개 → 1개. **마지막 회는 보스 보상**이고
	 * 상점은 그 직전에 늘 한 번 있다(사용자 확인: 층의 마지막 두 노드는 상점 → 보스).
	 * 횟수 3 은 **게임 미확인 가정이다.**
	 */
	giftPicksPerFloor: 3,
	/**
	 * 기프트 후보 뽑기의 무게 — 덱 키워드 기프트는 이 배, 나머지는 1(비복원 가중 표본).
	 * **게임 미확인 가정이다.** 게임은 편성 키워드 쪽 기프트를 더 자주 보여 준다는 관측을 수로 옮겼다.
	 */
	keywordWeight: 3,
	/** 시작 기프트 고르는 수 — 은총 없을 때. 후보는 고른 키워드의 시작 기프트 풀(`start_gift`) 전부 */
	startGiftPicks: 1,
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

/**
 * 런 모형이 게임과 다를 수 있는 자리 — 기록 머리에 그대로 싣는다(사람이 수를 읽기 전에 안다).
 */
export const RULES_NOTE =
	`규칙: 시작 기프트 — 고른 키워드의 시작 기프트 풀에서 ${RULES.startGiftPicks}개(은총이 더함) · ` +
	`팩 후보 ${RULES.packOffers}개(은총이 더함) · 층당 보상 ${RULES.giftPicksPerFloor}회(마지막은 보스) · 상점은 보스 직전 한 번 — 합성은 상점에서만, 쓴 재료는 다시 안 나온다. ` +
	`가정(게임 미확인): 보상 ${RULES.giftPicksPerFloor}회 · 덱 키워드 기프트 뽑힐 무게 ×${RULES.keywordWeight} · 상점 구매 미모형 · 합성은 되는 대로 전부.`;

// ── 은총 ─────────────────────────────────────────────────────

/** 층에 들어설 때 받는 기프트 — `keyword` 면 고른 시작 키워드에서 */
export interface FloorGrant {
	floor: number;
	tier: number;
	count: number;
	keyword: boolean;
}

/** 은총 한 단계가 런 모양에 주는 것. 비용 · 레벨 · 능력치 · 상점은 런 선택에 안 닿아 뺐다 */
export interface GraceEffect {
	packOffers?: number;
	startPicks?: number;
	/** 들어갈 때 고르는 3등급 기프트(고른 시작 키워드) 수 */
	chooseTier3?: number;
	/** 들어갈 때 받는 기프트 id */
	gifts?: string[];
	grants?: FloorGrant[];
}

/**
 * 은총 10종 중 런 선택에 닿는 것 — 단계(1–3)별. DB `grace_text`(en) 원문을 옮겼다(실 DB 시험이 대조).
 * 빠진 6종(쌓여가는 별무리 · 쌍성계 상점 · 성운의 총애 · 별빛의 인도 …)은 비용 · 레벨 · 능력치 · 상점만 바꾼다.
 */
export const GRACE_EFFECTS: Readonly<Record<string, { name: string; levels: readonly GraceEffect[]; unmodeled?: string }>> = {
	'star-of-the-beginning': {
		name: '시작의 별',
		levels: [{ packOffers: 1 }, { packOffers: 1 }, { packOffers: 1 }],
		unmodeled: '시작 비용 · 상점 기프트 수 · 상점 새로고침',
	},
	'interstellar-travel': {
		name: '성간여행',
		levels: [{ packOffers: 1 }, { packOffers: 1 }, { packOffers: 1 }],
		unmodeled: '팩 새로고침 · 레벨',
	},
	'star-shower': {
		name: '쏟아지는 유성우',
		levels: [{ startPicks: 1 }, { startPicks: 1 }, { startPicks: 1 }],
		unmodeled: '시작 비용',
	},
	'moon-star-shop': {
		name: '위성계 상점',
		levels: [
			{ grants: [{ floor: 1, tier: 1, count: 1, keyword: false }] },
			{ grants: [{ floor: 1, tier: 1, count: 2, keyword: false }] },
			{ grants: [{ floor: 1, tier: 1, count: 3, keyword: false }] },
		],
		unmodeled: '상점 키워드 새로고침 · 슈퍼 상점',
	},
	'chance-comet': {
		name: '우연한 혜성',
		levels: [
			{ grants: [{ floor: 3, tier: 3, count: 1, keyword: false }] },
			{
				grants: [
					{ floor: 3, tier: 3, count: 1, keyword: true },
					{ floor: 5, tier: 3, count: 1, keyword: true },
				],
			},
			{
				grants: [
					{ floor: 3, tier: 4, count: 1, keyword: true },
					{ floor: 5, tier: 4, count: 1, keyword: true },
					{ floor: 7, tier: 4, count: 1, keyword: true },
				],
			},
		],
		unmodeled: '상점 입장 시 합성 · 판매 전용 기프트 · 합성 시 덤 기프트',
	},
	'perfected-possibility': {
		name: '완전한 가능성',
		levels: [
			{ packOffers: 1, startPicks: 1, chooseTier3: 1, gifts: ['9991'] },
			{ packOffers: 1, startPicks: 1, chooseTier3: 2, gifts: ['9991', '9992'] },
			{ packOffers: 1, startPicks: 1, chooseTier3: 3, gifts: ['9991', '9992', '9993'] },
		],
	},
};

/** 런 설정 — 은총 단계(0 = 안 고름)와 시작 키워드. A · B 가 같은 설정이어야 견줄 수 있다 */
export interface RunConfig {
	graces: Readonly<Record<string, number>>;
	/** 시작 기프트 · 은총 기프트의 키워드. 없으면 엔진이 덱 키워드 중에서 고른다(`resolveStartKeyword`) */
	startKeyword?: Keyword | undefined;
}

export const NO_GRACE: RunConfig = { graces: {} };

/** 설정이 런 모양에 주는 것을 합친다 */
export function runShape(config: RunConfig): {
	packOffers: number;
	startPicks: number;
	chooseTier3: number;
	gifts: string[];
	grants: FloorGrant[];
} {
	const out = { packOffers: RULES.packOffers, startPicks: RULES.startGiftPicks, chooseTier3: 0, gifts: [] as string[], grants: [] as FloorGrant[] };
	for (const [id, level] of Object.entries(config.graces).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
		const e = level > 0 ? GRACE_EFFECTS[id]?.levels[level - 1] : undefined;
		if (!e) continue;
		out.packOffers += e.packOffers ?? 0;
		out.startPicks += e.startPicks ?? 0;
		out.chooseTier3 += e.chooseTier3 ?? 0;
		out.gifts.push(...(e.gifts ?? []));
		out.grants.push(...(e.grants ?? []));
	}
	return out;
}

/** 설정을 사람이 읽는 한 줄 — 기록 머리 · 저장 meta */
export function configLabel(config: RunConfig): string {
	const g = Object.entries(config.graces)
		.filter(([, l]) => l > 0)
		.sort(([a], [b]) => (a < b ? -1 : 1))
		.map(([id, l]) => `${GRACE_EFFECTS[id]?.name ?? id} ${l}`);
	return `은총 ${g.length ? g.join(' · ') : '없음'}${config.startKeyword ? ` · 시작 키워드 ${KEYWORD_KO[config.startKeyword]}` : ''}`;
}

/**
 * 키워드가 붙었지만 **보유자 한정이 아닌** 기프트 — 덱 키워드와 무관하게 쓰인다.
 * 런 켜짐의 키워드 판정(덱 키워드 → 켜짐 · 덱 밖 → 가능/꺼짐)에서 뺀다. 절 판정만 본다.
 * id 는 이름으로 찾아 박았다(실 DB 검사가 이름을 확인한다).
 */
export const UNIVERSAL_KEYWORD_GIFTS: Readonly<Record<string, string>> = {
	'9066': '네뷸라이저',
	'9056': '네잎클로버',
	'9070': '명경지수',
	'9065': '미적 감각',
};

/**
 * 보유자 한정 아닌 키워드 기프트 중 **원천이 있어야** 켜지는 것(사용자 확인). 네뷸라이저는 얻기만 해도
 * 호흡 위력 · 횟수를 줘 늘 켜진다. 나머지는 출격에 그 키워드 인격이 있거나 원천 기프트를 가졌을 때만.
 * E.G.O 로 얻는 원천은 모형 밖이다(편성이 E.G.O 를 안 고른다).
 */
export const UNIVERSAL_SOURCE: Readonly<Record<string, { keyword: Keyword; enablers: readonly string[] }>> = {
	// 네잎클로버 · 명경지수 — 호흡 원천: 네뷸라이저
	'9056': { keyword: 'BREATH', enablers: ['9066'] },
	'9070': { keyword: 'BREATH', enablers: ['9066'] },
	// 미적 감각 — 침잠 원천: 한겨울 밤의 악몽 · 고장난 나침반 · 서릿발 발자국
	'9065': { keyword: 'SINKING', enablers: ['9059', '9095', '9410'] },
};
