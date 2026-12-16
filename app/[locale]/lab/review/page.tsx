import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isLocale } from '@/lib/locale';
import { labEnabled } from '@/lib/lab-gate';
import { SecLabel } from '@/components/ui';
import { LabReview } from '@/components/lab-review';

export function generateMetadata(): Metadata {
	return labEnabled() ? { title: '확인 · 실험실', robots: { index: false, follow: false } } : {};
}

/**
 * 확인 — 엔진이 기대고 있는 가정과 A 기록을 사람이 판정한다. **개발 전용**이다(프로덕션 404).
 * 답은 `var/review/answers.json` 에 남는다.
 */
export default async function LabReviewPage({ params }: { params: Promise<{ locale: string }> }) {
	if (!labEnabled()) notFound();
	const { locale } = await params;
	if (!isLocale(locale)) notFound();
	return (
		<>
			<SecLabel title="확인" sub="엔진이 기대는 가정 · A 기록을 판정한다" hint="실험실 · 개발 전용" />
			<p className="lede">
				위에서부터 차례로 판정한다. 고르거나 적으면 바로 <code>var/review/answers.json</code> 에 저장된다. 다 하지 않아도
				된다 — 저장된 만큼 엔진에 반영한다. 직접 플레이는 <a href={`/${locale}/lab/play`}>B 플레이</a>.
			</p>
			<LabReview locale={locale} />
		</>
	);
}
