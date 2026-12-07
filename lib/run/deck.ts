/**
 * 키워드 덱 생성 — 단일 7 · 듀얼 21.
 *
 * 12 슬롯 = 서로 다른 수감자 12. 출격 7 은 게이트를 만족하는 조합 중 체급 합 최대,
 * 대기 5 는 남은 수감자 중 덱 키워드 부여 수감자 먼저(체급순), 그다음 범용(체급순). 동점은 identityId 오름차순. 결정적이다.
 */
import type { Squad } from '@/lib/engine/v2/types';
import { KEYWORDS, KEYWORD_KO, RULES, type Keyword } from './rules';
import type { IdentityInfo, World } from './world';

export interface DeckSlot {
	identityId: string;
	name: string;
	sinnerId: number;
	role: 'gate' | 'free' | 'backup';
	grants: Keyword[];
	strength: number;
	note: string;
}

export interface Deck {
	key: string;
	keywords: Keyword[];
	label: string;
	/** 12 슬롯 — 순서 = 편성 순서 */
	slots: DeckSlot[];
	/** 키워드별 출격 부여 수 */
	gate: Record<string, number>;
	squad: Squad;
}

export type DeckResult =
	| Deck
	| { key: string; keywords: Keyword[]; label: string; infeasible: true; reason: string };

/** KEYWORDS 순으로 정렬해 '+' 로 잇는다 */
export function deckKey(keywords: Keyword[]): string {
	return KEYWORDS.filter((k) => keywords.includes(k)).join('+');
}

function deckLabel(keywords: Keyword[]): string {
	return `「${KEYWORDS.filter((k) => keywords.includes(k)).map((k) => KEYWORD_KO[k]).join('/')}」`;
}

/** 단일 7 + 듀얼 21 = 28, KEYWORDS 순 */
export function allDeckSpecs(): Keyword[][] {
	const specs: Keyword[][] = KEYWORDS.map((k) => [k]);
	for (let i = 0; i < KEYWORDS.length; i++) {
		for (let j = i + 1; j < KEYWORDS.length; j++) specs.push([KEYWORDS[i]!, KEYWORDS[j]!]);
	}
	return specs;
}

/** 체급 내림차순 → id 오름차순 */
const better = (a: IdentityInfo, b: IdentityInfo) =>
	b.strength - a.strength || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

interface State {
	sum: number;
	picks: IdentityInfo[];
}

