/**
 * 후보 순위와 근거 문장.
 *
 * **점수는 새로 세지 않는다.** 팩 점수는 화면과 같은 `rankPacksPure` 의 `score` 이고, 기프트의
 * 값 · 켜짐 · 전용도 그 함수가 낸 것을 쓴다. 여기서 더하는 셈은 기프트 하나의 합성 증분뿐이다.
 *
 *   기프트 점수 = 값 × 켜짐 가중(on 1 · possible 0.5 · off 0) + 합성 증분
 *   합성 증분   = fusionOf(보유 ∪ {이 기프트}) − fusionOf(보유), 후보 수 1
 *
 * **근거 문장이 이 파일의 산출물이다.** 사람(전문가)이 자기 판단과 견주어 읽는다 — 그래서
 * 「적합」 같은 말만 쓰지 않고 수를 붙인다(출격 몇 명 중 몇, 조건 몇/몇, 재료 몇/몇).
 */
import { judgeGiftsPure } from '@/lib/engine/v2/judge';
import { reachOf, type Recipe } from '@/lib/engine/v2/fusion';
import { rankPacksPure, type RankedGift, type RankedPack } from '@/lib/engine/v2/pack-rank';
import { fitOf, fusionOf, type AxisSupply } from '@/lib/engine/v2/score';
import type { Deck } from './deck';
import { runFireOf, type Fire, type RunFire, type RunReason } from './fire';
import { KEYWORDS, KEYWORD_KO, RULES, type Keyword } from './rules';
import type { World } from './world';

export type { Fire } from './fire';

export interface PackPick {
	packId: string;
	name: string;
	/** `rankPacksPure` 의 `score.score` 그대로 */
	score: number;
	why: string[];
}

export interface GiftPick {
	giftId: string;
	name: string;
	/** `valueOf` — 적합 · 등급 · 전용의 저울 합(0~1) */
	value: number;
	fire: Fire;
	keywordId: string | null;
	/** 1~5, EX 는 null */
	tier: number | null;
	exclusive: boolean;
	/** 합성 증분 */
	fusion: number;
	/** 값 × 켜짐 가중 + 합성 증분 */
	score: number;
	why: string[];
}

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

