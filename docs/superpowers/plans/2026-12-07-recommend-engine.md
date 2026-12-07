# 추천 엔진 두 도구 (A 시뮬레이션 기록 · B 플레이 클라이언트) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 28종 덱(단일 7 · 듀얼 21)을 생성해 엔진이 hard 1–15층을 진행한 경로와 근거를 남기고(A), 같은 덱 · 시드로 사용자가 직접 진행해 비교 데이터를 남기는 클라이언트(B)를 만든다.

**Architecture:** `lib/run/` 에 순수 함수 층(규칙 상수 · 시드 RNG · 덱 생성 · 후보 생성 · 팩/기프트 순위 · 런 진행 · 기록 · 비교)을 둔다. DB 는 `loadWorld()` 한 번만 읽고 이후는 순수하다. 팩 점수 셈은 `lib/queries/canonical/recommend.ts` 의 본체를 `lib/engine/v2/pack-rank.ts` 로 떼어 화면과 시뮬레이터가 같은 길을 탄다(골든이 지킨다). A 는 CLI, B 는 개발 서버 전용 `/lab/play` 화면 + API 라우트.

**Tech Stack:** TypeScript · Next.js 16 App Router · Prisma(canonical 스키마) · `tsx --test`(node:test).

**Spec:** `docs/superpowers/specs/2026-12-07-recommend-engine-design.md`

## Global Constraints

- 난이도 `hard`, 층 수는 `canonical.mirror_dungeon.total_floors`(실측 15).
- 키워드 7종과 축 id: 화상 `COMBUSTION` · 출혈 `LACERATION` · 진동 `VIBRATION` · 파열 `BURST` · 침잠 `SINKING` · 호흡 `BREATH` · 충전 `CHARGE`. `BULLET` 은 대상 밖.
- 「부여 인격」= `identityAxes(capabilities)` 의 `tag` 층에 `axis:<ID>` 가 있는 인격(`lib/mcp/axes.ts`). 스킬 층과 섞지 않는다.
- 편성 12 = 서로 다른 수감자(`sinnerId`) 12명. 순서 1–7 출격(`field`), 8–12 대기.
- 단일 게이트: 출격 7 중 부여 ≥ 5. 듀얼 게이트: k1 ≥ 3 · k2 ≥ 3 · 합집합 ≥ 5(양쪽 부여 인격은 양쪽에 센다).
- 팩 후보 3 · 기프트 후보 3 → 1 선택. 이미 간 팩 · 보유 기프트 · 합성 결과물(`data.recipes` 의 `giftId`)은 후보 밖.
- 시드 `[1, 2, 3]`. 같은 시드 · 같은 데이터면 출력이 바이트 단위로 같다.
- 켜짐 가중: on 1 · possible 0.5 · off 0. 기프트 값은 `valueOf` 그대로(적합 2 · 등급 3 · 전용 0.25).
- 산출물: `var/sim/` · `var/play/` · `var/compare.md` (git 밖). 근거 문장과 이름은 한국어(`ko`, 없으면 EN 폴백).
- `/lab/play` 와 `/api/lab/play` 는 `NODE_ENV === 'production'` 이면 404.
- 도감 화면 결과 불변 — 기존 골든 테스트(`rank-golden` · `gate-golden` · `golden`) 그대로 통과.

## Review Focus

1. 층 풀에 미방문 팩이 3개 미만 — 있는 만큼만 후보로 내고 0 이면 그 층을 「후보 없음」으로 기록하고 계속 진행한다.
2. 고른 팩의 기프트 풀에 후보가 0(전부 보유·합성 결과물) — 기프트 선택 없이 다음 층으로 간다.
3. 듀얼 쌍이 게이트를 못 넘음 — 덱을 만들지 않고 `{ infeasible: true, reason }` 으로 index 에 남긴다.
4. 체급 표에 없는 인격(패치로 새로 들어온 인격) — 체급 중앙값으로 두고 근거에 「체급 미측정」을 단다.
5. B 가 플레이 도중 새로고침 · 같은 덱 재시작 — `localStorage` 에서 이어지고, 재시작은 명시적 버튼으로만 지운다.

