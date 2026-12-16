import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCoinTokens, buildPlainNameIndex, parseCoinTokens, type ParsedToken } from './tokens.js';

/** 위치·수치만 본다 — 부여 판정은 아래 별도 테스트가 본다 */
const pos = (ts: ParsedToken[]) => ts.map(({ token, ordinal, amount }) => ({ token, ordinal, amount }));
/** 부여 판정만 본다 */
const verb = (ts: ParsedToken[]) => ts.map((t) => `${t.applied ? 'A' : 'm'}:${t.token}${t.plain ? '*' : ''}`);

test('토큰이 없으면 빈 배열이다', () => {
	assert.deepEqual(parseCoinTokens('그냥 문장'), []);
});

test('토큰 하나를 뽑는다', () => {
	assert.deepEqual(pos(parseCoinTokens('[OnSucceedAttack] 무언가')), [
		{ token: 'OnSucceedAttack', ordinal: 0, amount: null },
	]);
});

test('토큰 여러 개를 순서대로 뽑는다', () => {
	assert.deepEqual(pos(parseCoinTokens('[OnSucceedAttack] Inflict 3 [Sinking]')), [
		{ token: 'OnSucceedAttack', ordinal: 0, amount: null },
		{ token: 'Sinking', ordinal: 1, amount: 3 },
	]);
});

test('수치는 토큰 바로 앞에서 찾는다', () => {
	assert.deepEqual(pos(parseCoinTokens('Inflict 1 [Combustion]')), [
		{ token: 'Combustion', ordinal: 0, amount: 1 },
	]);
});

test('토큰 앞에 숫자가 없으면 amount 는 null 이다', () => {
	assert.deepEqual(pos(parseCoinTokens('Gain [Poise]')), [
		{ token: 'Poise', ordinal: 0, amount: null },
	]);
});

test('앞 토큰의 수치가 뒤 토큰으로 새지 않는다', () => {
	assert.deepEqual(pos(parseCoinTokens('Inflict 3 [Sinking] then gain [Haste]')), [
		{ token: 'Sinking', ordinal: 0, amount: 3 },
		{ token: 'Haste', ordinal: 1, amount: null },
	]);
});

test('같은 토큰이 두 번 나오면 둘 다 담는다', () => {
	assert.deepEqual(pos(parseCoinTokens('[Burn] and 2 [Burn]')), [
		{ token: 'Burn', ordinal: 0, amount: null },
		{ token: 'Burn', ordinal: 1, amount: 2 },
	]);
});

test('숫자만 든 대괄호는 토큰이 아니다', () => {
	assert.deepEqual(parseCoinTokens('[3] 무언가'), []);
});

test('공백·밑줄·하이픈이 든 토큰도 받는다', () => {
	assert.deepEqual(pos(parseCoinTokens('[Defense Level Up]')), [
		{ token: 'Defense Level Up', ordinal: 0, amount: null },
	]);
});

test('실제 문자열을 분해한다', () => {
	assert.deepEqual(
		pos(parseCoinTokens('[OnSucceedAttackHead] Inflict 2 [Vibration] Potency')),
		[
			{ token: 'OnSucceedAttackHead', ordinal: 0, amount: null },
			{ token: 'Vibration', ordinal: 1, amount: 2 },
		],
	);
});

// ── 맨 낱말 — 옛 인격 53명의 표기(감사 5.1) ─────────────────────────────

const NAMES = new Map([
	['Bleed', 'Laceration'], ['Burn', 'Combustion'], ['Rupture', 'Burst'],
	['Tremor', 'Vibration'], ['Tremor Burst', 'VibrationExplosion'], ['Charge', 'Charge'],
	['Nails', 'NailPersonality'],
]);

test('맨 낱말 「Inflict 2 Bleed」를 상태로 읽는다', () => {
	const t = parseCoinTokens('[OnSucceedAttackHead] Inflict 2 Bleed', NAMES);
	assert.deepEqual(pos(t), [
		{ token: 'OnSucceedAttackHead', ordinal: 0, amount: null },
		{ token: 'Laceration', ordinal: 1, amount: 2 },
	]);
	assert.deepEqual(verb(t), ['m:OnSucceedAttackHead', 'A:Laceration*']);
});

test('긴 이름이 먼저다 — 「Tremor Burst」는 진동이 아니다', () => {
	const t = parseCoinTokens('[OnSucceedAttack] Trigger Tremor Burst; then, reduce Tremor Count by 1', NAMES);
	assert.deepEqual(verb(t), ['m:OnSucceedAttack', 'm:VibrationExplosion*', 'm:Vibration*']);
});

test('대소문자와 낱말 경계를 지킨다 — 「bleeding」·「Burnout」은 아니다', () => {
	assert.deepEqual(parseCoinTokens('the bleeding Burnout', NAMES), []);
});

test('대괄호 안의 이름은 맨 낱말로 다시 안 잡는다', () => {
	const t = parseCoinTokens('Inflict 2 [Charge] Count', NAMES);
	assert.deepEqual(verb(t), ['A:Charge']);
});

// ── 부여·획득 vs 조건 언급 ─────────────────────────────────────────────