/** 합성 도달 C 는 결과물의 순수 적합도만 본다 — `rankPacksPure` 와 같은 자 */
function resultFitOf(world: World, supply: AxisSupply): Map<string, number> {
	return new Map([...world.resultKeyword].map(([id, kw]) => [id, fitOf(kw, supply)]));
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

interface Progress {
	resultId: string;
	before: number;
	after: number;
	total: number;
	fit: number;
	/** (도달 증분) × 결과물 적합 — 점수가 보는 몫 */
	gain: number;
}

/**
 * `add` 를 더하면 재료가 늘어나는 레시피들. 결과물마다 가장 가까운 레시피 하나.
 * 정렬: 점수 몫 · 적합 · 진척 · 결과물 id.
 */
function progressOf(world: World, held: ReadonlySet<string>, add: readonly string[], fit: Map<string, number>): Progress[] {
	const after = new Set([...held, ...add]);
	const best = new Map<string, Progress>();
	for (const r of world.data.recipes) {
		if (held.has(r.giftId)) continue;
		const b = filled(r, held);
		const a = filled(r, after);
		if (a <= b) continue;
		const f = fit.get(r.giftId) ?? 0;
		const p: Progress = {
			resultId: r.giftId,
			before: b,
			after: a,
			total: r.slots.length,
			fit: f,
			gain: (reachOf(r, after) - reachOf(r, held)) * f,
		};
		const cur = best.get(r.giftId);
		if (!cur || p.after / p.total > cur.after / cur.total || (p.after / p.total === cur.after / cur.total && p.gain > cur.gain)) {
			best.set(r.giftId, p);
		}
	}
	return [...best.values()].sort(
		(x, y) => y.gain - x.gain || y.fit - x.fit || y.after / y.total - x.after / x.total || (x.resultId < y.resultId ? -1 : x.resultId > y.resultId ? 1 : 0),
	);
}

// ── 기프트 ────────────────────────────────────────────────────

interface Scored {
	g: RankedGift;
	/** 런 켜짐 — 화면의 `g.fire` 가 아니라 이것을 쓴다(`fire.ts`) */
	rf: RunFire;
	fire: Fire;
	fusion: number;
	score: number;
}

function scoreGifts(world: World, deck: Deck, held: string[], gifts: RankedGift[], supply: AxisSupply): Scored[] {
	const owned = new Set(held);
	const resultFit = resultFitOf(world, supply);
	const base = fusionOf({ recipes: world.data.recipes, resultFit, have: owned, owned, candidates: 1 });
	return gifts.map((g) => {
		const fusion =
			fusionOf({ recipes: world.data.recipes, resultFit, have: new Set([...owned, g.id]), owned, candidates: 1 }) - base;
		const rf = runFireOf(world, deck, supply, g.id, g.keywordId);
		return { g, rf, fire: rf.fire, fusion, score: g.value * RULES.fireWeight[rf.fire] + fusion };
	});
}

const byScore = (a: Scored, b: Scored) =>
	b.score - a.score || b.g.value - a.g.value || (a.g.id < b.g.id ? -1 : a.g.id > b.g.id ? 1 : 0);

/** `packId` 가 null 이면 시작 기프트(어느 팩도 아니라 전용이 없다) */
export function rankGiftOffers(world: World, deck: Deck, held: string[], packId: string | null, offered: string[]): GiftPick[] {
	if (offered.length === 0) return [];
	const ranked = rankInput(world, deck, held, [{ id: packId ?? '', giftIds: offered }]);
	const supply = ranked.axisSupply;
	const resultFit = resultFitOf(world, supply);
	const owned = new Set(held);
	const scored = scoreGifts(world, deck, held, ranked.packs[0]!.gifts, supply).sort(byScore);

	return scored.map((s, n) => {
		const { g } = s;
		const why: string[] = [fitText(g.keywordId, supply, deck), tierKo(g.tier), fireText(s.rf)];
		if (g.chainDepth !== null) why.push(`보유 기프트 연쇄 ${g.chainDepth}홉`);
		if (g.exclusive) why.push('팩 전용');
		const prog = progressOf(world, owned, [g.id], resultFit).slice(0, 2);
		for (const p of prog) {
			why.push(`${giftName(world, p.resultId)} 재료 ${p.after}/${p.total}${p.fit > 0 ? '' : '(덱 밖 결과물)'}`);
		}
		why.push(`점수 ${f2(g.value)}×${RULES.fireWeight[s.fire]}${s.fusion > 0 ? ` + 합성 ${f2(s.fusion)}` : ''} = ${f2(s.score)}`);
		why.push(margin(n, scored.map((x) => ({ name: giftName(world, x.g.id), score: x.score })), '값 · id 순'));
		return {
			giftId: g.id,
			name: giftName(world, g.id),
			value: g.value,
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

/** 받침이 있으면 「과」, 없으면 「와」. 끝 글자가 한글도 숫자도 아니면 「와」 */
function wa(word: string): string {
	const c = word.trim().at(-1) ?? '';
	const code = c.charCodeAt(0);
	if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 === 0 ? '와' : '과';
	// 영 일 이 삼 사 오 육 칠 팔 구
	if (/[0-9]/.test(c)) return '013678'.includes(c) ? '과' : '와';
	return '와';
}

/**
 * 1위는 2위와의 차, 나머지는 1위와의 차. 소수 둘째 자리로 안 갈리면 셋째 자리까지.
 * 점수가 같으면 무엇으로 갈랐는지(`tie`)를 적는다.
 */
function margin(n: number, list: Array<{ name: string; score: number }>, tie: string): string {
	if (list.length === 1) return '후보 하나';
	const gap = (d: number) => (d < 0.005 ? d.toFixed(3) : f2(d));
	const other = n === 0 ? list[1]! : list[0]!;
	const d = Math.abs(list[0]!.score - (n === 0 ? list[1]! : list[n]!).score);
	const rank = n === 0 ? '2위' : '1위';
	if (d === 0) return `${rank} ${other.name}${wa(other.name)} 동점 — ${tie}`;
	return `${rank} ${other.name}보다 ${n === 0 ? '+' : '−'}${gap(d)}`;
}

// ── 팩 ───────────────────────────────────────────────────────

export function rankPackOffers(world: World, deck: Deck, held: string[], offered: string[]): PackPick[] {
	if (offered.length === 0) return [];
	const ranked = rankInput(
		world,
		deck,
		held,
		offered.map((id) => ({ id, giftIds: world.packGifts.get(id) ?? [] })),
	);
	const supply = ranked.axisSupply;
	const resultFit = resultFitOf(world, supply);
	const owned = new Set(held);
	// 집을 수 있는 것 — 보유 · 합성 결과물은 후보 밖이다
	const poolOf = (p: RankedPack) => p.gifts.filter((g) => !g.owned && !world.fusionResults.has(g.id));
	/**
	 * 점수는 `rankPacksPure` 그대로다. **동점만 여기서 가른다** — 발동(`live`)이 0 이면 점수가
	 * 0 이 되어(후보 기프트에 살아 있는 조건이 없을 때) 기프트가 아예 없는 팩과 비긴다.
	 * id 순으로 두면 엔진이 빈 팩을 고른다(실측 시드 2 화상 6층). 값+합성 → 집을 기프트 수 → id.
	 */
	const packs = [...ranked.packs].sort(
		(a, b) =>
			b.score.score - a.score.score ||
			b.score.fit + b.score.fusion - (a.score.fit + a.score.fusion) ||
			poolOf(b).length - poolOf(a).length ||
			(a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
	);
	const list = packs.map((p) => ({ name: world.packNames.get(p.id) ?? p.id, score: p.score.score }));

	return packs.map((p, n) => {
		const pool = poolOf(p);
		const why: string[] = [];
		if (pool.length === 0) {
			why.push('집을 기프트 없음');
		} else {
			const counts = deck.keywords.map((k) => ({ k, c: pool.filter((g) => g.keywordId?.toUpperCase() === k).length }));
			why.push(
				counts.length === 1
					? `${KEYWORD_KO[counts[0]!.k]} 기프트 ${counts[0]!.c}/${pool.length}`
					: `${counts.map(({ k, c }) => `${KEYWORD_KO[k]} ${c}`).join(' · ')} / 기프트 ${pool.length}`,
			);
			const top = scoreGifts(world, deck, held, pool, supply).sort(byScore).slice(0, 2);
			why.push(
				`상위: ${top
					.map(({ g, fire }) => `${giftName(world, g.id)}(${keywordKo(g.keywordId)}·${tierKo(g.tier)}·${FIRE_KO[fire]})`)
					.join(', ')}`,
			);
			const off = pool.filter((g) => g.fire === 'off').length;
			if (off > 0) why.push(`꺼짐 ${off}/${pool.length}`);
			const excl = pool.filter((g) => g.exclusive).length;
			if (excl > 0) why.push(`전용 ${excl}`);
			const prog = progressOf(world, owned, pool.map((g) => g.id), resultFit).filter((x) => x.fit > 0).slice(0, 2);
			for (const x of prog) {
				why.push(`합성 재료 +${x.after - x.before}(${giftName(world, x.resultId)} ${x.before}/${x.total}→${x.after}/${x.total})`);
			}
		}
		const s = p.score;
		if (pool.length > 0 && s.live === 0) why.push('발동 0 — 후보 기프트에 살아 있는 발동 조건이 없다');
		why.push(`점수 (값 ${f2(s.fit)} + 합성 ${f2(s.fusion)}) × 발동 ${f2(s.live)} = ${f2(s.score)}`);
		why.push(margin(n, list, '값+합성 · 기프트 수 · id 순'));
		return { packId: p.id, name: world.packNames.get(p.id) ?? p.id, score: s.score, why };
	});
}