---

### Task 1: 팩 점수 본체 분리 (화면 결과 불변)

**Files:**
- Create: `lib/engine/v2/pack-rank.ts`
- Modify: `lib/queries/canonical/recommend.ts` (`recommendForSquadDetailed` 의 팩별 셈을 새 함수 호출로)
- Test: `lib/engine/v2/pack-rank.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface PackRankInput {
    data: EngineData; squad: Squad; heldGiftIds: string[];
    verdicts: Map<string, GiftVerdict>; chainDepth: Map<string, number>;
    packs: Array<{ id: string; giftIds: string[] }>;
    gifts: Map<string, { keywordId: string | null; tier: number | null }>;
    exclusive: Set<string>;               // `${giftId}|${packId}`
    resultKeyword: Map<string, string | null>; // 합성 결과물 id → keywordId
  }
  export interface RankedGift { id: string; keywordId: string | null; tier: number | null; fire: 'on'|'possible'|'off';
    value: number; exclusive: boolean; owned: boolean; chainDepth: number | null; verdict: GiftVerdict | undefined }
  export interface RankedPack { id: string; score: PackScore; gifts: RankedGift[]; fusion: number }
  export function rankPacksPure(input: PackRankInput): { packs: RankedPack[]; axisSupply: AxisSupply; rankable: boolean }
  ```
  `fire`: `!fireable` → off · 모든 reason certain+satisfied → on · 그 외 possible. 판정 없는 기프트는 possible.

- [ ] **Step 1:** 테스트 `rankPacksPure matches recommendForSquadDetailed` — `HWAJIN_DECK` 편성 · hard 3층 · 보유 `[]` 와 보유 3개 두 경우에서 팩 id 순서와 `score` 가 기존 함수 결과와 같다(DB 필요 테스트는 기존 golden 테스트와 같은 방식으로 DB 가용 시에만).
- [ ] **Step 2:** 실행해 실패 확인. `npm test -- lib/engine/v2/pack-rank.test.ts` → FAIL(모듈 없음).
- [ ] **Step 3:** `rankPacksPure` 구현 — `recommend.ts` 의 축 공급 · `ScoreGift` 조립 · `fusionOf` · `scorePack` 셈을 그대로 옮기고, `recommend.ts` 는 DB 로 재료를 모아 이 함수를 부른다.
- [ ] **Step 4:** `npm test` 전체 통과(특히 `rank-golden` · `recommend.test`).
- [ ] **Step 5:** 커밋 `refactor(engine): 팩 점수 본체를 순수 함수로 뗀다`.

### Task 2: 런 기반 — 규칙 상수 · 시드 RNG · 세계 적재 · 체급 표

**Files:**
- Create: `lib/run/rules.ts`, `lib/run/rng.ts`, `lib/run/world.ts`, `scripts/run/export-strength.ts`, `lib/run/data/identity-strength.json`
- Test: `lib/run/rng.test.ts`, `lib/run/world.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // rules.ts
  export const KEYWORDS = ['COMBUSTION','LACERATION','VIBRATION','BURST','SINKING','BREATH','CHARGE'] as const;
  export type Keyword = typeof KEYWORDS[number];
  export const KEYWORD_KO: Record<Keyword, string>; // 화상 출혈 진동 파열 침잠 호흡 충전
  export const RULES = { difficulty: 'hard', packOffers: 3, giftOffers: 3, seeds: [1,2,3],
    fieldSize: 7, backupSize: 5, singleGate: 5, dualEach: 3, dualUnion: 5 } as const;
  // rng.ts
  export function rngOf(...parts: Array<string|number>): () => number; // 문자열 해시 → mulberry32
  export function sample<T>(items: readonly T[], k: number, rng: () => number): T[]; // 비복원, 입력 순서 무관하게 결정적(입력을 id 정렬 후 섞음)
  // world.ts
  export interface IdentityInfo { id: string; sinnerId: number; name: string; tag: Keyword[]; strength: number; strengthMeasured: boolean }
  export interface World { data: EngineData; floors: number; floorPacks: Map<number, string[]>;
    packGifts: Map<string, string[]>; gifts: Map<string, {keywordId: string|null; tier: number|null; name: string}>;
    packNames: Map<string,string>; exclusive: Set<string>; fusionResults: Set<string>;
    resultKeyword: Map<string,string|null>; identities: IdentityInfo[] }
  export async function loadWorld(): Promise<World>;
  ```
  `identity-strength.json` = `{ [identityId]: number }` — `var/research/power-score/proto/unit-out.json` 의 `units[].score.deep.score`. 스크립트는 파일이 없으면 오류로 끝난다.