test('조건의 상태는 부여가 아니다 — 같은 문장의 쉼표 뒤 부여는 부여다', () => {
	assert.deepEqual(
		verb(parseCoinTokens('[OnSucceedAttack] If target has 5+ Bleed, inflict 7 Burn', NAMES)),
		['m:OnSucceedAttack', 'm:Laceration*', 'A:Combustion*'],
	);
});

test('「for every」·「equal to」 뒤의 상태는 수식이다', () => {
	assert.deepEqual(verb(parseCoinTokens('Deal +10% damage for every [Burst] on target')), ['m:Burst']);
	assert.deepEqual(
		verb(parseCoinTokens('[OnSucceedAttack] Gain [Breath] equal to [Burst] on target (max 5)')),
		['m:OnSucceedAttack', 'A:Breath', 'm:Burst'],
	);
});

test('소모·감소·발동은 부여가 아니다', () => {
	assert.deepEqual(
		verb(parseCoinTokens('[OnSucceedAttack] Spend 3 Charge Count; Inflict +1 Bleed Count', NAMES)),
		['m:OnSucceedAttack', 'm:Charge*', 'A:Laceration*'],
	);
	assert.deepEqual(
		verb(parseCoinTokens('[OnSucceedAttack] Consume 3 [Charge] Count to inflict 4 [Binding] next turn')),
		['m:OnSucceedAttack', 'm:Charge', 'A:Binding'],
	);
});

test('「and」로 이은 둘째 상태도 부여다', () => {
	assert.deepEqual(
		verb(parseCoinTokens('[OnSucceedAttack] Inflict 2 [Combustion] and +1 [Laceration] Count')),
		['m:OnSucceedAttack', 'A:Combustion', 'A:Laceration'],
	);
});

test('부정된 동사·괄호 안 수식은 부여가 아니다', () => {
	assert.deepEqual(
		verb(parseCoinTokens('If this unit does not inflict [Burst], +5% Damage')),
		['m:Burst'],
	);
	assert.deepEqual(
		verb(parseCoinTokens('Inflict ([Vibration] consumed - 1) [Binding] next turn')),
		['m:Vibration', 'A:Binding'],
	);
});

test('맨 낱말 사전은 코인 어휘로 좁히고, 겹치는 이름은 버린다', () => {
	const idx = buildPlainNameIndex(
		[
			{ statusId: 'Laceration', name: 'Bleed' },
			{ statusId: 'Gaze', name: 'Gaze' }, // 코인 어휘 밖 — 흔한 낱말
			{ statusId: 'ChargeKhaki', name: 'Inertia of Drifting' },
			{ statusId: 'ChargeKhakiAlly', name: 'Inertia of Drifting' }, // 같은 이름 둘 — 고르지 않는다
			{ statusId: 'X', name: 'ab' }, // 너무 짧다
		],
		new Set(['Laceration', 'ChargeKhaki', 'ChargeKhakiAlly', 'X']),
	);
	assert.deepEqual([...idx], [['Bleed', 'Laceration']]);
});

test('buildCoinTokens — 영문만, kind 셋, 맨 낱말 사전은 대괄호 어휘에서', () => {
	const rows = buildCoinTokens({
		coins: [
			// 새 인격: 대괄호 — 이것이 「Bleed」를 코인 어휘에 넣는다
			{ skillId: 'new', uptie: 4, index: 0, locale: 'en', effects: ['[OnSucceedAttack] Inflict 2 [Laceration]'] },
			// 옛 인격: 맨 낱말
			{ skillId: 'old', uptie: 4, index: 0, locale: 'en', effects: ['If target has Bleed, inflict 1 Bleed'] },
			{ skillId: 'old', uptie: 4, index: 0, locale: 'ko', effects: ['출혈 1 부여'] },
		],
		knownStatuses: new Set(['Laceration']),
		statusNamesEn: [{ statusId: 'Laceration', name: 'Bleed' }],
	});
	assert.deepEqual(
		rows.map((r) => `${r.skillId}:${r.ordinal}:${r.kind}:${r.token}:${r.statusId}`),
		[
			'new:0:timing:OnSucceedAttack:null',
			'new:1:status:Laceration:Laceration',
			'old:0:mention:Laceration:Laceration',
			'old:1:status:Laceration:Laceration',
		],
	);
});

test('buildCoinTokens — 스킬 본문은 coinIdx -1 로, 줄마다 따로, 마크업을 지우고 읽는다', () => {
	const rows = buildCoinTokens({
		coins: [],
		bodies: [
			// 10702 처럼 호흡을 본문에서 얻는다. 둘째 줄의 조건 언급은 부여가 아니다
			{ skillId: 's', uptie: 4, locale: 'en', text: '[WhenUse] Gain 3 [Breath]\n<style="highlight">At 10+ [Breath] Count, Skill Power +2</style>' },
			{ skillId: 's', uptie: 4, locale: 'ko', text: '[사용시] 호흡 3 얻음' },
			{ skillId: 'n', uptie: 4, locale: 'en', text: null },
		],
		knownStatuses: new Set(['Breath']),
		statusNamesEn: [],
	});
	assert.deepEqual(
		rows.map((r) => `${r.skillId}:${r.coinIdx}:${r.ordinal}:${r.kind}:${r.token}:${r.amount}`),
		['s:-1:0:timing:WhenUse:null', 's:-1:1:status:Breath:3', 's:-1:2:mention:Breath:null'],
	);
});
