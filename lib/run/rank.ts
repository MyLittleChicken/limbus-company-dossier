/**
 * 후보 순위와 근거 문장 — 런 층의 점수.
 *
 * 값 · 전용 · 연쇄는 화면과 같은 `rankPacksPure` 가 낸 것을 쓰고, 켜짐은 런 켜짐(`fire.ts`)이다.
 *
 *   기프트 점수 = 값 × 켜짐 가중(on 1 · possible 0.5 · off 0) + 합성 몫
 *   합성 몫     = max(레시피) (도달 증분) × 결과물 점수 — 결과물 점수 = 결과물 값 × 결과물 켜짐 가중.
 *                 기프트 점수와 같은 자다. 합(sum)이 아니라 가장 가까운 결과물 하나다
 *   팩 점수     = 그 팩의 보상 후보 3개 중 최고 기프트 점수의 **기댓값** — 덱 키워드 무게 ×3 의
 *                 뽑기 분포(복원 추출 근사). 꺼진 기프트는 값 0 으로 분포에 남는다
 *
 * **점수는 만들 때 한 번 1e-9 로 자른다**(동점 키 포함). 순위는 점수의 0.001 칸(`scoreBand`)으로
 * 먼저 가르고, 칸이 같으면 덱 키워드 적합 → 값 → id(팩은 덱 키워드 비율 → 평균 값 → 기프트 수 → id)
 * 순이다. 칸이 같을 때만 「사실상 동점 — (실제로 가른 키)로 갈림」이라 쓴다.
 *
 * **근거 문장이 이 파일의 산출물이다.** 사람(전문가)이 자기 판단과 견주어 읽는다 — 첫 줄은 한 줄
 * 판정(「덱 키워드 핵심」 · 「팩 풀이 사실상 같음」 …), 이어 수를 붙인 근거, 점수식은 맨 끝 괄호다.
 */
import { judgeGiftsPure } from '@/lib/engine/v2/judge';
import { reachOf, type Recipe } from '@/lib/engine/v2/fusion';
import { rankPacksPure, type RankedGift } from '@/lib/engine/v2/pack-rank';
import { fitOf, valueOf, type AxisSupply } from '@/lib/engine/v2/score';
import type { Deck } from './deck';
import { runFireOf, type Fire, type RunFire, type RunReason } from './fire';
import { giftPool, giftWeight, isDeckKeyword } from './offers';
import { KEYWORDS, KEYWORD_KO, RULES, UNIVERSAL_KEYWORD_GIFTS, type Keyword } from './rules';
import type { World } from './world';

export type { Fire } from './fire';

export interface PackPick {
	packId: string;
	name: string;
	/** 보상 후보 3개 중 최고 기프트 점수의 기댓값(1e-9 로 자름) */
	score: number;
	/** 기프트 표가 빈 팩(미수집) — 점수 0 이지만 「0점」이 아니라 「모름」이다 */
	noData?: true;
	why: string[];
}

export interface GiftPick {
	giftId: string;
	name: string;
	/** `valueOf` — 적합 · 등급 · 전용의 저울 합(0~1) */
	value: number;
	/** 런 켜짐(`fire.ts`) */
	fire: Fire;
	keywordId: string | null;
	/** 1~5, EX 는 null */
	tier: number | null;
	exclusive: boolean;
	/** 합성 몫 */
	fusion: number;
	/** 값 × 켜짐 가중 + 합성 몫 */
	score: number;
	why: string[];
}

/** 만들 때 한 번 자른다 — 부동소수 끝자리가 순위를 가르지 않게 */
const q = (x: number) => Math.round(x * 1e9) / 1e9;

// ── 판정 ──────────────────────────────────────────────────────

