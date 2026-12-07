import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isLocale } from '@/lib/locale';
import { labEnabled } from '@/lib/lab-gate';
import { SecLabel } from '@/components/ui';
import { LabPlay } from '@/components/lab-play';

export function generateMetadata(): Metadata {
	// 프로덕션 404 에 실험실 제목을 남기지 않는다
	return labEnabled() ? { title: 'B 플레이 · 실험실', robots: { index: false, follow: false } } : {};
}

/**
 * B 플레이 — 엔진(A)이 간 덱 · 시드를 사람이 직접 골라 가며 걷는다. **개발 전용**이다(프로덕션 404).
 *
 * 사이트 길잡이에 넣지 않는다. 주소로만 연다(`/ko/lab/play`).
 * 플레이 중에는 엔진 판단을 보이지 않고, 15층을 마친 뒤 저장하면 층마다 「그 상태의 엔진 1위」와
 * 견준 비교 표가 나온다.
 */
export default async function LabPlayPage({ params }: { params: Promise<{ locale: string }> }) {
	if (!labEnabled()) notFound();
	const { locale } = await params;
	if (!isLocale(locale)) notFound();
	return (
		<>
			<SecLabel title="B 플레이" sub="엔진과 같은 덱 · 같은 시드를 직접 걷는다" hint="실험실 · 개발 전용" />
			<p className="lede">
				층마다 팩 하나 · 기프트 하나를 고르고, 원하면 이유를 한 줄 적는다. 엔진의 판단은 플레이 중에 보이지 않는다 —
				15층을 마치고 저장하면 층마다 「내가 선 그 상태에서 엔진이 1위로 꼽은 것」과 견준 표가 나온다. 진행은 이
				브라우저에 남아 새로 고쳐도 이어진다. 지우는 것은 「처음부터」 버튼뿐이다.
			</p>
			<LabPlay />
		</>
	);
}
