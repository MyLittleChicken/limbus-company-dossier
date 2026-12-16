/**
 * 파생 표를 DB 행에서 다시 만들고, 기본 표와 맞는지 검사한다.
 *
 * **왜 있나(2026-12-16 감사 3a).** 실시간 갱신기(`src/update/apply.ts`)는 기본 표
 * (identity · identity_keyword · skill_coin …)만 upsert 한다. 파생 표인
 * `identity_axis` · `axis_restrict` · `coin_token` 은 전체 적재기
 * (`load-canonical.ts`)만 만들었다. 그래서 2026-08-20 이후 갱신기로 들어온 인격
 * 11명이 identity_keyword 는 있는데 identity_axis 도 coin_token 도 0행이었다 —
 * 덱 빌더가 이 인격들을 키워드 인격으로 못 골랐다.
 *
 * 여기 함수들은 전체 적재기와 **같은 순수 빌더**(`buildAxisGrant` ·
 * `buildIdentityAxis` · `buildCoinTokens`)를 DB 행에 다시 돌린다. 갱신기는 후보를
 * 적용한 같은 트랜잭션에서 `rebuildDerived` → `checkDerived` 를 부르고, 검사가
 * 하나라도 실패하면 트랜잭션째 되돌린다.
 *
 * **field_gap 은 다시 쓰지 않는다.** 빌더가 남기는 결손 기록은 버린다 — 결손
 * 표는 전체 적재기의 몫이고, 여기서 일부만 다시 쓰면 판 표식과 어긋난다.
 */
import type { Prisma, PrismaClient } from './generated/client.js';
import { Meta } from './canonical/meta.js';
import { buildAxisGrant } from './canonical/axis-grant.js';
import { buildIdentityAxis, type IdentityAxisRow } from './canonical/identity-axis.js';
import { buildCoinTokens, type CoinTokenRow } from './canonical/tokens.js';
import {
	BASE_SKILL_STATUS_SQL, buildSkillAxis, deriveStatusParent,
	type SkillAxisRow, type StatusParentRow,
} from './canonical/skill-axis.js';
import { readAuthored, unknownRefs, knownIdsOf } from './authored.js';

type Db = PrismaClient | Prisma.TransactionClient;

export interface DerivedCheck {
	name: string;
	ok: boolean;
	detail: string;
}

const CHUNK = 1_000;

/** 제한·special_status 를 가르는 잣대 — keyword 어휘가 표현하는 축. load-canonical.ts 와 같다 */
async function restrictScopeOf(db: Db, axisIds: string[]): Promise<Set<string>> {
	const keywords = await db.keyword.findMany({ select: { id: true } });
	const axes = new Set(axisIds);
	return new Set(keywords.map((k) => k.id.toUpperCase()).filter((a) => axes.has(a)));
}

/** identity_axis · axis_restrict 를 지금 DB 의 기본 표로 계산한다 */
export async function computeIdentityAxis(db: Db): Promise<{
	identityAxis: IdentityAxisRow[];
	restrict: Array<{ identityId: string; axisId: string; affects: string; sourceId: string }>;
}> {
	const [axes, identities, assoc, unitKw, keywordRows, status, category, authored] = await Promise.all([
		db.axis.findMany({ select: { id: true } }),
		db.identity.findMany({ select: { id: true } }),
		db.identityAssociation.findMany({ select: { identityId: true, associationId: true } }),
		db.identityUnitKeyword.findMany({ select: { identityId: true, keyword: true } }),
		db.identityKeyword.findMany({ select: { identityId: true, keywordId: true } }),
		db.identityStatus.findMany({ select: { identityId: true, statusId: true } }),
		db.statusCategory.findMany({ select: { statusId: true, category: true } }),
		readAuthored(db),
	]);
	const axisIds = axes.map((a) => a.id);
	const restrictScope = await restrictScopeOf(db, axisIds);

	// 전체 적재기처럼 저작 참조가 실재하는지 먼저 본다 — 못 닿으면 굽지 않는다
	const bad = unknownRefs(authored, knownIdsOf({
		axisIds: new Set(axisIds),
		unitKeywordIds: new Set(unitKw.map((k) => k.keyword)),
		associationIds: new Set((await db.association.findMany({ select: { id: true } })).map((a) => a.id)),
	}));
	if (bad.length > 0) throw new Error(`저작 참조 ${bad.length}건이 못 닿는다: ${bad.slice(0, 5).join(' · ')}`);

	const meta = new Meta(); // 결손 기록은 버린다 — 위 머리말
	const axisGrant = buildAxisGrant({
		axisGrant: authored.axisGrant,
		axisIds,
		identityIds: identities.map((i) => i.id),
		identityAssociation: assoc,
		identityUnitKeyword: unitKw,
		restrictScope,
	}, meta);
	const identityAxis = buildIdentityAxis({
		identityKeyword: keywordRows,
		restrictScope,
		identityStatus: status,
		statusCategory: category,
		axisIds,
		identityIds: identities.map((i) => i.id),
		granted: axisGrant.granted,
		restrict: axisGrant.restrict,
	}, meta);
	return { identityAxis, restrict: axisGrant.restrict };
}

