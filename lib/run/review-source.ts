/**
 * 인격의 원문 줄(스킬 설명 · 코인 효과 · 패시브) — `/lab/review` 의 게이트 근거.
 * 스킬은 가장 높은 동기화 단계만 본다. ko 만 읽는다.
 * ko 원문에도 상태 이름이 `[Burst]` 같은 토큰으로 남아 있다 — status_text(ko) 이름으로 바꿔 낱말 검색이 걸리게 한다.
 */
import { canonical } from '@/lib/db-canonical';
import { stripMarkup } from './play-view';
import type { SourceLine } from './review';

const ROLE_KO: Record<string, string> = { attack: '스킬', defense: '수비', panic: '패닉' };

/** `[Burst]` → 「파열」. 이름표에 없는 토큰(`[OnSucceedAttack]` 같은 발동 시점)은 그대로 둔다 */
export function resolveTokens(text: string, names: ReadonlyMap<string, string>): string {
	return text.replace(/\[([A-Za-z0-9_]+)\]/g, (m, id: string) => names.get(id) ?? m);
}

export async function loadSourceLines(identityIds: readonly string[]): Promise<Map<string, SourceLine[]>> {
	const out = new Map<string, SourceLine[]>();
	if (identityIds.length === 0) return out;

	const statuses = await canonical.statusText.findMany({ where: { locale: 'ko' }, select: { statusId: true, name: true } });
	const names = new Map(statuses.map((r) => [r.statusId, r.name]));
	const clean = (t: string) => stripMarkup(resolveTokens(t, names));

	const skills = await canonical.identitySkill.findMany({
		where: { identityId: { in: [...identityIds] } },
		orderBy: [{ identityId: 'asc' }, { role: 'asc' }, { ordinal: 'asc' }],
		include: {
			skill: {
				include: {
					stages: {
						orderBy: { uptie: 'desc' },
						take: 1,
						include: { texts: { where: { locale: 'ko' } }, coins: { where: { locale: 'ko' }, orderBy: { index: 'asc' } } },
					},
				},
			},
		},
	});
	for (const row of skills) {
		const lines = out.get(row.identityId) ?? [];
		const stage = row.skill.stages[0];
		const label = `${ROLE_KO[row.role] ?? row.role}${row.slot ? ` ${row.slot}` : ''}`;
		const title = stage?.texts[0]?.name;
		const head = title ? `${label} 「${title}」` : label;
		const desc = stage?.texts[0]?.desc;
		if (desc) lines.push({ where: head, text: clean(desc) });
		for (const coin of stage?.coins ?? []) {
			for (const e of coin.effects) lines.push({ where: `${head} · 코인 ${coin.index + 1}`, text: clean(e) });
		}
		out.set(row.identityId, lines);
	}

	const passives = await canonical.identityPassive.findMany({
		where: { identityId: { in: [...identityIds] } },
		orderBy: [{ identityId: 'asc' }, { role: 'asc' }, { level: 'asc' }],
		include: { passive: { include: { texts: { where: { locale: 'ko' } } } } },
	});
	for (const row of passives) {
		const lines = out.get(row.identityId) ?? [];
		const t = row.passive.texts[0];
		if (t?.desc) {
			lines.push({ where: `${row.role === 'supporter' ? '서포트 패시브' : '패시브'} 「${t.name}」`, text: clean(t.desc) });
		}
		out.set(row.identityId, lines);
	}
	return out;
}
