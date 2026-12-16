/**
 * 스킬 층 — 「이 인격은 키워드 K 를 부여·획득하는 스킬을 가졌다」.
 *
 * 기프트 조건 중 `supply='skill'` 인 것(「출혈을 부여하는 스킬 사용시」 등)이 이 층을
 * 본다. 태그 층(`identity_axis` — 게임의 인격 키워드 목록)과는 따로 판정한다.
 *
 * **사용자가 확정한 게임 규칙(2026-12-16).**
 *
 * 1. **기본 스킬만 센다** — 공격 스킬 1·2·3 번 한 장씩. 추가 스킬 · 변신 스킬 ·
 *    반격(방어) 스킬 · 조건부로 자리를 바꾸는 변형(「3-2」 스킬, 반격 강화 3번 등)은
 *    세지 않는다.
 *
 *    **기본 스킬을 가르는 근거는 `identity_skill.copies > 0` 이다.** 원본 필드는 mj
 *    `identities_detail.attackSkills[].copies`(assets 단독 인격은 `skillTypes[].num`)
 *    이고 「덱에 들어가는 매수」다. 실측(2026-12-16, 195인격):
 *      slot 1 · copies 3 · 195행 / slot 2 · copies 2 · 195행 / slot 3 · copies 1 · 195행
 *      — 인격마다 정확히 한 장씩, (인격, slot) 쌍 585개가 전부 다르다.
 *      나머지 공격 스킬 90행은 전부 copies 0 이다. slot 3 에 붙은 변형(10114 1011405
 *      「흑풍마각월참」, 10412 1041205·1041206), 변신 형태 한 벌(10215 1021505–07,
 *      10310 1031005–07), slot 4–10 의 추가 스킬(10315 1031505 「심판!」) 이 그것이다.
 *    `ordinal` 은 근거가 아니다 — 원본 배열 순서일 뿐이라 변형이 끼면 밀린다.
 *    방어 스킬은 role='defense' 라 처음부터 빠진다.
 *
 * 2. **동기화 4 를 가정한다** — 지금 모든 인격이 가질 수 있는 최대치다.
 *    TODO(사용자 데이터 연동 덱 빌더): 사용자의 실제 동기화 단계를 써야 한다.
 *    동기화 3 미만에서는 키워드를 안 주는 인격이 있다(감사: 10301 출혈 · 10406
 *    진동/파열 · 11205 충전 등 약 12짝).
 *
 * 3. **특수 키워드는 그 상태 자신의 설명문이 그렇게 말할 때만 부모 키워드로 센다.**
 *    en 설명에 「Unique <부모 en 이름>」, ko 설명에 「특수 <부모 ko 이름>」이 **둘 다**
 *    있어야 한다. `status_category` 는 근거로 쓰지 않는다 — 진동 변환형(「진동 -
 *    사슬」 등)·「사랑/정의」·「부하」처럼 그 묶음에 있어도 설명문이 특수 키워드라고
 *    말하지 않는 것이 섞여 있다. 추측하지 않는다.
 *
 * 4. **부여·획득만 센다** — 「If target has 5+ Bleed」 같은 조건 언급은 안 센다
 *    (coin_token.kind='status'). 스킬 본문의 「[WhenUse] Gain 3 [Breath]」도 센다 —
 *    스킬이 직접 주는 효과다(tokens.ts `SKILL_BODY`).
 *    **자원 축(BULLET 등, axis.kind 가 status_keyword 가 아닌 축)은 언급도 센다.**
 *    탄환은 부여 키워드가 아니라 쓰는 자원이고, 이 축을 skill 층으로 묻는 기프트
 *    조건이 전부 「탄환을 얻거나 소모하는 스킬」이다(9233 · 9234 · 9145 · 9771 · 9283).
 *    「Spend 1 Ammo」는 소모라 mention 으로 잡히므로 부여만 세면 거의 0이 된다.
 *
 * 축 제한(`axis_restrict`)의 skill 채널(affects skill·both)도 여기서 건다 —
 * 10109·11109 는 「출혈을 부여하는 인격으로만 취급」이고 무작위 상태 스킬이 다른
 * 키워드로 안 잡혀야 한다.
 */
import { expand, type AxisRestrictRow } from './axis-grant.js';

/** 스킬 층 판정이 가정하는 동기화 단계. 위 2 를 본다 */
export const SKILL_LAYER_UPTIE = 4;

export interface StatusParentRow {
	statusId: string;
	axisId: string;
	/** 근거 문구 그대로 — en · ko */
	evidenceEn: string;
	evidenceKo: string;
}

export interface StatusTextLite {
	statusId: string;
	locale: string;
	name: string;
	desc: string | null;
}

