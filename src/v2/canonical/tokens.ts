/**
 * 스킬 코인 효과 문자열에서 상태 언급을 뽑는다.
 *
 * **스펙 6절 「그래프 파생을 위한 조건」의 구현이다.** 원문은 skill_coin.effects 에
 * 그대로 남고 이것은 분해 결과다 — 파싱이 틀려도 원문에서 다시 뽑을 수 있다.
 *
 *   "[OnSucceedAttack] Inflict 3 [Sinking]"
 *     → OnSucceedAttack (timing) · Sinking (status, amount 3, 부여)
 *
 * **두 가지 표기를 읽는다(2026-12-16).**
 *   1. 대괄호 토큰 `[Sinking]` — 새 인격의 표기
 *   2. 맨 낱말 `Inflict 2 Bleed` — 옛 인격 53명·스킬 123개가 이렇게 쓴다. 원본
 *      (`loc-en/Skills.json`, mj `skills.json`)이 그렇게 적었고 우리 변환 탓이 아니다.
 *      대괄호만 읽으면 그 인격들이 「출혈을 주는 스킬」에서 통째로 빠진다
 *      (감사 5.1 — 인격×키워드 70짝 누락).
 *   맨 낱말은 부르는 쪽이 넘긴 상태 표시명(en)과 **대소문자까지 정확히** 같을
 *   때만 잡고, 긴 이름부터 본다 — 「Tremor Burst」가 「Tremor」보다 먼저다.
 *
 * **부여·획득과 조건 언급을 가른다.** 「If target has [Burst], +10% Damage」의
 * 파열은 조건이지 부여가 아니다. 같은 절 안에서 상태 바로 앞의 가장 가까운
 * 동사가 부여·획득(Inflict · Apply · Gain …)이고 그 사이에 조건·소모 낱말
 * (if · for every · equal to · consume …)이 없을 때만 `applied` 다.
 */
import { stripMarkup } from './markup.js';

export interface ParsedToken {
	token: string;
	/** 문자열 안 등장 순서 */
	ordinal: number;
	/** 토큰 바로 앞 숫자. 없으면 null */
	amount: number | null;
	/** 대괄호가 아니라 맨 낱말(상태 표시명)로 잡았는가 */
	plain: boolean;
	/** 이 문장이 그 상태를 부여·획득하는가. 조건·소모·변환 언급이면 false */
	applied: boolean;
}

/** 맨 낱말 → 상태 id. 이름 하나가 상태 여럿을 가리키면 넣지 않는다(고르지 않는다) */
export type PlainNameIndex = ReadonlyMap<string, string>;

/** 대괄호 안 토큰. 첫 글자가 영문이어야 한다 — `[3]` 같은 숫자는 토큰이 아니다. */
const TOKEN = /\[([A-Za-z][A-Za-z0-9 _-]*)\]/g;

/** 토큰 바로 앞의 숫자. "Inflict 3 " 의 3 을 잡는다. "+2 " 도 2 다. */
const AMOUNT_BEFORE = /(\d+)\s*$/;

/**
 * 절 경계. 쉼표·마침표·쌍반점·쌍점·줄바꿈과 「then」. 경계 뒤에서 동사를 다시 찾는다 —
 * 「If target has 5+ Burn, inflict 2 Burn」의 두 번째 Burn 은 앞 절의 if 를 안 본다.
 * 수치 안의 마침표(「2.5%」)는 경계가 아니다.
 */
const BOUNDARY = /[,;:\n]|\.(?!\d)|\bthen\b/gi;

/** 부여·획득 동사. 「inflicting」·「gained」 같은 활용형은 조건문에 쓰여 넣지 않는다 */
const APPLY = /\b(?:inflict|inflicts|apply|applies|gain|gains|give|gives|grant|grants)\b/gi;

/**
 * 부여가 아니라는 표지. 동사 뒤에 이것이 끼면 그 뒤의 상태는 조건·소모·대상이다.
 *   「Inflict Bleed equal to Burn on target」의 Burn
 *   「Inflict 2 Burn to target with 5+ Bleed」의 Bleed
 */
const BLOCK = /\b(?:if|when|whenever|while|for every|for each|per|at|equal to|based on|instead of|than|has|have|having|with|without|consume|consumes|spend|spends|reduce|reduces|lose|loses|remove|removes|trigger|triggers|convert|converts|into|raise|raises|increase|increases|against)\b/gi;

function lastIndexOf(re: RegExp, s: string): number {
	re.lastIndex = 0;
	let last = -1;
	let m: RegExpExecArray | null;
	while ((m = re.exec(s)) !== null) last = m.index;
	return last;
}