/** 판정 묶음은 엔진 한 곳(`lib/engine/v2/judge.ts`)이다 — 화면 · MCP 와 같은 함수다 */
function rankInput(world: World, deck: Deck, held: string[], packs: Array<{ id: string; giftIds: string[] }>) {
	const { verdicts, chainDepth } = judgeGiftsPure(world.data, deck.squad, held);
	return rankPacksPure({
		data: world.data,
		squad: deck.squad,
		heldGiftIds: held,
		verdicts,
		chainDepth,
		packs,
		gifts: world.gifts,
		exclusive: world.exclusive,
		resultKeyword: world.resultKeyword,
	});
}

// ── 말 ────────────────────────────────────────────────────────

const SIN_KO: Record<string, string> = {
	wrath: '분노', lust: '색욕', sloth: '나태', gluttony: '탐식', gloom: '우울', pride: '오만', envy: '질투',
};
const ATTACK_KO: Record<string, string> = { slash: '참격', pierce: '관통', blunt: '타격' };
/** 기프트 키워드(`Hit` · `Penetrate` …) → 한국어 */
const GIFT_KEYWORD_KO: Record<string, string> = {
	...Object.fromEntries(KEYWORDS.map((k) => [k, KEYWORD_KO[k]])),
	BULLET: '탄환',
	SLASH: '참격',
	PENETRATE: '관통',
	HIT: '타격',
};
const DENOM_KO: Record<string, string> = { field: '출격', roster: '편성', waiting: '대기' };
const FIRE_KO: Record<Fire, string> = { on: '켜짐', possible: '가능', off: '꺼짐' };

const f2 = (x: number) => x.toFixed(2);

/** 기프트 키워드의 한국어. 없음 · `None` 은 「범용」 */
export function keywordKo(keywordId: string | null): string {
	if (keywordId === null || keywordId.toUpperCase() === 'NONE') return '범용';
	return GIFT_KEYWORD_KO[keywordId.toUpperCase()] ?? keywordId;
}

export function tierKo(tier: number | null): string {
	return tier === null ? 'EX' : `${tier}등급`;
}

export function giftName(world: World, id: string): string {
	return world.gifts.get(id)?.name ?? world.resultNames.get(id) ?? id;
}

function refLabel(r: { refKind: string; refId: string }): string {
	switch (r.refKind) {
		case 'axis': return GIFT_KEYWORD_KO[r.refId.toUpperCase()] ?? r.refId;
		case 'sin': return SIN_KO[r.refId] ?? r.refId;
		case 'resonance': return r.refId === '' ? '공명' : `${SIN_KO[r.refId] ?? r.refId} 공명`;
		case 'attack_type': return ATTACK_KO[r.refId] ?? r.refId;
		case 'association': return `소속 ${r.refId}`;
		case 'deployment': return `배치 ${r.refId}`;
		case 'coin': return r.refId === 'minus' ? '마이너스 코인' : `코인 ${r.refId}`;
		case 'skill_kind': return `스킬 ${r.refId}`;
		case 'unit_keyword': return r.refId;
		default: return `${r.refKind} ${r.refId}`.trim();
	}
}

/** 축 조건의 공급 층 — 「인격」(tag) 과 「스킬」(skill) 은 다른 수라 이름을 갈라 쓴다 */
const SUPPLY_KO: Record<string, string> = { tag: '인격', skill: '스킬', any: '인격·스킬' };

/**
 * 조건 하나 — 「진동 인격 5명(≥1)」 · 「진동 스킬 3명(≥1)」 · 「파열 인격 0명(필요 1)」 ·
 * 「진동 전투 중 → 출격 인격 5명이 부여」 · 「코인 single 전투 중」.
 * 축 조건은 **공급 층을 이름에 넣는다** — 한 이름 아래 두 수가 나오면 안 된다(인격 5 · 스킬 3).
 * 분모가 출격이 아니면 「(편성)」 · 「(대기)」를 붙인다. 「5/1」 처럼 쓰면 분수로 읽혀 헷갈린다.
 */
