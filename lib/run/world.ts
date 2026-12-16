/**
 * 세계 적재 — DB 를 한 번만 읽어 순수 구조로 만든다. 이후 런 로직은 전부 순수 함수다.
 */
import { canonical } from '@/lib/db-canonical';
import { loadEngineData, type EngineData } from '@/lib/engine/v2/load';
import { floorRangeCovers } from '@/lib/queries/canonical/floor-range';
import { identityAxes } from '@/lib/mcp/axes';
import { GRACE_EFFECTS, KEYWORDS, RULES, type Keyword } from './rules';

const keywordSetOf = new Set<string>(KEYWORDS);
import { stripMarkup } from './play-view';
import strengthTable from './data/identity-strength.json';

export interface IdentityInfo {
	id: string;
	sinnerId: number;
	name: string;
	/** 인격 취급(tag 층) 키워드. 스킬 층은 섞지 않는다 */
	tag: Keyword[];
	strength: number;
	/** 체급 표에 있는 인격인가. 없으면 중앙값을 채우고 false */
	strengthMeasured: boolean;
}

export interface World {
	data: EngineData;
	floors: number;
	/** 캐노니컬 `mirror_dungeon.version`(「MD7」) — B 저장 meta 에 싣는다 */
	dungeonVersion: string;
	/** 층 → 그 층에 나오는 팩 id(정렬) */
	floorPacks: Map<number, string[]>;
	/** 팩 id → 기프트 id(정렬) */
	packGifts: Map<string, string[]>;
	gifts: Map<string, { keywordId: string | null; tier: number | null; name: string }>;
	packNames: Map<string, string>;
	/** `기프트|팩` 짝 — 그 팩 전용 */
	exclusive: Set<string>;
	/** 합성 결과물 기프트 id — 팩에서 못 집는다 */
	fusionResults: Set<string>;
	resultKeyword: Map<string, string | null>;
	/** 합성 결과물 id → 등급(EX 는 null) — 합성 몫을 결과물의 값으로 잰다 */
	resultTier: Map<string, number | null>;
	/** 합성 결과물 id → 이름. 결과물은 팩 밖에 있을 수 있어 `gifts` 에 없다 */
	resultNames: Map<string, string>;
	/**
	 * 기프트(팩 기프트 · 합성 결과물) id → 기본(0단계) 효과 글. ko, 없으면 en. 서식 태그는 걷었다.
	 * 도감 기프트 상세와 같은 `gift_stage_text.desc` 다. B 플레이 카드만 쓴다 — 엔진은 안 본다.
	 */
	giftEffects: Map<string, string>;
	identities: IdentityInfo[];
	/** 키워드 → 시작 기프트 풀(`start_gift`, id 순). 은총 · 시작 기프트로 받는 기프트도 `gifts` 에 든다 */
	startGifts: Map<Keyword, string[]>;
}

const STRENGTH = strengthTable as Record<string, number>;

/** 효과 글 — ko 의 desc, 없으면 en 의 desc. 서식 태그는 걷는다 */
function descKo(rows: ReadonlyArray<{ locale: string; desc: string | null }>): string | null {
	const desc = rows.find((r) => r.locale === 'ko')?.desc ?? rows.find((r) => r.locale === 'en')?.desc ?? null;
	return desc === null ? null : stripMarkup(desc);
}

/** ko 우선, 없으면 en. 둘 다 없으면 null */
function pickKo<T extends { locale: string }>(rows: readonly T[]): T | null {
	return rows.find((r) => r.locale === 'ko') ?? rows.find((r) => r.locale === 'en') ?? null;
}

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function median(values: number[]): number {
	const s = [...values].sort((a, b) => a - b);
	if (s.length === 0) return 0;
	const m = s.length >> 1;
	return s.length % 2 ? (s[m] ?? 0) : ((s[m - 1] ?? 0) + (s[m] ?? 0)) / 2;
}

