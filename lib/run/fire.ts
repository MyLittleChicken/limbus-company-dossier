/**
 * 런 켜짐 — 런 시뮬레이터가 점수에 쓰는 켜짐(on · possible · off).
 *
 * **화면의 켜짐(`pack-rank.ts` 의 `fireOf`)과 따로 둔다.** 화면은 절 판정을 있는 그대로
 * 보여 주는 자리라 고치지 않는다(골든). 런은 「이 덱이 이 기프트를 실제로 굴리나」를 물어
 * 점수를 매기므로, 절 판정에서 두 가지를 런 맥락으로 푼다.
 *
 *   1. **자리 조건(`deployment`, 「N번 자리 채움」)은 빼고 본다.** 출격 7 이면 1–7번 자리는
 *      늘 차 있어 이 조건은 언제나 충족이다 — 그것만으로 「켜짐」이 되면 덱과 무관한 기프트가
 *      켜짐 1.0 을 받는다. 자리 조건은 「누구에게 적용되나」라는 범위 한정으로 읽는다.
 *   2. **「X 전투 중」(판정 불가인 축 조건)은 덱의 공급으로 푼다.** 출격 인격 중 X 를 부여하는
 *      인격(tag 층)이 있으면 충족, 없으면 미충족이다. 전투 중에 X 가 생기는지는 그 X 를 주는
 *      인격이 있는지가 가른다.
 *
 * 그리고 **키워드 판정**을 하나 더 얹는다 — 축 키워드(화상 … 충전)가 붙은 기프트는
 * 덱 키워드면 켜짐 · 덱 밖이지만 출격에 공급이 있으면 가능 · 공급 0 이면 꺼짐.
 * 최종 켜짐 = min(절 판정, 키워드 판정). 키워드 없는 기프트는 절 판정 그대로다.
 * 보유자 한정이 아닌 키워드 기프트(`UNIVERSAL_KEYWORD_GIFTS`)는 키워드 판정 대신 **원천 판정**을 한다
 * (`UNIVERSAL_SOURCE`, 사용자 확인) — 네뷸라이저는 늘 켜짐, 네잎클로버 · 명경지수는 출격에 호흡 인격이
 * 있거나 네뷸라이저를 가졌을 때, 미적 감각은 출격에 침잠 인격이 있거나 침잠 원천 기프트를 가졌을 때만
 * 켜짐이고 아니면 꺼짐이다.
 *
 * 절 판정에 조건이 하나도 없으면(「발동 조건 데이터 없음」) 키워드 판정이 정한다 —
 * 덱 키워드 기프트를 데이터가 비었다는 까닭으로 반(×0.5)으로 깎지 않는다.
 */
import { judgeCond, type AbilityCond } from '@/lib/engine/v2/ability';
import { fitOf, type AxisSupply } from '@/lib/engine/v2/score';
import { KEYWORD_KO, KEYWORDS, UNIVERSAL_KEYWORD_GIFTS, UNIVERSAL_SOURCE, type Keyword } from './rules';
import type { Deck } from './deck';
import type { World } from './world';

export type Fire = 'on' | 'possible' | 'off';

/** 조건 하나 — 자리 조건은 이미 빠졌다 */
export interface RunReason {
	refKind: string;
	refId: string;
	verdict: 'satisfied' | 'unsatisfied' | 'unknown';
	have: number;
	need: number | null;
	/** field · roster · waiting */
	scope: string;
	/** tag(인격) · skill(스킬) · any */
	supply: string;
	/** 「X 전투 중」을 덱 공급으로 푼 것 */
	resolved: boolean;
}

export interface RunFire {
	fire: Fire;
	/** 절 판정. 조건이 하나도 없으면 'nodata' */
	clause: Fire | 'nodata';
	/** 키워드 판정. 축 키워드가 아니거나 보유자 한정이 아닌 기프트면 null */
	keyword: Fire | null;
	/** 보유자 한정 아닌 키워드 기프트의 원천 판정 까닭(`sourceFire`) */
	source?: string;
	reasons: RunReason[];
	/** 뺀 자리 조건 수 */
	slotsDropped: number;
	/** 뺀 자리 조건 중 충족이던 것이 있나 — 통계용(「자리만으로 켜짐」을 세려고) */
	slotSatisfied: boolean;
}

const AXIS = new Set<string>(KEYWORDS);
const RANK: Record<Fire, number> = { off: 0, possible: 1, on: 2 };
const minFire = (a: Fire, b: Fire): Fire => (RANK[a] <= RANK[b] ? a : b);

/** 출격 중 그 키워드를 부여하는(tag 층) 인격 수 */
export function deployedTag(world: World, deck: Deck, keyword: string): number {
	const tags = tagMapOf(world);
	return deck.squad.field.filter((id) => tags.get(id)?.includes(keyword as Keyword)).length;
}

const tagCache = new WeakMap<World, Map<string, readonly Keyword[]>>();
function tagMapOf(world: World): Map<string, readonly Keyword[]> {
	let m = tagCache.get(world);
	if (!m) {
		m = new Map(world.identities.map((i) => [i.id, i.tag]));
		tagCache.set(world, m);
	}
	return m;
}

type Clause = Pick<RunFire, 'clause' | 'reasons' | 'slotsDropped' | 'slotSatisfied'>;

/** 절 판정은 편성에만 달렸다 — 덱마다 한 번 센다 */
const clauseCache = new WeakMap<Deck, Map<string, Clause>>();