/** coin_token 을 지금 DB 의 skill_coin(en) · 스킬 본문(en) 으로 계산한다 */
export async function computeCoinTokens(db: Db): Promise<CoinTokenRow[]> {
	const [coins, bodies, statuses, names] = await Promise.all([
		db.skillCoin.findMany({
			where: { locale: 'en' },
			select: { skillId: true, uptie: true, index: true, locale: true, effects: true },
			orderBy: [{ skillId: 'asc' }, { uptie: 'asc' }, { index: 'asc' }],
		}),
		db.skillStageText.findMany({
			where: { locale: 'en' },
			select: { skillId: true, uptie: true, locale: true, desc: true, descRaw: true },
			orderBy: [{ skillId: 'asc' }, { uptie: 'asc' }],
		}),
		db.status.findMany({ select: { id: true } }),
		db.statusText.findMany({ where: { locale: 'en' }, select: { statusId: true, name: true } }),
	]);
	return buildCoinTokens({
		coins: coins.map((c) => ({ ...c, effects: c.effects ?? [] })),
		// 치환 전 원문 — desc_raw 가 비어 있으면 desc 가 곧 원문이다
		bodies: bodies.map((b) => ({ skillId: b.skillId, uptie: b.uptie, locale: b.locale, text: b.descRaw ?? b.desc })),
		knownStatuses: new Set(statuses.map((s) => s.id)),
		statusNamesEn: names,
	});
}

/**
 * 파생 표 세 개를 통째로 다시 쓴다. **기본 표는 건드리지 않는다.**
 * 트랜잭션 안에서 불러야 한다 — 지우고 넣는 사이에 읽는 쪽이 빈 표를 보면 안 된다.
 */
export async function rebuildDerived(tx: Prisma.TransactionClient): Promise<{
	identityAxis: number; axisRestrict: number; coinToken: number;
}> {
	const { identityAxis, restrict } = await computeIdentityAxis(tx);
	const coinToken = await computeCoinTokens(tx);
	await tx.identityAxis.deleteMany({});
	await tx.axisRestrict.deleteMany({});
	await tx.coinToken.deleteMany({});
	for (let i = 0; i < identityAxis.length; i += CHUNK) {
		await tx.identityAxis.createMany({ data: identityAxis.slice(i, i + CHUNK) });
	}
	for (let i = 0; i < restrict.length; i += CHUNK) {
		await tx.axisRestrict.createMany({ data: restrict.slice(i, i + CHUNK) });
	}
	for (let i = 0; i < coinToken.length; i += CHUNK) {
		await tx.coinToken.createMany({ data: coinToken.slice(i, i + CHUNK) });
	}
	return { identityAxis: identityAxis.length, axisRestrict: restrict.length, coinToken: coinToken.length };
}

/**
 * 스킬 층 — 기본 스킬 · 동기화 4 · 부여·획득 · 특수 키워드 포함 · skill 채널 제한 적용.
 * 규칙은 `canonical/skill-axis.ts` 머리말.
 */
export async function readSkillAxis(db: Db): Promise<{ rows: SkillAxisRow[]; statusParent: StatusParentRow[] }> {
	const [base, texts, axes, restrict] = await Promise.all([
		db.$queryRawUnsafe<Array<{ identityId: string; statusId: string; kind: string }>>(BASE_SKILL_STATUS_SQL),
		db.statusText.findMany({
			where: { locale: { in: ['en', 'ko'] } },
			select: { statusId: true, locale: true, name: true, desc: true },
		}),
		db.axis.findMany({ select: { id: true, kind: true } }),
		db.axisRestrict.findMany({ select: { identityId: true, axisId: true, affects: true, sourceId: true } }),
	]);
	const axisIds = axes.map((a) => a.id);
	// 자원 축 — 부여 키워드가 아닌 축(지금은 BULLET). 언급(소모)도 센다(skill-axis.ts 4)
	const resourceAxes = new Set(axes.filter((a) => a.kind !== 'status_keyword').map((a) => a.id));
	const statusParent = deriveStatusParent(texts, axisIds);
	const rows = buildSkillAxis({
		baseSkillStatus: base,
		axisIds,
		resourceAxes,
		statusParent,
		restrict,
		restrictScope: await restrictScopeOf(db, axisIds),
	});
	return { rows, statusParent };
}

const keyOfAxis = (r: IdentityAxisRow): string =>
	[r.identityId, r.axisId, r.source, r.affects, r.gateKind, r.gateRef, r.gateMin ?? ''].join('|');
const keyOfToken = (r: CoinTokenRow): string =>
	[r.skillId, r.uptie, r.coinIdx, r.ordinal, r.token, r.kind, r.amount ?? '', r.statusId ?? ''].join('|');