export function buildDeck(world: World, keywordsIn: Keyword[]): DeckResult {
	const keywords = KEYWORDS.filter((k) => keywordsIn.includes(k));
	const key = deckKey(keywords);
	const label = deckLabel(keywords);
	const fail = (reason: string): DeckResult => ({ key, keywords, label, infeasible: true, reason });

	const dual = keywords.length === 2;
	const needA = dual ? RULES.dualEach : RULES.singleGate;
	const needB = dual ? RULES.dualEach : 0;
	const needU = dual ? RULES.dualUnion : 0;

	// 수감자별 후보 — 부여 종류(마스크)마다 최선 하나만 남긴다
	const bySinner = new Map<number, IdentityInfo[]>();
	for (const i of [...world.identities].sort(better)) {
		const list = bySinner.get(i.sinnerId) ?? [];
		list.push(i);
		bySinner.set(i.sinnerId, list);
	}
	const sinners = [...bySinner.keys()].sort((a, b) => a - b);
	const total = RULES.fieldSize + RULES.backupSize;
	if (sinners.length < total) return fail(`수감자 ${sinners.length}명뿐이라 ${total}명을 채울 수 없다`);

	const maskOf = (i: IdentityInfo) => keywords.reduce((m, k, n) => m | (i.tag.includes(k) ? 1 << n : 0), 0);
	const options = new Map<number, IdentityInfo[]>();
	for (const s of sinners) {
		const seen = new Set<number>();
		const opts: IdentityInfo[] = [];
		for (const i of bySinner.get(s)!) {
			const m = maskOf(i);
			if (!seen.has(m)) {
				seen.add(m);
				opts.push(i);
			}
		}
		options.set(s, opts);
	}

	// DP — 수감자를 차례로 보며 (A 수, B 수, 합집합 수, 뽑은 수) 별 최선. 상한은 필요량에서 자른다
	const idsKey = (p: IdentityInfo[]) => p.map((i) => i.id).sort().join(',');
	const stateKey = (a: number, b: number, u: number, n: number) => `${a},${b},${u},${n}`;
	let states = new Map<string, State>([[stateKey(0, 0, 0, 0), { sum: 0, picks: [] }]]);
	const put = (m: Map<string, State>, k: string, cand: State) => {
		const cur = m.get(k);
		if (!cur || cand.sum > cur.sum || (cand.sum === cur.sum && idsKey(cand.picks) < idsKey(cur.picks))) m.set(k, cand);
	};
	for (const s of sinners) {
		const next = new Map<string, State>();
		for (const [k, st] of states) {
			put(next, k, st); // 이 수감자는 출격에 안 뽑는다
			const [a, b, u, n] = k.split(',').map(Number) as [number, number, number, number];
			if (n >= RULES.fieldSize) continue;
			for (const o of options.get(s)!) {
				const m = maskOf(o);
				const hasA = (m & 1) !== 0;
				const hasB = dual && (m & 2) !== 0;
				put(next, stateKey(Math.min(needA, a + (hasA ? 1 : 0)), Math.min(needB, b + (hasB ? 1 : 0)), Math.min(needU, u + (hasA || hasB ? 1 : 0)), n + 1), {
					sum: st.sum + o.strength,
					picks: [...st.picks, o],
				});
			}
		}
		states = next;
	}
	const best = states.get(stateKey(needA, needB, needU, RULES.fieldSize));
	if (!best) {
		const cnt = keywords.map((k) => `${KEYWORD_KO[k]} ${world.identities.filter((i) => i.tag.includes(k)).length}명`).join(' · ');
		const need = dual
			? `각 ${RULES.dualEach} 이상 · 합집합 ${RULES.dualUnion} 이상`
			: `${RULES.singleGate} 이상`;
		return fail(`게이트(${need})를 서로 다른 수감자 출격 ${RULES.fieldSize}명으로 채울 수 없다 (부여 인격: ${cnt})`);
	}

	// 출격 순서 — 부여 인격(게이트) 먼저, 체급 순
	const grantsOf = (i: IdentityInfo) => keywords.filter((k) => i.tag.includes(k));
	const deployed = [...best.picks].sort(
		(a, b) => Number(grantsOf(b).length > 0) - Number(grantsOf(a).length > 0) || better(a, b),
	);
	/**
	 * 대기 5 — **덱 키워드 부여 수감자가 먼저**(그 수감자의 부여 인격 중 체급 최고), 체급순.
	 * 모자라면 범용(그 수감자의 체급 최고)으로 채운다. 대기도 편성 분모(`roster`)에 들고,
	 * 출격이 빠질 때 들어오는 자리라 덱 키워드를 잇는 쪽이 낫다.
	 */
	const used = new Set(deployed.map((i) => i.sinnerId));
	const rest = sinners.filter((s) => !used.has(s));
	const keyed = rest
		.map((s) => bySinner.get(s)!.find((i) => grantsOf(i).length > 0)) // 후보는 이미 체급순
		.filter((i): i is IdentityInfo => i !== undefined)
		.sort(better);
	const keyedSinners = new Set(keyed.map((i) => i.sinnerId));
	const generic = rest
		.filter((s) => !keyedSinners.has(s))
		.map((s) => bySinner.get(s)![0]!)
		.sort(better);
	const backup = [...keyed, ...generic].slice(0, RULES.backupSize);
	if (backup.length < RULES.backupSize) return fail('대기 수감자가 모자라다');

	const note = (i: IdentityInfo, role: DeckSlot['role']): string => {
		const g = grantsOf(i);
		const head =
			role === 'gate'
				? `${g.map((k) => KEYWORD_KO[k]).join('/')} 부여 · 체급 ${i.strength} · 게이트 자리`
				: role === 'free'
					? `자유 슬롯 · 체급 ${i.strength}(범용)`
					: g.length > 0
						? `${g.map((k) => KEYWORD_KO[k]).join('/')} 부여 · 대기 · 체급 ${i.strength}`
						: `대기 · 체급 ${i.strength}`;
		return i.strengthMeasured ? head : `${head} · 체급 미측정(중앙값)`;
	};
	const slots: DeckSlot[] = [
		...deployed.map((i) => ({ i, role: (grantsOf(i).length > 0 ? 'gate' : 'free') as DeckSlot['role'] })),
		...backup.map((i) => ({ i, role: 'backup' as DeckSlot['role'] })),
	].map(({ i, role }) => ({
		identityId: i.id,
		name: i.name,
		sinnerId: i.sinnerId,
		role,
		grants: grantsOf(i),
		strength: i.strength,
		note: note(i, role),
	}));

	const gate: Record<string, number> = {};
	for (const k of keywords) gate[k] = deployed.filter((i) => i.tag.includes(k)).length;
	const ids = slots.map((s) => s.identityId);
	return {
		key,
		keywords,
		label,
		slots,
		gate,
		squad: { roster: ids.map((identityId) => ({ identityId, egoIds: [] })), field: ids.slice(0, RULES.fieldSize) },
	};
}
