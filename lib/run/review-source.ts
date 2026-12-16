/**
 * 인격의 원문 줄(스킬 설명 · 코인 효과 · 패시브) — `/lab/review` 의 게이트 근거.
 * 스킬은 가장 높은 동기화 단계만 본다. ko 만 읽는다.
 */
import { canonical } from '@/lib/db-canonical';
import { stripMarkup } from './play-view';
import type { SourceLine } from './review';

const ROLE_KO: Record<string, string> = { attack: '스킬', defense: '수비', panic: '패닉' };

export async function loadSourceLines(identityIds: readonly string[]): Promise<Map<string, SourceLine[]>> {
	const out = new Map<string, SourceLine[]>();
	if (identityIds.length === 0) return out;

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
		if (desc) lines.push({ where: head, text: stripMarkup(desc) });
		for (const coin of stage?.coins ?? []) {
			for (const e of coin.effects) lines.push({ where: `${head} · 코인 ${coin.index + 1}`, text: stripMarkup(e) });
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
			lines.push({ where: `${row.role === 'supporter' ? '서포트 패시브' : '패시브'} 「${t.name}」`, text: stripMarkup(t.desc) });
		}
		out.set(row.identityId, lines);
	}
	return out;
}