- [ ] **Step 1:** 테스트 — `rngOf(1,'a')` 두 번 만든 수열 같음 · `sample` 결과가 입력 순서를 뒤집어도 같음 · `k > n` 이면 n 개.
- [ ] **Step 2:** FAIL 확인.
- [ ] **Step 3:** `rules.ts` · `rng.ts` 구현. `export-strength.ts` 실행해 JSON 생성(195행 기대).
- [ ] **Step 4:** `world.test.ts`(DB 가용 시) — `floors === 15` · 1–15층 모두 `floorPacks` 비어 있지 않음 · 인격 195 · 체급 측정 195 · 키워드마다 부여 인격 수가 Global Constraints 의 축 실측(화상 28 · 출혈 53 · 진동 36 · 파열 50 · 침잠 32 · 호흡 41 · 충전 25)과 같음.
- [ ] **Step 5:** `npm test` 통과 후 커밋 `feat(run): 규칙 상수 · 시드 · 세계 적재 · 체급 표`.

### Task 3: 덱 생성

**Files:**
- Create: `lib/run/deck.ts`
- Test: `lib/run/deck.test.ts`

**Interfaces:**
- Consumes: `World`, `IdentityInfo`, `RULES`, `Keyword`.
- Produces:
  ```ts
  export interface DeckSlot { identityId: string; name: string; sinnerId: number; role: 'gate'|'free'|'backup';
    grants: Keyword[]; strength: number; note: string }
  export interface Deck { key: string; keywords: Keyword[]; label: string; slots: DeckSlot[]; // 12, 순서 = 편성 순서
    gate: Record<string, number>; squad: Squad }
  export type DeckResult = Deck | { key: string; keywords: Keyword[]; label: string; infeasible: true; reason: string };
  export function deckKey(keywords: Keyword[]): string;      // 'VIBRATION' · 'VIBRATION+CHARGE' (KEYWORDS 순)
  export function buildDeck(world: World, keywords: Keyword[]): DeckResult;
  export function allDeckSpecs(): Keyword[][];               // 단일 7 + 듀얼 21 = 28, KEYWORDS 순
  ```
  탐색: 결정적이면 된다(빌더 선택). 출격 7 은 게이트를 만족하는 조합 중 체급 합 최대, 나머지 수감자 5 는 대기로 체급 순. 동점은 identityId 오름차순.

- [ ] **Step 1:** 테스트 — `allDeckSpecs().length === 28` · 단일 진동 덱: 12슬롯 · 수감자 12 서로 다름 · 출격 7 중 VIBRATION 부여 ≥ 5 · role 'gate' 인 슬롯은 모두 그 키워드 부여 · 같은 입력 두 번 같은 결과 · 듀얼 덱은 두 키워드 각 ≥ 3 · 합집합 ≥ 5 · 고정 세계로 게이트 불가 쌍 → `infeasible` 과 이유.
- [ ] **Step 2:** FAIL 확인.
- [ ] **Step 3:** 구현. `note` 예: 「진동 부여 · 체급 62 · 게이트 자리」 「자유 슬롯 · 체급 88(범용)」 「체급 미측정(중앙값)」.
- [ ] **Step 4:** 통과 확인.
- [ ] **Step 5:** 커밋 `feat(run): 키워드 덱 생성 — 단일 7 · 듀얼 21`.

### Task 4: 후보 · 순위 · 런 진행 · 기록 (A)

**Files:**
- Create: `lib/run/offers.ts`, `lib/run/rank.ts`, `lib/run/run.ts`, `lib/run/record.ts`, `scripts/run/sim.ts`
- Modify: `package.json` (`"sim:run": "tsx scripts/run/sim.ts"`)
- Test: `lib/run/run.test.ts`, `lib/run/record.test.ts`