function reasonText(r: RunReason): string {
	const label = refLabel(r);
	if (r.resolved) {
		return r.have > 0 ? `${label} 전투 중 → 출격 인격 ${r.have}명이 부여` : `${label} 전투 중 → 출격에 부여 인격 없음`;
	}
	if (r.verdict === 'unknown' || r.need === null) return `${label} 전투 중`;
	const layer = r.refKind === 'axis' ? ` ${SUPPLY_KO[r.supply] ?? r.supply}` : '';
	const scope = r.scope !== 'field' ? `(${DENOM_KO[r.scope] ?? r.scope})` : '';
	return r.verdict === 'satisfied'
		? `${label}${layer}${scope} ${r.have}명(≥${r.need})`
		: `${label}${layer}${scope} ${r.have}명(필요 ${r.need})`;
}

/**
 * 켜짐과 그 근거 — 절 조건(자리 조건 뺌) · 키워드 판정.
 * 「켜짐(진동 스킬 3명(≥1) · 덱 키워드)」 · 「가능(발동 조건 데이터 없음)」 · 「꺼짐(출혈 인격 0명(필요 1))」.
 */
function fireText(rf: RunFire): string {
	// 같은 문장은 한 번만(강화 절이 원 절과 같은 조건을 되풀이한다)
	const pick = (rs: RunReason[]) => [...new Set(rs.map(reasonText))].slice(0, 2).join(' · ');
	const parts: string[] = [];
	if (rf.clause === 'nodata') parts.push('발동 조건 데이터 없음');
	else if (rf.clause === 'on') parts.push(pick(rf.reasons));
	else if (rf.clause === 'off') {
		const dead = rf.reasons.filter((r) => r.verdict === 'unsatisfied');
		parts.push(pick(dead.length > 0 ? dead : rf.reasons));
	} else {
		// 가능 — 충족하지 못한 것(미충족 · 전투 중)이 까닭이다
		const sat = rf.reasons.filter((r) => r.verdict === 'satisfied').length;
		parts.push(`조건 ${sat}/${rf.reasons.length} 충족 · ${pick(rf.reasons.filter((r) => r.verdict !== 'satisfied'))}`);
	}
	if (rf.slotsDropped > 0) parts.push('자리 조건은 범위로 보고 뺌');
	if (rf.source) parts.push(`보유자 한정 아님 · ${rf.source}`);
	if (rf.keyword === 'on') parts.push('덱 키워드');
	else if (rf.keyword === 'possible') parts.push('덱 밖 키워드 · 출격 공급 있음');
	else if (rf.keyword === 'off') parts.push('덱 밖 키워드 · 출격 공급 0');
	return `${FIRE_KO[rf.fire]}(${parts.filter(Boolean).join(' · ')})`;
}

/** 공격 유형 기프트 키워드 — 상태 키워드가 아니라 「덱 밖」으로 부르지 않는다 */
const ATTACK_KEYWORDS = new Set(['SLASH', 'PENETRATE', 'HIT']);

/**
 * 키워드 적합 — 「진동 적합(인격 5/7)」 · 「화상(덱 밖 키워드 · 인격 4/7)」 ·
 * 「참격 공격 유형(출격 4/7)」 · 「범용(키워드 없음)」. 수는 `fitOf` 가 본 공급 인원이다 —
 * 축은 인격 취급(tag 층) 수라 「인격」, 공격 유형은 스킬의 공격 유형이라 「출격」이다.
 */
function fitText(keywordId: string | null, supply: AxisSupply, deck: Deck): string {
	const ko = keywordKo(keywordId);
	if (ko === '범용') return '범용(키워드 없음)';
	const n = Math.round(fitOf(keywordId, supply) * supply.fieldSize);
	const k = keywordId!.toUpperCase();
	if (ATTACK_KEYWORDS.has(k)) return `${ko} 공격 유형(출격 ${n}/${supply.fieldSize})`;
	const of = `인격 ${n}/${supply.fieldSize}`;
	if (deck.keywords.includes(k as Keyword)) return `${ko} 적합(${of})`;
	return `${ko}(덱 밖 키워드 · ${of})`;
}

// ── 합성 ──────────────────────────────────────────────────────