/** 상태가 놓인 절에서 부여·획득으로 읽히는가 */
function isApplied(lead: string): boolean {
	const clauseStart = lastIndexOf(BOUNDARY, lead);
	// 경계 문자 자체(「then」 포함)는 절에 안 넣는다 — 경계 다음부터가 이 절이다
	const clause = clauseStart < 0 ? lead : lead.slice(clauseStart).replace(/^(?:[,;:.\n]|then)/i, '');
	const verb = lastIndexOf(APPLY, clause);
	if (verb < 0) return false;
	// 「If this unit does not inflict [Burst], …」 — 부정된 동사는 부여가 아니다
	if (/\b(?:not|never)\s+$|n't\s+$/i.test(clause.slice(0, verb))) return false;
	const tail = clause.slice(verb);
	// 「Inflict ([Vibration] consumed - 1) [Binding]」 — 괄호 안은 수식이다
	const open = (tail.match(/\(/g) ?? []).length - (tail.match(/\)/g) ?? []).length;
	if (open > 0) return false;
	return lastIndexOf(BLOCK, tail) < 0;
}

interface Hit { start: number; end: number; token: string; plain: boolean }

/** 대괄호 밖에서 맨 낱말을 찾는다. 긴 이름부터, 낱말 경계로, 대소문자 그대로 */
function plainHits(effect: string, names: PlainNameIndex, taken: Array<[number, number]>): Hit[] {
	const hits: Hit[] = [];
	const occupied = [...taken];
	const free = (s: number, e: number) => occupied.every(([a, b]) => e <= a || s >= b);
	const sorted = [...names.keys()].sort((a, b) => b.length - a.length || a.localeCompare(b));
	for (const name of sorted) {
		let from = 0;
		for (;;) {
			const at = effect.indexOf(name, from);
			if (at < 0) break;
			from = at + 1;
			const end = at + name.length;
			const before = at === 0 ? '' : effect[at - 1]!;
			const after = end >= effect.length ? '' : effect[end]!;
			if (/[A-Za-z0-9_]/.test(before) || /[A-Za-z0-9_]/.test(after)) continue;
			if (!free(at, end)) continue;
			occupied.push([at, end]);
			hits.push({ start: at, end, token: names.get(name)!, plain: true });
		}
	}
	return hits;
}

export function parseCoinTokens(effect: string, plainNames?: PlainNameIndex): ParsedToken[] {
	const hits: Hit[] = [];
	TOKEN.lastIndex = 0;
	let m: RegExpExecArray | null;
	while ((m = TOKEN.exec(effect)) !== null) {
		const token = m[1];
		if (token === undefined) continue;
		hits.push({ start: m.index, end: m.index + m[0].length, token, plain: false });
	}
	if (plainNames !== undefined && plainNames.size > 0) {
		hits.push(...plainHits(effect, plainNames, hits.map((h) => [h.start, h.end])));
	}
	hits.sort((a, b) => a.start - b.start);

	const out: ParsedToken[] = [];
	let cursor = 0;
	for (const [ordinal, h] of hits.entries()) {
		// 앞 토큰이 끝난 자리부터 이 토큰 시작까지가 수치를 찾을 구간이다.
		// 그래야 앞 토큰의 수치가 뒤 토큰으로 새지 않는다.
		const between = effect.slice(cursor, h.start);
		const found = AMOUNT_BEFORE.exec(between);
		out.push({
			token: h.token,
			ordinal,
			amount: found?.[1] === undefined ? null : Number(found[1]),
			plain: h.plain,
			applied: isApplied(effect.slice(0, h.start)),
		});
		cursor = h.end;
	}
	return out;
}

/**
 * 맨 낱말 사전을 만든다.
 *
 * **스킬 코인이 대괄호로 쓰는 상태만 넣는다.** 상태 표시명 1,500여 개에는
 * 「Gaze」·「Grasp」 같은 흔한 낱말이 섞여 있어 전부 넣으면 오매칭이 난다.
 * 코인 어휘로 좁히면 옛 인격의 「Bleed」·「Rupture」·「Charge」는 남고(새 인격이
 * 같은 상태를 대괄호로 쓴다) 무관한 이름은 빠진다.
 *
 * 이름 하나가 어휘 안에서 상태 둘 이상을 가리키면 넣지 않는다 — 고르지 않는다.
 * 세 글자 미만도 뺀다.
 */
export function buildPlainNameIndex(
	statusNamesEn: ReadonlyArray<{ statusId: string; name: string }>,
	coinVocabulary: ReadonlySet<string>,
): Map<string, string> {
	const byName = new Map<string, Set<string>>();
	for (const s of statusNamesEn) {
		if (!coinVocabulary.has(s.statusId)) continue;
		const name = s.name.trim();
		if (name.length < 3 || !/^[A-Z]/.test(name) || name.includes('[')) continue;
		const set = byName.get(name) ?? new Set<string>();
		set.add(s.statusId);
		byName.set(name, set);
	}
	const out = new Map<string, string>();
	for (const [name, ids] of byName) if (ids.size === 1) out.set(name, [...ids][0]!);
	return out;
}

export interface CoinTokenRow {
	skillId: string;
	uptie: number;
	coinIdx: number;
	ordinal: number;
	token: string;
	/** status(부여·획득) · mention(조건·소모로만 언급) · timing(발동 시점) */
	kind: string;
	amount: number | null;
	/** kind 가 status·mention 일 때만 찬다 */
	statusId: string | null;
}

/**
 * coin_token 을 만든다 — 전체 적재기와 실시간 갱신기가 **같은 함수**를 쓴다.
 *
 * 갱신기는 기본 표만 upsert 하고 이 파생 표를 다시 만들지 않아 2026-08-20 이후
 * 추가된 인격 11명이 coin_token 0행이었다(감사 3a). 둘이 같은 함수를 부르면
 * 어느 길로 들어와도 같은 행이 나온다.
 *
 * **영문 코인만 분해한다.** coin_token 의 키에는 로케일이 없다.
 *
 * **스킬 본문도 분해한다 — `coinIdx = SKILL_BODY`(-1).** 「[WhenUse] Gain +3 [Breath]
 * Count」처럼 코인 밖에서 스킬이 직접 주는 효과가 본문에 있다. 호흡·충전은 거의
 * 이 자리에서 얻는다(10702 · 11205 · 11212 …) — 코인만 읽으면 그 인격들이 「호흡을
 * 얻는 스킬」에서 빠진다. 원문은 `desc_raw ?? desc`(치환 전)이고 마크업은 지운다.
 */
export const SKILL_BODY = -1;

export function buildCoinTokens(input: {
	coins: ReadonlyArray<{ skillId: string; uptie: number; index: number; locale: string; effects: readonly string[] }>;
	/** 스킬 단계 본문. 영문만 쓴다. 치환 전 원문(desc_raw ?? desc)을 넘긴다 */
	bodies?: ReadonlyArray<{ skillId: string; uptie: number; locale: string; text: string | null }>;
	knownStatuses: ReadonlySet<string>;
	statusNamesEn: ReadonlyArray<{ statusId: string; name: string }>;
}): CoinTokenRow[] {
	const en = input.coins.filter((c) => c.locale === 'en');
	// 코인 어휘 — 대괄호로 쓰인 상태들. 맨 낱말 사전을 이것으로 좁힌다
	const vocabulary = new Set<string>();
	for (const c of en) for (const e of c.effects) {
		for (const t of parseCoinTokens(e)) if (input.knownStatuses.has(t.token)) vocabulary.add(t.token);
	}
	const plain = buildPlainNameIndex(input.statusNamesEn, vocabulary);
	const rows: CoinTokenRow[] = [];
	for (const coin of en) {
		let ordinal = 0;
		for (const effect of coin.effects) {
			for (const parsed of parseCoinTokens(effect, plain)) {
				const isStatus = input.knownStatuses.has(parsed.token);
				rows.push({
					skillId: coin.skillId,
					uptie: coin.uptie,
					coinIdx: coin.index,
					ordinal,
					token: parsed.token,
					kind: !isStatus ? 'timing' : parsed.applied ? 'status' : 'mention',
					amount: parsed.amount,
					statusId: isStatus ? parsed.token : null,
				});
				ordinal += 1;
			}
		}
	}
	for (const body of input.bodies ?? []) {
		if (body.locale !== 'en' || body.text === null) continue;
		let ordinal = 0;
		// 줄마다 따로 읽는다 — 앞 줄의 수치가 다음 줄 토큰으로 새지 않게
		for (const line of stripMarkup(body.text).split('\n')) {
			for (const parsed of parseCoinTokens(line, plain)) {
				const isStatus = input.knownStatuses.has(parsed.token);
				rows.push({
					skillId: body.skillId,
					uptie: body.uptie,
					coinIdx: SKILL_BODY,
					ordinal,
					token: parsed.token,
					kind: !isStatus ? 'timing' : parsed.applied ? 'status' : 'mention',
					amount: parsed.amount,
					statusId: isStatus ? parsed.token : null,
				});
				ordinal += 1;
			}
		}
	}
	return rows;
}