export async function loadWorld(): Promise<World> {
	const data = await loadEngineData(canonical);

	const dungeon = await canonical.mirrorDungeon.findFirst({ orderBy: { version: 'desc' } });
	if (!dungeon) throw new Error('mirror_dungeon 행이 없다');
	const floors = dungeon.totalFloors;

	const floorRows = await canonical.floorPack.findMany({
		where: { difficulty: RULES.difficulty },
		select: { floorRange: true, packId: true },
	});
	const floorPacks = new Map<number, string[]>();
	for (let f = 1; f <= floors; f++) {
		const ids = new Set(floorRows.filter((r) => floorRangeCovers(r.floorRange, f)).map((r) => r.packId));
		floorPacks.set(f, [...ids].sort(byId));
	}
	const packIds = [...new Set([...floorPacks.values()].flat())].sort(byId);

	const packs = await canonical.pack.findMany({
		where: { id: { in: packIds } },
		orderBy: { id: 'asc' },
		include: {
			texts: true,
			gifts: {
				include: {
					gift: { include: { stages: { where: { level: 0 }, include: { texts: true } } } },
				},
			},
		},
	});
	const packNames = new Map<string, string>();
	const packGifts = new Map<string, string[]>();
	const gifts = new Map<string, { keywordId: string | null; tier: number | null; name: string }>();
	const giftEffects = new Map<string, string>();
	for (const p of packs) {
		packNames.set(p.id, pickKo(p.texts)?.name ?? p.id);
		packGifts.set(p.id, p.gifts.map((g) => g.giftId).sort(byId));
		for (const row of p.gifts) {
			gifts.set(row.giftId, {
				keywordId: row.gift.keywordId,
				tier: row.gift.tier,
				name: pickKo(row.gift.stages[0]?.texts ?? [])?.name ?? row.giftId,
			});
			const effect = descKo(row.gift.stages[0]?.texts ?? []);
			if (effect) giftEffects.set(row.giftId, effect);
		}
	}

	// 시작 기프트 · 은총 기프트 — 팩 밖일 수 있어 따로 읽어 `gifts` 에 더한다
	const startRows = await canonical.startGift.findMany({ orderBy: [{ keywordId: 'asc' }, { giftId: 'asc' }] });
	const startGifts = new Map<Keyword, string[]>();
	for (const r of startRows) {
		const k = r.keywordId.toUpperCase();
		if (!keywordSetOf.has(k)) continue;
		startGifts.set(k as Keyword, [...(startGifts.get(k as Keyword) ?? []), r.giftId]);
	}
	const graceGiftIds = Object.values(GRACE_EFFECTS).flatMap((g) => g.levels.flatMap((l) => l.gifts ?? []));
	const extraIds = [...new Set([...startRows.map((r) => r.giftId), ...graceGiftIds])].filter((id) => !gifts.has(id));
	const extraRows = await canonical.gift.findMany({
		where: { id: { in: extraIds } },
		orderBy: { id: 'asc' },
		select: { id: true, keywordId: true, tier: true, stages: { where: { level: 0 }, include: { texts: true } } },
	});
	for (const g of extraRows) {
		gifts.set(g.id, { keywordId: g.keywordId, tier: g.tier, name: pickKo(g.stages[0]?.texts ?? [])?.name ?? g.id });
		const effect = descKo(g.stages[0]?.texts ?? []);
		if (effect) giftEffects.set(g.id, effect);
	}

	const exclusiveRows = await canonical.giftExclusivePack.findMany({
		where: { packId: { in: packIds } },
		select: { giftId: true, packId: true },
	});
	const exclusive = new Set(exclusiveRows.map((r) => `${r.giftId}|${r.packId}`));

	const fusionResults = new Set(data.recipes.map((r) => r.giftId));
	const resultRows = await canonical.gift.findMany({
		where: { id: { in: [...fusionResults] } },
		select: { id: true, keywordId: true, tier: true, stages: { where: { level: 0 }, include: { texts: true } } },
		orderBy: { id: 'asc' },
	});
	const resultKeyword = new Map(resultRows.map((g) => [g.id, g.keywordId] as const));
	const resultTier = new Map(resultRows.map((g) => [g.id, g.tier] as const));
	const resultNames = new Map(resultRows.map((g) => [g.id, pickKo(g.stages[0]?.texts ?? [])?.name ?? g.id] as const));
	for (const g of resultRows) {
		const effect = descKo(g.stages[0]?.texts ?? []);
		if (effect) giftEffects.set(g.id, effect);
	}

	const identityRows = await canonical.identity.findMany({
		orderBy: { id: 'asc' },
		include: { texts: true },
	});
	const axes = identityAxes(data.capabilities);
	const keywordSet = new Set<string>(KEYWORDS);
	const med = median(identityRows.map((r) => STRENGTH[r.id]).filter((v): v is number => v !== undefined));
	const identities: IdentityInfo[] = identityRows.map((r) => {
		const t = pickKo(r.texts);
		// 「검계 살수 이상」 — 인격 이름(title) + 수감자 이름(name). title 의 줄바꿈은 편다
		const name = t ? `「${[t.title, t.name].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()}」` : r.id;
		const tag = (axes.get(r.id)?.tag ?? [])
			.filter((v) => v.startsWith('axis:'))
			.map((v) => v.slice('axis:'.length))
			.filter((v): v is Keyword => keywordSet.has(v))
			// 축 표의 순서에 기대지 않는다 — KEYWORDS 순으로 맞춘다
			.sort((a, b) => KEYWORDS.indexOf(a) - KEYWORDS.indexOf(b));
		const own = STRENGTH[r.id];
		return {
			id: r.id,
			sinnerId: r.sinnerId,
			name,
			tag,
			strength: own ?? med,
			strengthMeasured: own !== undefined,
		};
	});

	return {
		data,
		floors,
		dungeonVersion: dungeon.version,
		floorPacks,
		packGifts,
		gifts,
		packNames,
		exclusive,
		fusionResults,
		resultKeyword,
		resultTier,
		resultNames,
		giftEffects,
		identities,
		startGifts,
	};
}