function filled(recipe: Recipe, have: ReadonlySet<string>): number {
	return recipe.slots.filter((opts) => opts.some((m) => have.has(m))).length;
}

/** 재료 → 그것을 쓰는 레시피 */
const recipeIndex = new WeakMap<World, Map<string, Recipe[]>>();
function recipesUsing(world: World, giftId: string): Recipe[] {
	let m = recipeIndex.get(world);
	if (!m) {
		m = new Map();
		for (const r of world.data.recipes) {
			for (const id of new Set(r.slots.flat())) m.set(id, [...(m.get(id) ?? []), r]);
		}
		recipeIndex.set(world, m);
	}
	return m.get(giftId) ?? [];
}

interface Progress {
	resultId: string;
	before: number;
	after: number;
	total: number;
	/** 결과물 점수(값 × 켜짐 가중) */
	result: number;
	/** (도달 증분) × 결과물 점수 — 점수가 보는 몫 */
	gain: number;
}

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// ── 셈 한 벌 ──────────────────────────────────────────────────

interface Scored {
	g: RankedGift;
	rf: RunFire;
	fire: Fire;
	value: number;
	fusion: number;
	score: number;
	/** 동점 첫 키 — 덱 키워드면 그 적합, 아니면 0 */
	deckFit: number;
	/** 이 기프트가 나아가게 하는 레시피(몫 큰 순) */
	progress: Progress[];
}

/** 한 자리(덱 · 보유 · 축 공급)의 셈 — 결과물 점수를 한 번만 잰다 */
class Scorer {
	private readonly results = new Map<string, number>();
	readonly owned: ReadonlySet<string>;

	constructor(
		readonly world: World,
		readonly deck: Deck,
		held: readonly string[],
		readonly supply: AxisSupply,
	) {
		this.owned = new Set(held);
	}

	/** 결과물 점수 — 결과물 값 × 결과물 런 켜짐 가중. 기프트 점수와 같은 자다 */
	resultScore(id: string): number {
		let v = this.results.get(id);
		if (v === undefined) {
			const keywordId = this.world.resultKeyword.get(id) ?? null;
			const value = valueOf({ keywordId, tier: this.world.resultTier.get(id) ?? null, exclusive: false }, this.supply);
			const rf = runFireOf(this.world, this.deck, this.supply, id, keywordId, this.owned);
			v = q(value * RULES.fireWeight[rf.fire]);
			this.results.set(id, v);
		}
		return v;
	}

	/** `add` 를 더하면 나아가는 레시피 — 결과물마다 몫이 가장 큰 레시피 하나, 몫 · 진척 · id 순 */
	progressOf(add: readonly string[]): Progress[] {
		const after = new Set([...this.owned, ...add]);
		const best = new Map<string, Progress>();
		const recipes = new Set(add.flatMap((id) => recipesUsing(this.world, id)));
		for (const r of recipes) {
			if (this.owned.has(r.giftId)) continue;
			const b = filled(r, this.owned);
			const a = filled(r, after);
			if (a <= b) continue;
			const result = this.resultScore(r.giftId);
			const p: Progress = {
				resultId: r.giftId,
				before: b,
				after: a,
				total: r.slots.length,
				result,
				gain: q((reachOf(r, after) - reachOf(r, this.owned)) * result),
			};
			const cur = best.get(r.giftId);
			if (!cur || p.gain > cur.gain || (p.gain === cur.gain && p.after / p.total > cur.after / cur.total)) {
				best.set(r.giftId, p);
			}
		}
		return [...best.values()].sort(
			(x, y) => y.gain - x.gain || y.after / y.total - x.after / x.total || byId(x.resultId, y.resultId),
		);
	}

