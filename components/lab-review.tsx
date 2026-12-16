'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FloorStep, RunRecord } from '@/lib/run/run';
import type { Answers, ReviewData } from '@/lib/run/review';
import { Panel } from './ui';
import css from './lab-review.module.css';

type Tab = 'rules' | 'gates' | 'packs' | 'runs' | 'plays' | 'decisions';
type Save = { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved'; at: string } | { kind: 'error'; message: string };

async function post<T>(body: unknown): Promise<T> {
	const res = await fetch('/api/lab/review', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
	const json = (await res.json().catch(() => ({}))) as { error?: string } & T;
	if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
	return json;
}

function Choice<V extends string>({
	value,
	options,
	onChange,
}: {
	value: V | undefined;
	options: ReadonlyArray<{ v: V; label: string }>;
	onChange: (v: V | undefined) => void;
}) {
	return (
		<span className={css.choice}>
			{options.map((o) => (
				<button
					key={o.v}
					type="button"
					className="chip"
					data-v={o.v}
					aria-pressed={value === o.v}
					onClick={() => onChange(value === o.v ? undefined : o.v)}
				>
					{o.label}
				</button>
			))}
		</span>
	);
}

function Memo({ value, onChange, placeholder, rows = 2 }: { value: string | undefined; onChange: (v: string) => void; placeholder: string; rows?: number }) {
	return <textarea className={`srch ${css.memo}`} rows={rows} value={value ?? ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />;
}

const VERDICT = [
	{ v: 'ok', label: '맞음' },
	{ v: 'wrong', label: '틀림' },
	{ v: 'unsure', label: '모름' },
] as const;
const SENSE = [
	{ v: 'ok', label: '납득' },
	{ v: 'wrong', label: '이상함' },
	{ v: 'unsure', label: '모르겠음' },
] as const;

export function LabReview({ locale }: { locale: string }) {
	const [data, setData] = useState<ReviewData | null>(null);
	const [answers, setAnswers] = useState<Answers | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [tab, setTab] = useState<Tab>('rules');
	const [save, setSave] = useState<Save>({ kind: 'idle' });
	const dirty = useRef(false);

	useEffect(() => {
		post<{ data: ReviewData; answers: Answers }>({ op: 'load' })
			.then((r) => {
				setData(r.data);
				setAnswers(r.answers);
			})
			.catch((e: unknown) => setLoadError(e instanceof Error ? e.message : String(e)));
	}, []);

	// 바뀌면 0.6초 뒤 통째로 저장
	useEffect(() => {
		if (!answers || !dirty.current) return;
		const t = setTimeout(() => {
			setSave({ kind: 'saving' });
			post<{ savedAt: string }>({ op: 'save', answers })
				.then((r) => setSave({ kind: 'saved', at: new Date(r.savedAt).toLocaleTimeString('ko-KR') }))
				.catch((e: unknown) => setSave({ kind: 'error', message: e instanceof Error ? e.message : String(e) }));
		}, 600);
		return () => clearTimeout(t);
	}, [answers]);

	const update = useCallback((fn: (a: Answers) => Answers) => {
		dirty.current = true;
		setAnswers((a) => (a ? fn(a) : a));
	}, []);

	if (loadError) return <p className={css.error} role="alert">불러오지 못했다 — {loadError}</p>;
	if (!data || !answers) return <p className="emptied">불러오는 중… (처음엔 DB 를 읽느라 몇 초 걸린다)</p>;

	const done = {
		rules: data.rules.filter((r) => answers.rules[r.id]?.verdict).length,
		gates: data.gates.filter((g) => answers.gates[`${g.identityId}|${g.keyword}`]?.verdict).length,
		packs: data.emptyPacks.filter((p) => answers.packs[p.id]?.verdict).length,
		runs: Object.values(answers.runs).filter((r) => r.deck || r.path).length,
		plays: data.plays.filter((p) => p.saved > 0).length,
		decisions: data.decisions.filter((d) => answers.decisions[d.id]?.choice).length,
	};
	const tabs: Array<[Tab, string, string]> = [
		['rules', '1 규칙 가정', `${done.rules}/${data.rules.length}`],
		['gates', '2 게이트 인격', `${done.gates}/${data.gates.length}`],
		['packs', '3 빈 팩', `${done.packs}/${data.emptyPacks.length}`],
		['runs', '4 A 기록', `${done.runs}/${data.decks.length * data.seeds.length}`],
		['plays', '5 B 현황', `${done.plays}/${data.plays.length}`],
		['decisions', '6 결정', `${done.decisions}/${data.decisions.length}`],
	];

	return (
		<div className={css.root}>
			<div className={`filters ${css.bar}`}>
				{tabs.map(([t, label, count]) => (
					<button key={t} type="button" className="chip" aria-pressed={tab === t} onClick={() => setTab(t)}>
						{label} <span className={css.count}>{count}</span>
					</button>
				))}
				<span className={css.spacer} />
				<span className={save.kind === 'error' ? css.error : 'card-meta'} role="status">
					{save.kind === 'saving' ? '저장 중…' : save.kind === 'saved' ? `저장됨 ${save.at}` : save.kind === 'error' ? `저장 실패 — ${save.message}` : '고치면 자동 저장'}
				</span>
			</div>

			{tab === 'rules' ? <RulesTab data={data} answers={answers} update={update} /> : null}
			{tab === 'gates' ? <GatesTab data={data} answers={answers} update={update} /> : null}
			{tab === 'packs' ? <PacksTab data={data} answers={answers} update={update} /> : null}
			{tab === 'runs' ? <RunsTab data={data} answers={answers} update={update} /> : null}
			{tab === 'plays' ? <PlaysTab data={data} locale={locale} /> : null}
			{tab === 'decisions' ? <DecisionsTab data={data} answers={answers} update={update} /> : null}
		</div>
	);
}

type TabProps = { data: ReviewData; answers: Answers; update: (fn: (a: Answers) => Answers) => void };

function RulesTab({ data, answers, update }: TabProps) {
	return (
		<Panel title="게임 규칙 가정" hint="시뮬레이터가 게임을 이렇게 본다. 틀리면 실제 규칙을 적는다">
			<ol className={css.list}>
				{data.rules.map((r) => {
					const a = answers.rules[r.id] ?? {};
					const set = (patch: Partial<typeof a>) => update((x) => ({ ...x, rules: { ...x.rules, [r.id]: { ...a, ...patch } } }));
					return (
						<li key={r.id} className={css.item} data-v={a.verdict}>
							<h4>{r.title}</h4>
							<p>{r.current}</p>
							<p className="card-meta">틀리면: {r.impact}</p>
							<Choice value={a.verdict} options={VERDICT} onChange={(v) => set({ verdict: v })} />
							{a.verdict && a.verdict !== 'ok' ? <Memo value={a.actual} onChange={(v) => set({ actual: v })} placeholder="실제 게임은 어떻게 되나" /> : null}
						</li>
					);
				})}
			</ol>
			<h4>그 밖에 적을 것</h4>
			<Memo value={answers.general} onChange={(v) => update((x) => ({ ...x, general: v }))} placeholder="규칙 · 엔진에 대해 하고 싶은 말" rows={4} />
		</Panel>
	);
}

function GatesTab({ data, answers, update }: TabProps) {
	const [onlyEmpty, setOnlyEmpty] = useState(false);
	const rows = onlyEmpty ? data.gates.filter((g) => g.evidence.length === 0) : data.gates;
	const empty = data.gates.filter((g) => g.evidence.length === 0).length;
	return (
		<Panel
			title="덱 게이트 인격"
			hint="덱이 「이 키워드를 거는 인격」으로 센 것. 스킬 · 패시브 원문에 그 낱말이 든 줄을 붙였다. 정말 그 키워드를 거는지 판정한다"
		>
			<p className="card-meta">
				{data.gates.length}쌍 · 원문에 낱말이 없는 것 {empty}쌍(위로 올렸다){' '}
				<button type="button" className="chip" aria-pressed={onlyEmpty} onClick={() => setOnlyEmpty((v) => !v)}>
					낱말 없는 것만
				</button>
			</p>
			<ol className={css.list}>
				{rows.map((g) => {
					const id = `${g.identityId}|${g.keyword}`;
					const a = answers.gates[id] ?? {};
					const set = (patch: Partial<typeof a>) => update((x) => ({ ...x, gates: { ...x.gates, [id]: { ...a, ...patch } } }));
					return (
						<li key={id} className={css.item} data-v={a.verdict}>
							<h4>
								{g.name} <span className="tag">{g.keywordKo}</span>
							</h4>
							<p className="card-meta">쓰인 덱: {g.decks.join(' · ')}</p>
							{g.evidence.length ? (
								<ul className={css.evidence}>
									{g.evidence.map((e, i) => (
										<li key={i}>
											<span className="card-meta">{e.where}</span> {e.text}
										</li>
									))}
								</ul>
							) : (
								<p className={css.warn}>스킬 · 패시브 원문에 「{g.keywordKo}」 낱말이 없다 — 데이터 축만 그렇게 말한다</p>
							)}
							<Choice
								value={a.verdict}
								options={[
									{ v: 'ok', label: `${g.keywordKo} 건다` },
									{ v: 'wrong', label: '안 건다' },
									{ v: 'unsure', label: '모름' },
								]}
								onChange={(v) => set({ verdict: v })}
							/>
							{a.verdict ? <Memo value={a.memo} onChange={(v) => set({ memo: v })} placeholder="메모(선택)" rows={1} /> : null}
						</li>
					);
				})}
			</ol>
		</Panel>
	);
}

function PacksTab({ data, answers, update }: TabProps) {
	return (
		<Panel title="기프트 데이터가 없는 팩" hint="엔진은 이 팩의 점수를 「모름」으로 두고 고르지 않는다. 실제로 무엇이 나오는지 적는다">
			<ol className={css.list}>
				{data.emptyPacks.map((p) => {
					const a = answers.packs[p.id] ?? {};
					const set = (patch: Partial<typeof a>) => update((x) => ({ ...x, packs: { ...x.packs, [p.id]: { ...a, ...patch } } }));
					return (
						<li key={p.id} className={css.item} data-v={a.verdict === 'unsure' ? 'unsure' : a.verdict ? 'ok' : undefined}>
							<h4>
								{p.name} <span className="card-meta">#{p.id} · {p.floors.join(' · ')}층</span>
							</h4>
							<Choice
								value={a.verdict}
								options={[
									{ v: 'hasGifts', label: '기프트 나옴' },
									{ v: 'noGifts', label: '기프트 없음' },
									{ v: 'unsure', label: '모름' },
								]}
								onChange={(v) => set({ verdict: v })}
							/>
							{a.verdict === 'hasGifts' ? <Memo value={a.memo} onChange={(v) => set({ memo: v })} placeholder="나오는 기프트 이름(아는 만큼)" /> : null}
						</li>
					);
				})}
			</ol>
		</Panel>
	);
}

function RunsTab({ data, answers, update }: TabProps) {
	const feasible = data.decks.filter((d) => !d.infeasible);
	const [deckKey, setDeckKey] = useState(feasible[0]?.key ?? '');
	const [seed, setSeed] = useState(data.seeds[0] ?? 1);
	const [run, setRun] = useState<RunRecord | null>(null);
	const [error, setError] = useState<string | null>(null);
	const deck = data.decks.find((d) => d.key === deckKey);
	const id = `${deckKey}:${seed}`;
	const a = answers.runs[id] ?? { floors: {} };
	const set = (patch: Partial<typeof a>) => update((x) => ({ ...x, runs: { ...x.runs, [id]: { ...a, floors: a.floors ?? {}, ...patch } } }));
	const gift = (gid: string | null) => (gid ? (data.giftNames[gid] ?? gid) : '—');

	useEffect(() => {
		setRun(null);
		setError(null);
		post<{ run: RunRecord }>({ op: 'run', deckKey, seed })
			.then((r) => setRun(r.run))
			.catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
	}, [deckKey, seed]);

	const judged = (key: string, s: number) => {
		const r = answers.runs[`${key}:${s}`];
		return r?.deck || r?.path ? '✓' : '';
	};

	return (
		<>
			<div className="filters">
				<label className={css.field}>
					덱
					<select value={deckKey} onChange={(e) => setDeckKey(e.target.value)}>
						{feasible.map((d) => (
							<option key={d.key} value={d.key}>
								{d.label} {data.seeds.map((s) => judged(d.key, s)).join('')}
							</option>
						))}
					</select>
				</label>
				<span className={css.field}>
					시드
					{data.seeds.map((s) => (
						<button key={s} type="button" className="chip" aria-pressed={s === seed} onClick={() => setSeed(s)}>
							{s} {judged(deckKey, s)}
						</button>
					))}
				</span>
			</div>
			{!data.simReady ? <p className={css.error}>A 기록이 없다 — 워크트리에서 `npm run sim:run` 을 먼저 돌린다</p> : null}

			<div className="grid2">
				<Panel title={`${deck?.label ?? deckKey} · 시드 ${seed} 판정`} hint="편성과 15층 경로가 말이 되나">
					<div className={css.verdictRow}>
						<span>편성</span>
						<Choice value={a.deck} options={SENSE} onChange={(v) => set({ deck: v })} />
					</div>
					<div className={css.verdictRow}>
						<span>경로</span>
						<Choice value={a.path} options={SENSE} onChange={(v) => set({ path: v })} />
					</div>
					<Memo value={a.memo} onChange={(v) => set({ memo: v })} placeholder="덱 · 경로 전체에 대한 메모" rows={3} />
				</Panel>
				<Panel title="편성" hint={deck ? Object.entries(deck.gate).map(([k, n]) => `${k} 출격 ${n}`).join(' · ') : ''}>
					<ol className={css.slots}>
						{deck?.slots.map((s) => (
							<li key={s.order} data-backup={s.order > 7 ? '' : undefined}>
								{s.order}. {s.name} <span className="card-meta">{s.role} · {s.grants.join('·') || '키워드 없음'} · 체급 {s.strength}</span>
							</li>
						))}
					</ol>
				</Panel>
			</div>

			{error ? <p className={css.error} role="alert">{error}</p> : null}
			{!run && !error ? <p className="emptied">기록을 불러오는 중…</p> : null}
			{run ? (
				<ol className={css.floors}>
					{run.steps.map((step) => (
						<FloorView
							key={step.floor}
							step={step}
							gift={gift}
							memo={a.floors?.[String(step.floor)]}
							onMemo={(v) => set({ floors: { ...(a.floors ?? {}), [String(step.floor)]: v } })}
						/>
					))}
				</ol>
			) : null}
		</>
	);
}

function FloorView({ step, gift, memo, onMemo }: { step: FloorStep; gift: (id: string | null) => string; memo: string | undefined; onMemo: (v: string) => void }) {
	const chosenPack = step.packRanking.find((p) => p.packId === step.chosenPack);
	return (
		<li className={css.floor} data-flag={memo ? '' : undefined}>
			<h4>
				{step.floor === 0 ? '0층 · 시작 기프트' : `${step.floor}층 · ${chosenPack?.name ?? step.chosenPack ?? '팩 없음'}`}
				{step.note && step.floor !== 0 ? <span className="card-meta"> · {step.note}</span> : null}
			</h4>
			{step.packRanking.length ? (
				<details>
					<summary>
						팩 후보 {step.packRanking.length} — 고른 까닭: {chosenPack?.why[0] ?? '—'}
					</summary>
					<ol className={css.ranks}>
						{step.packRanking.map((p) => (
							<li key={p.packId} data-chosen={p.packId === step.chosenPack ? '' : undefined}>
								<b>{p.name}</b> <span className="card-meta">{p.noData ? '데이터 없음' : p.score.toFixed(2)}</span>
								<ul className={css.why}>
									{p.why.map((w, i) => (
										<li key={i}>{w}</li>
									))}
								</ul>
							</li>
						))}
					</ol>
				</details>
			) : null}
			{step.granted?.length ? <p className={css.fused}>은총으로 받음: {step.granted.map(gift).join(', ')}</p> : null}
			<ol className={css.rounds}>
				{step.gifts.map((r, i) => {
					const pick = r.ranking.find((g) => g.giftId === r.chosen);
					return (
						<li key={i}>
							{r.kind === 'boss' ? <ShopLine shop={step.shop} gift={gift} /> : null}
							<span className="card-meta">{KIND_KO[r.kind] ?? `보상 ${i + 1}`}{r.kind === 'reward' ? ` ${i + 1}` : ''}</span>{' '}
							{r.offered.map((o) => (
								<span key={o} className={o === r.chosen ? css.picked : css.offer}>
									{gift(o)}
								</span>
							))}
							{r.note ? <span className="card-meta"> · {r.note}</span> : null}
							{pick ? (
								<details>
									<summary>고른 까닭: {pick.why[0]}</summary>
									<ul className={css.why}>
										{pick.why.slice(1).map((w, j) => (
											<li key={j}>{w}</li>
										))}
									</ul>
								</details>
							) : null}
						</li>
					);
				})}
			</ol>
			{step.shop && !step.gifts.some((r) => r.kind === 'boss') ? <ShopLine shop={step.shop} gift={gift} /> : null}
			<input className={`srch ${css.floorMemo}`} value={memo ?? ''} placeholder="이 층이 이상하면 적는다" onChange={(e) => onMemo(e.target.value)} />
		</li>
	);
}

const KIND_KO: Record<string, string> = { start: '시작', tier3: '3등급 고르기', reward: '보상', boss: '보스 보상' };

function ShopLine({ shop, gift }: { shop: FloorStep['shop']; gift: (id: string | null) => string }) {
	if (!shop) return null;
	return (
		<p className={css.fused}>
			상점: {shop.length === 0 ? '합성 없음' : shop.map((f) => `${gift(f.resultId)} ← ${f.consumed.map(gift).join(' + ')}`).join(' · ')}
		</p>
	);
}

function PlaysTab({ data, locale }: { data: ReviewData; locale: string }) {
	const pct = (n?: number, d?: number) => (d ? `${Math.round(((n ?? 0) / d) * 100)}%` : '—');
	const saved = data.plays.filter((p) => p.saved > 0).length;
	return (
		<Panel title="B 플레이 현황" hint={`저장 ${saved}/${data.plays.length} — 칸은 마지막 저장의 팩 일치 · 기프트 일치`}>
			<p>
				<a className="ui-button ui-primary" href={`/${locale}/lab/play`}>
					B 플레이 열기
				</a>{' '}
				<span className="card-meta">다 하면 `npm run sim:compare` → var/compare.md</span>
			</p>
			<div className={css.tableWrap}>
				<table className={css.table}>
					<thead>
						<tr>
							<th>덱</th>
							{data.seeds.map((s) => (
								<th key={s}>시드 {s}</th>
							))}
						</tr>
					</thead>
					<tbody>
						{data.decks.map((d) => (
							<tr key={d.key}>
								<td>{d.label}</td>
								{data.seeds.map((s) => {
									const p = data.plays.find((x) => x.deckKey === d.key && x.seed === s);
									return <td key={s}>{p && p.saved ? `팩 ${pct(p.packAgree, p.packCounted)} · 기프트 ${pct(p.giftAgree, p.giftCounted)}` : '—'}</td>;
								})}
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</Panel>
	);
}

function DecisionsTab({ data, answers, update }: TabProps) {
	return (
		<Panel title="남은 결정" hint="작은 결함 — 고칠지 둘지">
			<ol className={css.list}>
				{data.decisions.map((d) => {
					const a = answers.decisions[d.id] ?? {};
					const set = (patch: Partial<typeof a>) => update((x) => ({ ...x, decisions: { ...x.decisions, [d.id]: { ...a, ...patch } } }));
					return (
						<li key={d.id} className={css.item} data-v={a.choice ? 'ok' : undefined}>
							<h4>{d.title}</h4>
							<p className="card-meta">{d.detail}</p>
							<Choice
								value={a.choice}
								options={[
									{ v: 'fix', label: '고침' },
									{ v: 'leave', label: '둠' },
								]}
								onChange={(v) => set({ choice: v })}
							/>
						</li>
					);
				})}
			</ol>
		</Panel>
	);
}
