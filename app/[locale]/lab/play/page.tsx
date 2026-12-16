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
				시작 전에 은총과 시작 키워드를 고른다(엔진도 같은 설정으로 센다). 0층에서 시작 기프트를 고르고, 1층부터 층마다 팩
				하나 → 보상 두 번 → 상점(합성) → 보스 보상 한 번(후보 셋 중 하나)을 고른다. 합성은 상점에서만 되고 쓴 재료는 다시 안
				나온다. 원하면 이유를 한 줄 적는다. 엔진의 판단은 플레이 중에 보이지 않는다 — 15층을 마치고 저장하면 층마다 「내가 선
				그 상태에서 엔진이 1위로 꼽은 것」과 견준 표가 나온다. 진행은 이 브라우저에 남아 새로 고쳐도 이어지고, 「한 단계
				되돌리기」는 층을 가리지 않는다. 숫자로 짚고 Enter 로 넘긴다.
			</p>
			<LabPlay />
		</>
	);
}
