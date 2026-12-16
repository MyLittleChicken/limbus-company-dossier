import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BASE_SKILL_STATUS_SQL, buildSkillAxis, deriveStatusParent, SKILL_LAYER_UPTIE } from './skill-axis.js';

const AXES = ['COMBUSTION', 'LACERATION', 'CHARGE', 'VIBRATION', 'BULLET'];
const base = [
	{ statusId: 'Laceration', locale: 'en', name: 'Bleed', desc: 'Take damage' },
	{ statusId: 'Laceration', locale: 'ko', name: '출혈', desc: '피해' },
	{ statusId: 'Charge', locale: 'en', name: 'Charge', desc: '-' },
	{ statusId: 'Charge', locale: 'ko', name: '충전', desc: '-' },
	{ statusId: 'Vibration', locale: 'en', name: 'Tremor', desc: '-' },
	{ statusId: 'Vibration', locale: 'ko', name: '진동', desc: '-' },
];

test('특수 상태 — en 「Unique 부모」와 ko 「특수 부모」가 자기 소개 줄에 둘 다 있어야 한다', () => {
	const rows = deriveStatusParent([
		...base,
		// 홍매화 — 둘 다 있다
		{ statusId: 'RedApricotBlossom', locale: 'en', name: 'Red Plum Blossom', desc: '- Unique Bleed\n- Max value: 10' },
		{ statusId: 'RedApricotBlossom', locale: 'ko', name: '홍매화', desc: '- 특수 출혈\n- 최댓값: 10' },
		// 못 — 줄 머리에 「-」 없이 시작
		{ statusId: 'NailPersonality', locale: 'en', name: 'Nails', desc: 'Unique Bleed\nTurn Start: Gain 1 Bleed' },
		{ statusId: 'NailPersonality', locale: 'ko', name: '못', desc: '특수 출혈\n턴 시작 시 출혈 1을 주고' },
		// 진동 - 보존 — 다른 상태(공격자의 특수 충전)를 가리킬 뿐 자기 소개가 아니다
		{ statusId: 'VibrationFocusing', locale: 'en', name: 'Tremor - Conservation', desc: '- On Tremor Burst, take (60 + sum of Charge Potency or Unique Charge on the attacker x 8)%' },
		{ statusId: 'VibrationFocusing', locale: 'ko', name: '진동 - 보존', desc: '- 진동 폭발 시 (60 + 공격자의 충전 위력 또는 특수 충전 x 8)%' },
		// 진동 - 사슬 — 「일반 진동과 같이 적용」이지 특수 진동이라는 말이 없다
		{ statusId: 'VibrationChain', locale: 'en', name: 'Tremor - Chain', desc: '(Interacts the same way as normal Tremor does)' },
		{ statusId: 'VibrationChain', locale: 'ko', name: '진동 - 사슬', desc: '(진동 위력 및 횟수를 증가, 감소시키는 효과를 동일하게 적용받음)' },
		// en 만 있고 ko 가 말하지 않으면 안 센다
		{ statusId: 'OnlyEn', locale: 'en', name: 'X', desc: '- Unique Charge' },
		{ statusId: 'OnlyEn', locale: 'ko', name: 'X', desc: '- 무언가' },
	], AXES);
	assert.deepEqual(rows, [
		{ statusId: 'NailPersonality', axisId: 'LACERATION', evidenceEn: 'Unique Bleed', evidenceKo: '특수 출혈' },
		{ statusId: 'RedApricotBlossom', axisId: 'LACERATION', evidenceEn: 'Unique Bleed', evidenceKo: '특수 출혈' },
	]);
});

test('스킬 층 — 부모 상태는 자기 축, 특수 상태는 부모 축, 나머지는 버린다', () => {
	const rows = buildSkillAxis({
		baseSkillStatus: [
			{ identityId: 'a', statusId: 'Laceration', kind: 'status' },
			// 조건 언급은 키워드 축에서 안 센다
			{ identityId: 'd', statusId: 'Laceration', kind: 'mention' },
			// 자원 축(BULLET)은 소모 언급도 센다
			{ identityId: 'e', statusId: 'Bullet', kind: 'mention' },
			{ identityId: 'b', statusId: 'RedApricotBlossom', kind: 'status' },
			{ identityId: 'b', statusId: 'Paralysis', kind: 'status' },
			{ identityId: 'c', statusId: 'ChargeRougeAlly', kind: 'status' },
		],
		axisIds: AXES,
		resourceAxes: new Set(['BULLET']),
		statusParent: [
			{ statusId: 'RedApricotBlossom', axisId: 'LACERATION', evidenceEn: '', evidenceKo: '' },
			{ statusId: 'ChargeRougeAlly', axisId: 'CHARGE', evidenceEn: '', evidenceKo: '' },
		],
		restrict: [],
		restrictScope: new Set(['COMBUSTION', 'LACERATION', 'CHARGE', 'VIBRATION']),
	});
	assert.deepEqual(rows, [
		{ identityId: 'a', axisId: 'LACERATION', statusIds: ['Laceration'] },
		{ identityId: 'b', axisId: 'LACERATION', statusIds: ['RedApricotBlossom'] },
		{ identityId: 'c', axisId: 'CHARGE', statusIds: ['ChargeRougeAlly'] },
		{ identityId: 'e', axisId: 'BULLET', statusIds: ['Bullet'] },
	]);
});

test('스킬 층 — skill 채널 제한은 걸고, tag 만의 제한은 안 건다', () => {
	const rows = buildSkillAxis({
		baseSkillStatus: [
			// 10109 — 「출혈로만」 both. 무작위 상태 스킬의 화상은 빠진다
			{ identityId: '10109', statusId: 'Laceration', kind: 'status' },
			{ identityId: '10109', statusId: 'Combustion', kind: 'status' },
			// 10104 — SINKING tag 만 제한. 스킬 채널의 진동은 남는다
			{ identityId: '10104', statusId: 'Vibration', kind: 'status' },
			// 제한 사정거리 밖(BULLET)은 제한이 손대지 않는다
			{ identityId: '10109', statusId: 'Bullet', kind: 'status' },
		],
		axisIds: AXES,
		resourceAxes: new Set(['BULLET']),
		statusParent: [],
		restrict: [
			{ identityId: '10109', axisId: 'LACERATION', affects: 'both', sourceId: '1010902' },
			{ identityId: '10104', axisId: 'SINKING', affects: 'tag', sourceId: '10104' },
		],
		restrictScope: new Set(['COMBUSTION', 'LACERATION', 'CHARGE', 'VIBRATION']),
	});
	assert.deepEqual(rows.map((r) => `${r.identityId}:${r.axisId}`), [
		'10104:VIBRATION', '10109:BULLET', '10109:LACERATION',
	]);
});

test('기본 스킬 질의 — copies > 0 · 동기화 4 · 상태 언급 전부(부여 여부는 빌더가 가른다)', () => {
	assert.equal(SKILL_LAYER_UPTIE, 4);
	assert.match(BASE_SKILL_STATUS_SQL, /i\.copies > 0/);
	assert.match(BASE_SKILL_STATUS_SQL, /i\.role = 'attack'/);
	assert.match(BASE_SKILL_STATUS_SQL, /c\.uptie = 4/);
	assert.match(BASE_SKILL_STATUS_SQL, /c\.kind IN \('status', 'mention'\)/);
});