function clauseOf(world: World, deck: Deck, giftId: string): Clause {
	let cache = clauseCache.get(deck);
	if (!cache) {
		cache = new Map();
		clauseCache.set(deck, cache);
	}
	const hit = cache.get(giftId);
	if (hit) return hit;

	const { data } = world;
	const squad = deck.squad;
	const abilities = data.abilities.get(giftId) ?? [];
	const conds = data.abilityConds.get(giftId);
	let slotsDropped = 0;
	let slotSatisfied = false;
	const judged = new Map<AbilityCond, RunReason>();
	const judge = (c: AbilityCond): RunReason => {
		const done = judged.get(c);
		if (done) return done;
		const j = judgeCond(data.supply, squad, c);
		let r: RunReason = {
			refKind: c.refKind, refId: c.refId, verdict: j.verdict, have: j.have, need: j.need,
			scope: c.scope, supply: c.supply, resolved: false,
		};
		if (j.verdict === 'unknown' && c.refKind === 'axis' && AXIS.has(c.refId)) {
			const n = deployedTag(world, deck, c.refId);
			r = { ...r, verdict: n > 0 ? 'satisfied' : 'unsatisfied', have: n, need: 1, resolved: true };
		}
		judged.set(c, r);
		return r;
	};
	/** 자리 조건을 뺀 그 능력의 조건 */
	const condsOf = (ordinal: number): AbilityCond[] => {
		const all = conds?.get(String(ordinal)) ?? [];
		const kept = all.filter((c) => c.refKind !== 'deployment');
		for (const c of all) {
			if (c.refKind !== 'deployment') continue;
			slotsDropped += 1;
			if (judgeCond(data.supply, squad, c).verdict === 'satisfied') slotSatisfied = true;
		}
		return kept;
	};

	const reasons: RunReason[] = [];
	const keptBy = new Map<number, AbilityCond[]>();
	for (const a of abilities) {
		const kept = condsOf(a.ordinal);
		keptBy.set(a.ordinal, kept);
		for (const c of kept) reasons.push(judge(c));
	}

	// 켜질 수 있나 — `ability.ts` 와 같은 결합(능력 간 OR · group 간 AND · group 안 OR)
	const independent = abilities.filter((a) => a.refines === null);
	const fires = (cs: AbilityCond[]): boolean => {
		if (cs.length === 0) return true;
		const groups = new Map<number, AbilityCond[]>();
		for (const c of cs) groups.set(c.group, [...(groups.get(c.group) ?? []), c]);
		return [...groups.values()].every((g) => g.some((c) => judge(c).verdict !== 'unsatisfied'));
	};
	const fireable =
		independent.length === 0 || independent.some((a) => a.unconditional || fires(keptBy.get(a.ordinal) ?? []));

	const clause: Clause['clause'] = !fireable
		? 'off'
		: reasons.length === 0
			? 'nodata'
			: reasons.every((r) => r.verdict === 'satisfied')
				? 'on'
				: 'possible';
	const out: Clause = { clause, reasons, slotsDropped, slotSatisfied };
	cache.set(giftId, out);
	return out;
}

/** 키워드 판정. 대상이 아니면 null */
export function keywordFire(deck: Deck, supply: AxisSupply, giftId: string, keywordId: string | null): Fire | null {
	const k = keywordId?.toUpperCase() ?? '';
	if (!AXIS.has(k) || giftId in UNIVERSAL_KEYWORD_GIFTS) return null;
	if (deck.keywords.includes(k as Keyword)) return 'on';
	return fitOf(k, supply) > 0 ? 'possible' : 'off';
}

/**
 * 보유자 한정 아닌 키워드 기프트의 원천 판정. 대상이 아니면 null.
 * 원천 = 출격에 그 키워드를 거는(tag 층) 인격 · 원천 기프트 보유. 없으면 꺼짐.
 */
export function sourceFire(world: World, deck: Deck, giftId: string, held: ReadonlySet<string>): { fire: Fire; by: string } | null {
	if (!(giftId in UNIVERSAL_KEYWORD_GIFTS)) return null;
	const need = UNIVERSAL_SOURCE[giftId];
	if (!need) return { fire: 'on', by: '얻기만 해도 켜짐' };
	const n = deployedTag(world, deck, need.keyword);
	if (n > 0) return { fire: 'on', by: `출격 ${KEYWORD_KO[need.keyword]} 인격 ${n}명` };
	const own = need.enablers.find((id) => held.has(id));
	if (own) return { fire: 'on', by: `원천 기프트 보유(${world.gifts.get(own)?.name ?? own})` };
	return { fire: 'off', by: `원천 없음 — 출격 ${KEYWORD_KO[need.keyword]} 인격 · 원천 기프트 둘 다 없다` };
}

export function runFireOf(
	world: World,
	deck: Deck,
	supply: AxisSupply,
	giftId: string,
	keywordId: string | null,
	held: ReadonlySet<string> = new Set(),
): RunFire {
	const c = clauseOf(world, deck, giftId);
	const keyword = keywordFire(deck, supply, giftId, keywordId);
	// 조건 데이터가 없으면 키워드(보유자 한정 아닌 기프트는 원천)가 정한다
	const source = sourceFire(world, deck, giftId, held);
	const base: Fire = source?.fire ?? keyword ?? 'on';
	const fire = c.clause === 'nodata' ? (source?.fire ?? keyword ?? 'possible') : minFire(c.clause, base);
	return { fire, keyword, ...(source ? { source: source.by } : {}), ...c };
}