**Interfaces:**
- Consumes: Task 1 `rankPacksPure`, `judgeGifts` 의 판정 셈(`evaluateGifts` + `chain` — 보유 기프트를 매 층 넣는다), Task 2–3.
- Produces:
  ```ts
  // offers.ts
  export function offerPacks(world: World, seed: number, floor: number, visited: ReadonlySet<string>): string[];
  export function offerGifts(world: World, seed: number, floor: number, packId: string, held: ReadonlySet<string>): string[];
  // rank.ts — 근거 문장 포함
  export interface PackPick { packId: string; name: string; score: number; why: string[] }
  export interface GiftPick { giftId: string; name: string; value: number; fire: 'on'|'possible'|'off'; why: string[] }
  export function rankPackOffers(world: World, deck: Deck, held: string[], offered: string[]): PackPick[];
  export function rankGiftOffers(world: World, deck: Deck, held: string[], packId: string, offered: string[]): GiftPick[];
  // run.ts
  export interface FloorStep { floor: number; offeredPacks: string[]; packRanking: PackPick[]; chosenPack: string | null;
    offeredGifts: string[]; giftRanking: GiftPick[]; chosenGift: string | null; heldAfter: string[]; note?: string }
  export interface RunRecord { kind: 'A'|'B'; deckKey: string; seed: number; difficulty: 'hard'; steps: FloorStep[]; createdAt?: string }
  export type Chooser = (step: { floor: number; packRanking: PackPick[] } | { floor: number; giftRanking: GiftPick[] }) => string | null;
  export function engineChooser(): Chooser;   // 1위
  export function simulateRun(world: World, deck: Deck, seed: number, choose: Chooser): RunRecord;
  // record.ts
  export function runToMarkdown(world: World, deck: Deck, run: RunRecord): string;
  export function indexMarkdown(results: DeckResult[], runs: RunRecord[]): string;
  ```
  기프트 점수 = `value × {on:1, possible:0.5, off:0}[fire] + 합성 도달(그 기프트를 더했을 때의 fusionOf 증분)`. 팩 점수 = `rankPacksPure` 의 `score`.
  근거 문장 예: 팩 「진동 적합 기프트 3/7 · 상위: 〇〇(4등급·켜짐) · 합성 재료 +1(△△ 2/3)」, 기프트 「진동 적합 · 3등급 · 켜짐 · 팩 전용 · △△ 재료 2/3」.
  `createdAt` 은 A 기록에 넣지 않는다(결정성).

- [ ] **Step 1:** 테스트 — `simulateRun` 이 15 steps · 매 층 offeredPacks ≤ 3 · 고른 팩이 앞 층과 겹치지 않음 · 고른 기프트가 합성 결과물 · 보유에 없음 · 같은 입력 두 번 `JSON.stringify` 같음 · `offerPacks` 가 앞 선택과 같은 visited 에서 같은 결과 · Review Focus 1–2(풀 고갈 · 기프트 0) 를 작은 가짜 World 로.
- [ ] **Step 2:** FAIL 확인.
- [ ] **Step 3:** 구현. `record.test.ts` — 마크다운에 덱 편성 표(12행) · 1–15층 표 · 각 층 「왜」 열이 비어 있지 않음.
- [ ] **Step 4:** `scripts/run/sim.ts` — `loadWorld` → `allDeckSpecs().map(buildDeck)` → 가능한 덱 × `RULES.seeds` 로 `simulateRun(engineChooser())` → `var/sim/<seed>/<key>.json|.md` · `var/sim/index.md` · `var/sim/decks.json`. 실행 `npm run sim:run` 두 번 → `diff -r` 무변화.
- [ ] **Step 5:** `npm test` 통과 후 커밋 `feat(run): 엔진 시뮬레이션 기록 A — 28덱 × 시드 3`.

### Task 5: B 플레이 클라이언트 · 비교