	score(g: RankedGift): Scored {
		const rf = runFireOf(this.world, this.deck, this.supply, g.id, g.keywordId, this.owned);
		const value = q(g.value);
		const progress = this.progressOf([g.id]);
		// 합성 몫은 합이 아니라 가장 큰 하나 — 재료 하나가 레시피 여럿에 걸려도 값이 부풀지 않는다
		const fusion = progress[0]?.gain ?? 0;
		const k = g.keywordId?.toUpperCase() ?? '';
		const deckFit = (this.deck.keywords as readonly string[]).includes(k) ? q(fitOf(k, this.supply)) : 0;
		return { g, rf, fire: rf.fire, value, fusion, score: q(value * RULES.fireWeight[rf.fire] + fusion), deckFit, progress };
	}
}

// ── 차 ────────────────────────────────────────────────────────

/** 받침이 있으면 「과」, 없으면 「와」. 끝 글자가 한글도 숫자도 아니면 「와」 */
function wa(word: string): string {
	const c = word.trim().at(-1) ?? '';
	const code = c.charCodeAt(0);
	if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 === 0 ? '와' : '과';
	// 영 일 이 삼 사 오 육 칠 팔 구
	if (/[0-9]/.test(c)) return '013678'.includes(c) ? '과' : '와';
	return '와';
}

/** 받침이 있으면(ㄹ 받침 빼고) 「으로」, 없으면 「로」 */
function ro(word: string): string {
	const code = (word.trim().at(-1) ?? '').charCodeAt(0);
	if (code >= 0xac00 && code <= 0xd7a3) {
		const jong = (code - 0xac00) % 28;
		return jong === 0 || jong === 8 ? '로' : '으로';
	}
	return '로';
}

/**
 * 점수의 0.001 칸. **순위는 이 칸으로 먼저 가른다** — 칸이 같으면(「사실상 동점」) 그다음 키
 * (덱 키워드 적합 → 값 → id …)가 순서를 정한다. 그래야 근거가 이름 대는 키가 실제로 순서를 정한
 * 키다. 날 점수로 먼저 가르면 0.32003 과 0.31998 이 점수로 갈렸는데 근거는 다른 키를 댄다.
 */
export const scoreBand = (x: number) => Math.round(x * 1e3);

export interface Ranked {
	name: string;
	score: number;
	/**
	 * 순서 키 — 앞에서부터 본다. `[라벨, 값]`. 첫 키는 늘 `['점수', scoreBand(score)]` 다.
	 * 수는 큰 쪽이, 문자열(id)은 작은 쪽이 앞선다. **정렬과 근거가 같은 키를 쓴다.**
	 */
	keys: Array<[string, number | string]>;
}

/** 순서 — 키를 앞에서부터 */
export function compareRanked(a: Ranked, b: Ranked): number {
	for (let i = 0; i < a.keys.length; i++) {
		const x = a.keys[i]![1];
		const y = b.keys[i]?.[1];
		if (x === y || y === undefined) continue;
		if (typeof x === 'number' && typeof y === 'number') return y - x;
		return String(x) < String(y) ? -1 : 1;
	}
	return 0;
}

/** 두 항목을 처음 가른 키의 라벨 */
function decider(a: Ranked, b: Ranked): string {
	for (let i = 0; i < a.keys.length; i++) {
		const [label, x] = a.keys[i]!;
		if (x !== b.keys[i]?.[1]) return label;
	}
	return 'id 순';
}

/**
 * 1위는 2위와의 차, 나머지는 1위와의 차. 점수 칸(0.001)이 같으면 「사실상 동점」과 **실제로 순서를
 * 가른 키**. 칸이 다르면 차를 적는다 — 소수 둘째 자리로 안 갈리면 셋째, 0.001 미만이면 넷째 자리.
 */
export function margin(n: number, list: Ranked[]): string {
	if (list.length === 1) return '후보 하나';
	const me = list[n]!;
	const other = n === 0 ? list[1]! : list[0]!;
	const rank = n === 0 ? '2위' : '1위';
	if (me.keys[0]![1] === other.keys[0]![1]) {
		const key = n === 0 ? decider(me, other) : decider(other, me);
		return `${rank} ${other.name}${wa(other.name)} 사실상 동점 — ${key}${ro(key)} 갈림`;
	}
	const d = Math.abs(me.score - other.score);
	return `${rank} ${other.name}보다 ${n === 0 ? '+' : '−'}${d < 0.001 ? d.toFixed(4) : d < 0.005 ? d.toFixed(3) : f2(d)}`;
}