function escapeRe(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 특수 상태 → 부모 키워드(축). 설명문만 근거로 쓴다.
 *
 * 부모 상태는 id 를 대문자화하면 축 id 인 상태다(Combustion → COMBUSTION …).
 * 그 상태의 en·ko 표시명을 읽어 「Unique 출혈명」·「특수 출혈명」을 찾는다.
 */
export function deriveStatusParent(
	statusText: readonly StatusTextLite[],
	axisIds: readonly string[],
): StatusParentRow[] {
	const byLocale = (locale: string) =>
		new Map(statusText.filter((s) => s.locale === locale).map((s) => [s.statusId, s]));
	const en = byLocale('en');
	const ko = byLocale('ko');
	const parents: Array<{ axisId: string; statusId: string; enName: string; koName: string }> = [];
	for (const axisId of axisIds) {
		const base = [...en.keys()].find((id) => id.toUpperCase() === axisId);
		if (base === undefined) continue;
		const enName = en.get(base)?.name.trim();
		const koName = ko.get(base)?.name.trim();
		if (!enName || !koName) continue;
		parents.push({ axisId, statusId: base, enName, koName });
	}
	const out: StatusParentRow[] = [];
	for (const [statusId, e] of en) {
		const k = ko.get(statusId);
		if (e.desc === null || k === undefined || k.desc === null) continue;
		for (const p of parents) {
			if (statusId === p.statusId) continue;
			// **자기 소개 줄이어야 한다.** 줄 머리(「- 」·「· 」 뒤)에서 시작할 때만 센다.
			// 「진동 - 보존」은 「공격자의 충전 위력 또는 특수 충전」을, 「전하침」은 「충전
			// 횟수(특수 충전 포함)를 획득하거나 소모하는 스킬」을 말한다 — 다른 상태를
			// 가리키는 문장이지 자기가 특수 충전이라는 말이 아니다
			const enHit = new RegExp(`(?:^|\\n)[\\s\\-·]*(Unique ${escapeRe(p.enName)})\\b`).exec(e.desc);
			// 한글 뒤 경계 — 「특수 출혈」 다음에 한글이 바로 이어지면 다른 낱말이다
			const koHit = new RegExp(`(?:^|\\n)[\\s\\-·]*(특수 ${escapeRe(p.koName)})(?![가-힣])`).exec(k.desc);
			if (enHit === null || koHit === null) continue;
			out.push({ statusId, axisId: p.axisId, evidenceEn: enHit[1]!, evidenceKo: koHit[1]! });
		}
	}
	return out.sort((a, b) => a.axisId.localeCompare(b.axisId) || a.statusId.localeCompare(b.statusId));
}

export interface SkillAxisInput {
	/**
	 * 기본 스킬(copies > 0) · 동기화 `SKILL_LAYER_UPTIE` 의 코인·본문에서 잡힌 상태.
	 * kind 는 coin_token.kind — status(부여·획득) · mention(조건·소모 언급)
	 */
	baseSkillStatus: ReadonlyArray<{ identityId: string; statusId: string; kind: string }>;
	axisIds: readonly string[];
	/** 언급도 세는 자원 축(위 4). axis.kind 가 status_keyword 가 아닌 축 */
	resourceAxes: ReadonlySet<string>;
	statusParent: readonly StatusParentRow[];
	restrict: readonly AxisRestrictRow[];
	/** 제한이 미치는 축 — identity-axis.ts 와 같은 값 */
	restrictScope: ReadonlySet<string>;
}

export interface SkillAxisRow {
	identityId: string;
	axisId: string;
	/** 이 축을 준 상태들(정렬). 특수 상태로만 왔는지 보이게 남긴다 */
	statusIds: string[];
}

export function buildSkillAxis(input: SkillAxisInput): SkillAxisRow[] {
	const axes = new Set(input.axisIds);
	const axisOf = new Map<string, string>();
	for (const p of input.statusParent) axisOf.set(p.statusId, p.axisId);
	// 부모 상태 자신(Combustion → COMBUSTION). 특수 상태 표보다 앞서지 않아도 된다 — 키가 다르다
	const toAxis = (statusId: string): string | null => {
		const own = statusId.toUpperCase();
		if (axes.has(own)) return own;
		return axisOf.get(statusId) ?? null;
	};

	// 인격별 skill 채널 허용 축. 제한 행이 없으면 제한도 없다
	const allow = new Map<string, Set<string>>();
	for (const r of input.restrict) {
		if (!expand(r.affects).includes('skill')) continue;
		const set = allow.get(r.identityId) ?? new Set<string>();
		set.add(r.axisId);
		allow.set(r.identityId, set);
	}

	const found = new Map<string, Set<string>>();
	for (const t of input.baseSkillStatus) {
		const axisId = toAxis(t.statusId);
		if (axisId === null) continue;
		if (t.kind !== 'status' && !input.resourceAxes.has(axisId)) continue;
		const permitted = allow.get(t.identityId);
		if (permitted !== undefined && input.restrictScope.has(axisId) && !permitted.has(axisId)) continue;
		const key = `${t.identityId}|${axisId}`;
		const set = found.get(key) ?? new Set<string>();
		set.add(t.statusId);
		found.set(key, set);
	}
	return [...found]
		.map(([key, ids]) => {
			const [identityId, axisId] = key.split('|') as [string, string];
			return { identityId, axisId, statusIds: [...ids].sort() };
		})
		.sort((a, b) => a.identityId.localeCompare(b.identityId) || a.axisId.localeCompare(b.axisId));
}

/**
 * 스킬 층 입력을 DB 에서 읽는 질의 — 기본 스킬 · 동기화 4 · 상태 언급 전부.
 * 부여·획득만 셀지(키워드 축) 언급도 셀지(자원 축)는 `buildSkillAxis` 가 가른다.
 */
export const BASE_SKILL_STATUS_SQL = `
	SELECT DISTINCT i.identity_id AS "identityId", c.status_id AS "statusId", c.kind
	  FROM canonical.identity_skill i
	  JOIN canonical.coin_token c ON c.skill_id = i.skill_id
	 WHERE i.role = 'attack' AND i.copies > 0
	   AND c.uptie = ${SKILL_LAYER_UPTIE}
	   AND c.kind IN ('status', 'mention') AND c.status_id IS NOT NULL`;