**Files:**
- Create: `app/api/lab/play/route.ts`, `app/[locale]/lab/play/page.tsx`, `components/lab-play.tsx`, `lib/run/compare.ts`, `scripts/run/compare.ts`
- Modify: `package.json` (`"sim:compare": "tsx scripts/run/compare.ts"`)
- Test: `lib/run/compare.test.ts`

**Interfaces:**
- Consumes: Task 2–4 전부.
- Produces:
  ```ts
  // API (POST JSON, 개발 전용). 서버는 무상태 — 클라이언트가 지금까지의 선택을 매번 보낸다
  { op: 'decks' }                                   → { decks: Array<{key,label,infeasible?,reason?,slots?}>, seeds }
  { op: 'next', deckKey, seed, choices: Array<{pack: string|null; gift: string|null; note?: string}> }
     → { floor, done, held: Array<{id,name}>, offeredPacks?: Array<{id,name,gifts: Array<{id,name,tier,keywordId}>}>,
         offeredGifts?: Array<{id,name,tier,keywordId}> }    // 엔진 순위는 내보내지 않는다
  { op: 'save', deckKey, seed, choices }            → { path, comparison: Comparison }
  // compare.ts
  export interface FloorCompare { floor: number; offeredPacks: string[]; mine: {pack,gift,note?}; engineAtMine: {pack: PackPick|null; gift: GiftPick|null};
    aPath: {pack: string|null; gift: string|null}; packMatch: boolean; giftMatch: boolean | null }
  export interface Comparison { deckKey: string; seed: number; floors: FloorCompare[]; packAgree: number; giftAgree: number }
  export function replayChoices(world, deck, seed, choices): RunRecord;  // kind 'B', 매 층 엔진 순위도 그 상태로 채움
  export function compareRuns(b: RunRecord, a: RunRecord): Comparison;
  ```
  일치: 팩은 B 선택 === 그 층 B 상태 엔진 1위. 기프트는 B 와 엔진이 같은 팩일 때만 셈, 아니면 null(분모에서 뺌). 저장 `var/play/<seed>/<key>-<ISO시각>.json`(RunRecord + comparison).
  화면: 덱 · 시드 고르기 → 층마다 팩 카드 3(팩 기프트 풀 펼쳐 보기) → 고른 뒤 기프트 3 → 「이유(선택)」 입력 → 다음 층. 끝나면 비교 표(층 · 후보 · 내 선택·이유 · 엔진 1위·근거 · A 경로 · 일치) 와 일치율. 진행 중 상태 `localStorage['lab-play:<key>:<seed>']`. 「처음부터」 버튼만 지운다. 기존 `components/` 의 카드 · 시트 부품을 쓴다.
  `scripts/run/compare.ts` — `var/play/**` 전부 → `var/compare.md`(덱별 · 층별 일치율, 어긋난 층과 이유 목록).

- [ ] **Step 1:** 테스트 — `replayChoices` 가 A 의 선택을 그대로 넣으면 `compareRuns` 일치율 1 · 한 층만 다르게 고르면 그 층 `packMatch false` 이고 이후 층도 B 상태 기준으로 셈 · 기프트 다른 팩이면 `giftMatch null`.
- [ ] **Step 2:** FAIL 확인.
- [ ] **Step 3:** 구현(compare → route → 화면).
- [ ] **Step 4:** `npm test` · `npm run typecheck` 통과. 개발 서버에서 진동 덱 시드 1 로 15층 끝까지 진행 → `var/play/` 파일 생성 · 비교 표 표시 확인(브라우저 확인). `NODE_ENV=production` 빌드에서 `/api/lab/play` 404.
- [ ] **Step 5:** 커밋 `feat(lab): B 플레이 클라이언트와 A·B 비교`.

### Task 6: 결과 생성과 납품

- [ ] **Step 1:** `npm run sim:run` 실행 → `var/sim/index.md` 에 덱 28 행(가능 · 불가 이유), 시드 3 × 가능 덱 수의 기록.
- [ ] **Step 2:** 비판 리뷰(도메인 · 결정성/정확성 · 화면 사용성 · 코드 품질) → 고침.
- [ ] **Step 3:** PR 생성(사용자가 병합).