/** 기프트의 순서 키 — 점수 칸 → 덱 키워드 적합 → 값 → id */
function giftRanked(world: World, x: Scored): Ranked {
	return {
		name: giftName(world, x.g.id),
		score: x.score,
		keys: [['점수', scoreBand(x.score)], ['덱 키워드 적합', x.deckFit], ['값', x.value], ['id 순', x.g.id]],
	};
}

/** 기프트를 순서대로 */
function sortGifts(world: World, gifts: Scored[]): Scored[] {
	return gifts
		.map((x) => ({ x, r: giftRanked(world, x) }))
		.sort((a, b) => compareRanked(a.r, b.r))
		.map(({ x }) => x);
}

// ── 기프트 ────────────────────────────────────────────────────

function giftHeadline(s: Scored, n: number, all: Scored[], deck: Deck, world: World): string {
	if (s.g.id in UNIVERSAL_KEYWORD_GIFTS) return `보유자 한정 아닌 키워드 기프트 — ${s.rf.source ?? ''}`;
	if (s.fire === 'off') return s.fusion > 0 ? `꺼짐 — 합성 재료로만 값(${giftName(world, s.progress[0]!.resultId)})` : '꺼짐 — 이 편성에서 안 켜짐';
	const top = s.progress[0];
	if (top && s.fusion > s.value * RULES.fireWeight[s.fire]) {
		return `합성 재료 — ${giftName(world, top.resultId)} ${top.after}/${top.total}${top.after === top.total ? ' 완성' : ''}`;
	}
	if (s.deckFit > 0 || deck.keywords.some((k) => s.g.keywordId?.toUpperCase() === k)) return '덱 키워드 핵심';
	const own = all.filter((x) => x.deckFit > 0 || deck.keywords.some((k) => x.g.keywordId?.toUpperCase() === k));
	if (own.length === 0) return '후보에 덱 키워드 없음 — 등급으로 차선';
	if (n === 0) {
		const d = own[0]!;
		const why = d.fire !== 'on' ? `그쪽이 ${FIRE_KO[d.fire]}` : s.fusion > 0 ? '합성 몫 때문' : '등급 때문';
		return `덱 키워드 후보 ${giftName(world, d.g.id)}보다 앞섬 — ${why}`;
	}
	return '덱 키워드 아님';
}

/** `packId` 가 null 이면 시작 기프트(어느 팩도 아니라 전용이 없다) */
export function rankGiftOffers(world: World, deck: Deck, held: string[], packId: string | null, offered: string[]): GiftPick[] {
	if (offered.length === 0) return [];
	const ranked = rankInput(world, deck, held, [{ id: packId ?? '', giftIds: offered }]);
	const supply = ranked.axisSupply;
	const scorer = new Scorer(world, deck, held, supply);
	const scored = sortGifts(world, ranked.packs[0]!.gifts.map((g) => scorer.score(g)));
	const list: Ranked[] = scored.map((x) => giftRanked(world, x));

	return scored.map((s, n) => {
		const { g } = s;
		const why: string[] = [giftHeadline(s, n, scored, deck, world), fitText(g.keywordId, supply, deck), tierKo(g.tier), fireText(s.rf)];
		if (g.chainDepth !== null) why.push(`보유 기프트 연쇄 ${g.chainDepth}홉`);
		if (g.exclusive) why.push('팩 전용');
		for (const p of s.progress.slice(0, 2)) {
			const done = p.after === p.total ? ' — 다음 상점에서 합성' : '';
			why.push(`${giftName(world, p.resultId)} 재료 ${p.after}/${p.total}${p.result > 0 ? '' : '(덱에서 안 쓰는 결과물)'}${done}`);
		}
		why.push(margin(n, list));
		why.push(`(점수 ${f2(s.value)}×${RULES.fireWeight[s.fire]}${s.fusion > 0 ? ` + 합성 ${f2(s.fusion)}` : ''} = ${f2(s.score)})`);
		return {
			giftId: g.id,
			name: giftName(world, g.id),
			value: s.value,
			fire: s.fire,
			keywordId: g.keywordId,
			tier: g.tier,
			exclusive: g.exclusive,
			fusion: s.fusion,
			score: s.score,
			why,
		};
	});
}

