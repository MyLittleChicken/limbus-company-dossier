/**
 * 검사용 작은 가짜 세계 — DB 없이 런의 경계(풀 고갈 · 기프트 0)를 일부러 만든다.
 *
 * 층 구성(6층)
 *   1층 P1            — 후보 1 (기프트 g1 · g3 · g4)
 *   2층 P1            — 1층에 갔으면 후보 0 → 「후보 없음」
 *   3층 P2 · P3       — 후보 2 (3 미만)
 *   4층 P4            — 기프트가 합성 결과물뿐 → 기프트 후보 0
 *   5층 P5            — 기프트가 1층에서 집은 g1 뿐 → 기프트 후보 0
 *   6층 P2 · P3 · P6 · P7
 *
 * 편성: 12명(수감자 1–12), 출격 i1–i7, 그중 i1–i5 가 진동 부여.
 * 시작 기프트 풀: 진동 → g4 · s1(s1 은 팩 밖).
 */
import type { EngineData } from '@/lib/engine/v2/load';
import type { Ability, AbilityCond } from '@/lib/engine/v2/ability';
import type { Capability } from '@/lib/engine/v2/types';
import type { Deck } from './deck';
import type { IdentityInfo, World } from './world';

const ids = Array.from({ length: 12 }, (_, n) => `i${n + 1}`);
const field = ids.slice(0, 7);
const vibration = ids.slice(0, 5);

function cond(giftId: string, refId: string): AbilityCond {
	return {
		giftId, level: 0, ordinal: 0, group: 0, idx: 0,
		refKind: 'axis', refId, op: 'has', threshold: null,
		scope: 'field', supply: 'tag', slot: null, runtime: false, resonanceMode: null,
	};
}

export function fakeWorld(): World {
	const capabilities: Capability[] = vibration.map((identityId) => ({
		identityId, refKind: 'axis', refId: 'VIBRATION', gateKind: 'always', gateRef: '', gateMin: null, affects: 'both',
	}));
	// g1 은 진동 조건(충족 → 켜짐), g3 은 출혈 조건(미충족 → 꺼짐). 나머지는 판정 행이 없다
	const abilities = new Map<string, Ability[]>([
		['g1', [{ giftId: 'g1', level: 0, ordinal: 0, unconditional: false, refines: null }]],
		['g3', [{ giftId: 'g3', level: 0, ordinal: 0, unconditional: false, refines: null }]],
	]);
	const abilityConds = new Map<string, Map<string, AbilityCond[]>>([
		['g1', new Map([['0', [cond('g1', 'VIBRATION')]]])],
		['g3', new Map([['0', [cond('g3', 'LACERATION')]]])],
	]);
	const data: EngineData = {
		capabilities,
		refsByTrigger: new Map(),
		giftTriggers: new Map(),
		giftEffects: new Map(),
		effectRefs: new Map(),
		giftRefs: new Map(),
		// R1 = g4 + g5 → 진동 결과물
		recipes: [{ giftId: 'R1', slots: [['g4'], ['g5']] }],
		abilities,
		abilityConds,
		supply: {
			axisTag: new Map([['VIBRATION', new Set(vibration)], ['LACERATION', new Set<string>()]]),
			axisSkill: new Map(),
			association: new Map(),
			unitKeyword: new Map(),
			sin: new Map(),
			attackType: new Map(),
			skillKind: new Map(),
			minusCoin: new Set(),
		},
	};
	const gifts = new Map<string, { keywordId: string | null; tier: number | null; name: string }>([
		['g1', { keywordId: 'Vibration', tier: 3, name: '진동 셋' }],
		['g2', { keywordId: 'None', tier: 1, name: '범용 하나' }],
		['g3', { keywordId: 'Laceration', tier: 2, name: '출혈 둘' }],
		['g4', { keywordId: 'Vibration', tier: 2, name: '진동 재료' }],
		['g5', { keywordId: 'Burst', tier: 1, name: '파열 재료' }],
		['g6', { keywordId: null, tier: null, name: '이엑스' }],
		['R1', { keywordId: 'Vibration', tier: 4, name: '진동 결과' }],
		['s1', { keywordId: 'Vibration', tier: 2, name: '진동 시작 하나' }],
	]);
	const identities: IdentityInfo[] = ids.map((id, n) => ({
		id,
		sinnerId: n + 1,
		name: `「${id}」`,
		tag: vibration.includes(id) ? ['VIBRATION'] : [],
		strength: 100 - n,
		strengthMeasured: true,
	}));
	return {
		data,
		floors: 6,
		dungeonVersion: 'MD-가짜',
		floorPacks: new Map([
			[1, ['P1']],
			[2, ['P1']],
			[3, ['P2', 'P3']],
			[4, ['P4']],
			[5, ['P5']],
			[6, ['P2', 'P3', 'P6', 'P7']],
		]),
		packGifts: new Map([
			['P1', ['g1', 'g3', 'g4']],
			['P2', ['g2', 'g4', 'g5']],
			['P3', ['g3', 'g5', 'g6']],
			['P4', ['R1']],
			['P5', ['g1']],
			['P6', ['g4', 'g5', 'g6']],
			['P7', ['g2', 'g6']],
		]),
		gifts,
		packNames: new Map(['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'].map((p) => [p, `팩${p.slice(1)}`])),
		exclusive: new Set(['g1|P1']),
		fusionResults: new Set(['R1']),
		resultKeyword: new Map([['R1', 'Vibration']]),
		resultTier: new Map([['R1', 4]]),
		resultNames: new Map([['R1', '진동 결과']]),
		giftEffects: new Map([
			['g1', '진동 위력 +1'],
			['R1', `진동 결과 효과 ${'긴 글 '.repeat(40).trim()}`],
		]),
		identities,
		startGifts: new Map([['VIBRATION', ['g4', 's1']]]),
	};
}

/** 가짜 세계의 진동 덱. 순서 = 편성 순서 */
export function fakeDeck(world: World): Deck {
	const slots: Deck['slots'] = world.identities.map((i, n) => ({
		identityId: i.id,
		name: i.name,
		sinnerId: i.sinnerId,
		role: n >= 7 ? 'backup' : i.tag.length > 0 ? 'gate' : 'free',
		grants: i.tag,
		strength: i.strength,
		note: n >= 7 ? `대기 · 체급 ${i.strength}` : `체급 ${i.strength}`,
	}));
	return {
		key: 'VIBRATION',
		keywords: ['VIBRATION'],
		label: '「진동」',
		slots,
		gate: { VIBRATION: 5 },
		squad: { roster: ids.map((identityId) => ({ identityId, egoIds: [] })), field },
	};
}
