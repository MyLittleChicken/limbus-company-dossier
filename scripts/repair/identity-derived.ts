/**
 * 갱신기로 들어온 인격의 파생 표 · 소속 · 표시 설명을 지금 코드로 다시 맞춘다(2026-12-16).
 *
 *   1. 소속 — 마지막으로 적용한 갱신 묶음(--staging)으로 후보를 다시 만들어, 소속이
 *      달라지는 인격의 identity_association · identity_unit_keyword 와 새 소속 어휘만
 *      갱신기와 같은 `applyCandidate` 로 적용한다. 다른 기본 표는 건드리지 않는다.
 *   2. 표시 설명 — 여섯 텍스트 표의 `desc` 에 남은 `[상태id]` 를 같은 로케일 상태
 *      표시명으로 바꾼다(term 이름이 먼저, 사전에 없는 표기는 그대로). 원문은 `desc_raw`.
 *   3. 파생 표 — identity_axis · axis_restrict · coin_token 을 통째로 다시 만든다.
 *   4. 검사 — `checkDerived` 가 하나라도 실패하면 되돌린다.
 *
 * 기본값은 시험 적용이다(트랜잭션을 끝에 되돌린다). `--apply` 로 실제 적용.
 *   npx tsx --env-file=.env scripts/repair/identity-derived.ts --staging <dir> --root <repo> [--apply]
 * `--root` 는 `data/entities` 가 있는 체크아웃이다(후보 빌더가 기준 파일을 읽는다).
 */
import { PrismaClient, type Prisma } from '../../src/v2/generated/client.js';
import { buildCandidate, type Candidate, type Row } from '../../src/update/candidate.js';
import { applyCandidate } from '../../src/update/apply.js';
import { verifyDownload } from '../../src/update/fetch.js';
import { displayDictionaries, substituteTokens } from '../../src/v2/canonical/markup.js';
import { rebuildDerived, checkDerived } from '../../src/v2/derived.js';

const arg = (name: string): string | undefined => {
	const i = process.argv.indexOf(name);
	return i < 0 ? undefined : process.argv[i + 1];
};
const staging = arg('--staging');
const root = arg('--root') ?? process.cwd();
const apply = process.argv.includes('--apply');
if (!staging) throw new Error('--staging <갱신 묶음 디렉터리> 가 필요하다');

class DryRun extends Error {}

const db = new PrismaClient();
try {
	const manifest = await verifyDownload(staging);
	const candidate = await buildCandidate(db, root, staging, manifest);

	const report: Record<string, unknown> = { staging, snapshot: manifest.id, apply };
	await db.$transaction(async (tx) => {
		// ── 1. 소속 ─────────────────────────────────────────────
		const key = (r: Row, f: string) => `${String(r['identityId'])}|${String(r[f])}`;
		const want = new Set((candidate.tables['identityAssociation'] ?? []).map((r) => key(r, 'associationId')));
		const have = new Set((await tx.identityAssociation.findMany()).map((r) => `${r.identityId}|${r.associationId}`));
		const candidateIds = new Set(candidate.identityIds);
		const target = new Set<string>();
		for (const k of want) if (!have.has(k)) target.add(k.split('|')[0]!);
		for (const k of have) {
			const id = k.split('|')[0]!;
			if (candidateIds.has(id) && !want.has(k)) target.add(id);
		}
		const only = (table: string) => (candidate.tables[table] ?? []).filter((r) => target.has(String(r['identityId'] ?? r['id'])));
		const subset: Candidate = {
			...candidate,
			tables: {
				association: candidate.tables['association'] ?? [],
				associationText: candidate.tables['associationText'] ?? [],
				identity: only('identity'),
				identityAssociation: only('identityAssociation'),
				identityUnitKeyword: only('identityUnitKeyword'),
			},
		};
		const before = {
			association: await tx.association.count(),
			identityAssociation: await tx.identityAssociation.count(),
			identityUnitKeyword: await tx.identityUnitKeyword.count(),
		};
		const applied = await applyCandidate(tx, subset);
		report['association'] = {
			identities: [...target].sort(),
			newAssociations: (subset.tables['association'] ?? []).map((r) => r['id']),
			applied,
			before,
			after: {
				association: await tx.association.count(),
				identityAssociation: await tx.identityAssociation.count(),
				identityUnitKeyword: await tx.identityUnitKeyword.count(),
			},
		};

		// ── 2. 표시 설명 ──────────────────────────────────────────
		const dicts = displayDictionaries(
			await tx.termText.findMany({ select: { termId: true, locale: true, name: true } }),
			await tx.statusText.findMany({ select: { statusId: true, locale: true, name: true } }),
		);
		const descReport: Record<string, number> = {};
		const TABLES = ['skill_stage_text', 'passive_text', 'ego_skill_stage_text', 'ego_passive_text', 'gift_stage_text', 'status_text'];
		for (const table of TABLES) {
			const rows = await tx.$queryRawUnsafe<Array<{ ctid: string; locale: string; desc: string }>>(
				`SELECT ctid::text AS ctid, locale::text AS locale, "desc" FROM canonical.${table} WHERE "desc" ~ '\\[[A-Za-z]'`,
			);
			const changed: Record<string, number> = {};
			for (const r of rows) {
				const dict = dicts.get(r.locale);
				if (dict === undefined) continue;
				const { text } = substituteTokens(r.desc, dict);
				if (text === r.desc) continue;
				// desc_raw 가 비어 있으면 지금 desc 가 원문이다 — 그것을 보존한다
				await tx.$executeRawUnsafe(
					`UPDATE canonical.${table} SET "desc" = $1, desc_raw = COALESCE(desc_raw, $2) WHERE ctid = $3::tid`,
					text, r.desc, r.ctid,
				);
				changed[r.locale] = (changed[r.locale] ?? 0) + 1;
			}
			for (const [locale, n] of Object.entries(changed)) descReport[`${table}:${locale}`] = n;
		}
		report['desc'] = descReport;

		// ── 3·4. 파생 표와 검사 ───────────────────────────────────
		report['derived'] = await rebuildDerived(tx as Prisma.TransactionClient);
		const checks = await checkDerived(tx);
		report['checks'] = checks;
		const failed = checks.filter((c) => !c.ok);
		if (failed.length > 0) throw new Error(`검사 실패: ${failed.map((c) => `${c.name} (${c.detail})`).join('; ')}`);
		if (!apply) throw new DryRun();
	}, { timeout: 600_000, maxWait: 10_000 }).catch((e: unknown) => {
		if (!(e instanceof DryRun)) throw e;
	});
	console.log(JSON.stringify(report, null, 2));
	console.log(apply ? '적용했다' : '시험 적용 — 되돌렸다(--apply 로 실제 적용)');
} finally {
	await db.$disconnect();
}