// ── 팩 ───────────────────────────────────────────────────────

/**
 * 뽑기 `k` 번의 최댓값 기댓값 — 복원 추출 근사. 점수 오름차순으로 누적 확률 C 를 쌓으면
 * P(최댓값 = s_i) = C_i^k − C_{i−1}^k.
 */
export function expectedBest(items: ReadonlyArray<{ score: number; weight: number }>, k: number): number {
	const total = items.reduce((s, x) => s + x.weight, 0);
	if (!(total > 0)) return 0;
	const sorted = [...items].sort((a, b) => a.score - b.score);
	let c = 0;
	let e = 0;
	for (const x of sorted) {
		const next = c + x.weight / total;
		e += x.score * (next ** k - c ** k);
		c = next;
	}
	return e;
}

/** 팩 점수가 이만큼 안 갈리면 「팩 풀이 사실상 같음」 */
const SAME_POOL = 0.01;

/** `gone` — 합성에 써서 사라진 기프트(다시 안 나온다) */
export function rankPackOffers(world: World, deck: Deck, held: string[], offered: string[], gone: ReadonlySet<string> = new Set()): PackPick[] {
	if (offered.length === 0) return [];
	const owned = new Set([...held, ...gone]);
	// 집을 수 있는 것 — 후보 뽑기(`offerGifts`)와 같은 풀이다
	const pools = new Map(offered.map((id) => [id, giftPool(world, id, owned)]));
	const ranked = rankInput(world, deck, held, offered.map((id) => ({ id, giftIds: pools.get(id)! })));
	const supply = ranked.axisSupply;
	const scorer = new Scorer(world, deck, held, supply);
	const k = RULES.giftOffers;

	const rows = offered.map((id) => {
		const gifts = sortGifts(world, ranked.packs.find((p) => p.id === id)!.gifts.map((g) => scorer.score(g)));
		const weights = gifts.map((s) => giftWeight(world, deck.keywords, s.g.id));
		const total = weights.reduce((a, b) => a + b, 0);
		const isOwn = gifts.map((s) => isDeckKeyword(world, deck.keywords, s.g.id));
		const own = gifts.filter((_, n) => isOwn[n]);
		// 한 번 뽑을 때 덱 키워드가 나올 확률 — 후보 뽑기와 같은 무게(`giftWeight`)로 센다
		const ownWeight = weights.reduce((a, w, n) => a + (isOwn[n] ? w : 0), 0);
		const share = total > 0 ? q(ownWeight / total) : 0;
		const mean = gifts.length > 0 ? q(gifts.reduce((a, s) => a + s.value, 0) / gifts.length) : 0;
		const score = q(expectedBest(gifts.map((s, n) => ({ score: s.score, weight: weights[n]! })), k));
		const noData = (world.packGifts.get(id)?.length ?? 0) === 0;
		return { id, name: world.packNames.get(id) ?? id, gifts, own, share, mean, score, noData };
	});
	// 점수 칸 → 덱 키워드 비율 → 평균 값 → 집을 기프트 수 → id. 데이터 없는 팩은 점수 0 · 키 0 이라 뒤로 간다
	const rankedOf = (r: (typeof rows)[number]): Ranked => ({
		name: r.name,
		score: r.score,
		keys: [['점수', scoreBand(r.score)], ['덱 키워드 비율', r.share], ['평균 값', r.mean], ['기프트 수', r.gifts.length], ['id 순', r.id]],
	});
	rows.sort((a, b) => compareRanked(rankedOf(a), rankedOf(b)));
	const list: Ranked[] = rows.map(rankedOf);
	const top = rows[0]!.score;

	return rows.map((r, n) => {
		const why: string[] = [];
		if (r.noData) {
			why.push('기프트 데이터 없음(미수집)');
			why.push(margin(n, list));
			why.push('(점수 0 — 이 팩의 기프트 표가 비었다. 0점이 아니라 모름이다)');
			return { packId: r.id, name: r.name, score: r.score, noData: true as const, why };
		}
		if (r.gifts.length === 0) {
			why.push('집을 기프트 없음 — 전부 보유 · 합성 결과물');
			why.push(margin(n, list));
			return { packId: r.id, name: r.name, score: r.score, why };
		}
		// 첫 줄 — 한 줄 판정
		const close = rows.length > 1 && Math.abs(n === 0 ? top - rows[1]!.score : top - r.score) < SAME_POOL;
		const best = r.gifts[0]!;
		if (close) why.push('팩 풀이 사실상 같음');
		else if (r.own.length === 0) why.push('덱 키워드 기프트 없음 — 등급으로 차선');
		else if (best.progress[0] && best.fusion > best.value * RULES.fireWeight[best.fire]) {
			why.push(`합성 재료(${giftName(world, best.progress[0].resultId)}) 때문에`);
		} else {
			// 덱 키워드 중 이 팩에 가장 많은 것
			const kw = [...deck.keywords].sort(
				(a, b) =>
					r.own.filter((s) => s.g.keywordId?.toUpperCase() === b).length -
					r.own.filter((s) => s.g.keywordId?.toUpperCase() === a).length,
			)[0]!;
			why.push(`${KEYWORD_KO[kw]}(인격 ${Math.round(fitOf(kw, supply) * supply.fieldSize)}/${supply.fieldSize}) 기프트 때문에`);
		}
		const counts = deck.keywords.map((kw) => ({ kw, c: r.own.filter((s) => s.g.keywordId?.toUpperCase() === kw).length }));
		why.push(
			`${
				counts.length === 1
					? `${KEYWORD_KO[counts[0]!.kw]} 기프트 ${counts[0]!.c}/${r.gifts.length}`
					: `${counts.map(({ kw, c }) => `${KEYWORD_KO[kw]} ${c}`).join(' · ')} / 기프트 ${r.gifts.length}`
			} · 기대 최고 ${f2(r.score)}`,
		);
		// 후보 3개에 덱 키워드가 하나라도 낄 확률(복원 근사)
		why.push(`보상 후보에 덱 키워드가 낄 확률 ${Math.round((1 - (1 - r.share) ** k) * 100)}%`);
		why.push(
			`상위: ${r.gifts
				.slice(0, 2)
				.map((s) => `${giftName(world, s.g.id)}(${keywordKo(s.g.keywordId)}·${tierKo(s.g.tier)}·${FIRE_KO[s.fire]} ${f2(s.score)})`)
				.join(', ')}`,
		);
		const off = r.gifts.filter((s) => s.fire === 'off').length;
		if (off > 0) why.push(`꺼짐 ${off}/${r.gifts.length}`);
		const excl = r.gifts.filter((s) => s.g.exclusive).length;
		if (excl > 0) why.push(`전용 ${excl}`);
		const prog = scorer.progressOf(r.gifts.map((s) => s.g.id)).filter((x) => x.result > 0).slice(0, 2);
		for (const x of prog) {
			why.push(`합성 재료 +${x.after - x.before}(${giftName(world, x.resultId)} ${x.before}/${x.total}→${x.after}/${x.total})`);
		}
		why.push(margin(n, list));
		why.push(`(점수 = 보상 후보 ${k}개 중 최고 기프트 점수의 기댓값 · 덱 키워드 무게 ×${RULES.keywordWeight})`);
		return { packId: r.id, name: r.name, score: r.score, why };
	});
}