function diff(stored: Set<string>, expected: Set<string>): { missing: string[]; stale: string[] } {
	return {
		missing: [...expected].filter((k) => !stored.has(k)),
		stale: [...stored].filter((k) => !expected.has(k)),
	};
}

/**
 * 파생 표가 기본 표와 맞는가. 갱신 직후와 `v2:verify:canonical` 이 같이 쓴다.
 */
export async function checkDerived(db: Db): Promise<DerivedCheck[]> {
	const checks: DerivedCheck[] = [];

	// 1. 게임 키워드 목록의 짝마다 태그 행이 있다 — 제한이 지운 것만 빼고.
	//    제한: 그 인격에 tag 채널 제한 행이 있고 이 축이 그 허용 목록에 없다
	const missingTag = await db.$queryRawUnsafe<Array<{ identityId: string; axisId: string }>>(`
		SELECT ik.identity_id AS "identityId", a.id AS "axisId"
		  FROM canonical.identity_keyword ik
		  JOIN canonical.axis a ON a.id = upper(ik.keyword_id)
		 WHERE NOT EXISTS (
		         SELECT 1 FROM canonical.identity_axis ia
		          WHERE ia.identity_id = ik.identity_id AND ia.axis_id = a.id
		            AND ia.source = 'keyword' AND ia.affects IN ('tag', 'both'))
		   AND NOT (
		         EXISTS (SELECT 1 FROM canonical.axis_restrict r
		                  WHERE r.identity_id = ik.identity_id AND r.affects IN ('tag', 'both'))
		     AND NOT EXISTS (SELECT 1 FROM canonical.axis_restrict r
		                  WHERE r.identity_id = ik.identity_id AND r.axis_id = a.id
		                    AND r.affects IN ('tag', 'both')))
		 ORDER BY 1, 2`);
	checks.push({
		name: '게임 키워드 짝마다 identity_axis 태그 행이 있다 (제한분 제외)',
		ok: missingTag.length === 0,
		detail: missingTag.length === 0 ? '누락 0'
			: `누락 ${missingTag.length} — ${missingTag.slice(0, 8).map((r) => `${r.identityId}:${r.axisId}`).join(' ')}`,
	});

	// 2. 대괄호 토큰이 있는 영문 코인을 가진 스킬은 coin_token 행이 있다 — 파서와 무관한 검사
	const missingSkills = await db.$queryRawUnsafe<Array<{ skillId: string }>>(`
		SELECT DISTINCT c.skill_id AS "skillId"
		  FROM canonical.skill_coin c, unnest(c.effects) e
		 WHERE c.locale = 'en' AND e ~ '\\[[A-Za-z]'
		   AND NOT EXISTS (SELECT 1 FROM canonical.coin_token t WHERE t.skill_id = c.skill_id)
		 ORDER BY 1`);
	checks.push({
		name: '토큰이 있는 영문 코인의 스킬마다 coin_token 행이 있다',
		ok: missingSkills.length === 0,
		detail: missingSkills.length === 0 ? '누락 0'
			: `스킬 ${missingSkills.length} — ${missingSkills.slice(0, 8).map((r) => r.skillId).join(' ')}`,
	});

	// 3·4. 저장된 파생 표 = 지금 기본 표로 다시 계산한 값
	const { identityAxis } = await computeIdentityAxis(db);
	const storedAxis = await db.identityAxis.findMany();
	const a = diff(new Set(storedAxis.map(keyOfAxis)), new Set(identityAxis.map(keyOfAxis)));
	checks.push({
		name: 'identity_axis 가 기본 표로 다시 계산한 값과 같다',
		ok: a.missing.length === 0 && a.stale.length === 0,
		detail: `저장 ${storedAxis.length} · 계산 ${identityAxis.length} · 누락 ${a.missing.length} · 묵은 ${a.stale.length}`,
	});

	const tokens = await computeCoinTokens(db);
	const storedTokens = await db.coinToken.findMany();
	const t = diff(new Set(storedTokens.map(keyOfToken)), new Set(tokens.map(keyOfToken)));
	checks.push({
		name: 'coin_token 이 skill_coin(en)으로 다시 계산한 값과 같다',
		ok: t.missing.length === 0 && t.stale.length === 0,
		detail: `저장 ${storedTokens.length} · 계산 ${tokens.length} · 누락 ${t.missing.length} · 묵은 ${t.stale.length}`,
	});

	// 5. status · mention 토큰은 상태 FK 를 갖고, timing 은 안 갖는다
	const badFk = await db.coinToken.count({
		where: {
			OR: [
				{ kind: { in: ['status', 'mention'] }, statusId: null },
				{ kind: 'timing', statusId: { not: null } },
				{ kind: { notIn: ['status', 'mention', 'timing'] } },
			],
		},
	});
	checks.push({ name: 'coin_token kind 와 status_id 가 맞물린다', ok: badFk === 0, detail: `어긋남 ${badFk}` });

	return checks;
}
