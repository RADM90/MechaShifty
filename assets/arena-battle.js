/* 아레나 전투 시뮬레이션 (Draft) - 양쪽을 프레임마다 함께 돌려 대미지·체력·사망이 서로의 대상 선택과 버스트 체인에 영향을 주게 한다.
   대미지 = (공격력 - 방어력) x 무기 배율 x 차지 배율 x (1 + 크리티컬 기댓값 + 풀 버스트 50%) x 코드 상성 x 버프 (오버킬 포함 기록).
   이 파일은 사격·조준·대미지·버스트 순환을 맡고, 스킬 효과는 arena-func.js 가 게임 정적 데이터 표의 값으로 실행한다. */

import { burstChain, hitPositions, shotStream, WAIT, ruleOf, magazine, chargeCutMs, chargeTicks, slowOf, autoInterval, HORIZON, FULL_BURST_DELAY, START_DELAY,
  RECOVER, FPS, ceilF, secF, reloadSpan, FIRST_BURST_DELAY, NEXT_BURST_DELAY } from './arena-sim.js';
import { setupSkills, shotSetsCharge, trigger, listens, castSkill, burstReadyAt, runTriggers, runTicks, startReloads, expire, clearAll, countShot, markedHit, hitWith, fireLockOn, startStream, shareGroup, hurtCount, showUp, infect } from './arena-func.js';

/* 버스트 지연은 arena-sim.js 상수(30FPS 프레임)를 쓴다. 풀 버스트는 10초. */
/* 챔피언 아레나(400레벨) 엄폐물. 다른 레벨은 호출하는 쪽이 stats.coverBase, stats.coverDef 로 넘긴다. */
export const COVER_BASE = 1500000;
export const COVER_DEF = 24428;

/* 코드 상성 - 키가 값을 이긴다. */
export const BEATS = { Water: 'Fire', Fire: 'Wind', Wind: 'Iron', Iron: 'Electronic', Electronic: 'Water' };
const ELEMENT_BONUS = 0.1;

const lvOf = (rule, skills) => (rule ? rule.values[(skills?.[rule.skill] ?? 10) - 1] ?? 0 : 0);
/* 이번 버스트 순환에서 버스트를 썼는지 ('직전에 버스트 스킬을 사용한') - side.cast 는 풀 버스트가 끝난 다음 프레임에 비워진다 */
export const castThisCycle = sl => sl.side.cast.some(c => c.pos === sl.pos);

/* 보호막 목록 [{ by, skill, hp, until }] - 개인·공용 모두 스킬마다 따로 두고(사용자 확인) 건 순서대로 깎인다. 같은 니케의 같은 스킬이면 갱신한다. */
export const shieldOn = (s, f) => s.hp > 0 && s.until >= f;
export const shieldHp = (list, f, by = null, skill = null) =>
  list.reduce((v, s) => v + (shieldOn(s, f) && (!by || s.by === by) && (!skill || s.skill === skill) ? s.hp : 0), 0);
export function addShield(list, by, skill, hp, until, f) {
  const i = list.findIndex(s => s.by === by && s.skill === skill);
  if (i >= 0 && shieldOn(list[i], f)) {
    list[i].hp = Math.max(list[i].hp, hp);
    list[i].until = Math.max(list[i].until, until);
    return;
  }
  if (i >= 0) list.splice(i, 1);
  list.push({ by, skill, hp, until });
}
/* 분신(디코이)이 남아 있는지 - 유지 시간이 있다 (델타 10초) */
export const decoyOn = (t, f) => t.decoy > 0 && t.decoyUntil >= f;

/* 아레나 큐브의 전투 상시 효과 (configFromRoster 가 cfg 에 넣는다): 방어력·최대 체력·방어력 무시 대미지·관통 대미지 ▲ */
function cubeBuffs(cfg) {
  const out = [];
  const add = (kind, v) => { if (v) out.push({ cube: true, kind, value: v, until: Infinity }); };
  add('def', cfg.cubeDefPct);
  add('maxHp', cfg.cubeHpPct);
  add('ignoreUp', cfg.cubeIgnore);
  add('pierceUp', cfg.cubePierce);
  add('splitUp', cfg.cubeSplit);
  return out;
}

function makeSide(data, input, horizon, opts) {
  const n = input.team.length;
  const slots = input.team.map((s, pos) => {
    if (!s?.rid) return null;
    const d = data.nikkes[s.rid];
    const rule = ruleOf(data, s.rid, s.cfg?.treasure);
    const cfg = { ...(s.cfg || {}), chargeValues: [...(s.cfg?.chargeValues || [])], ammoParts: [...(s.cfg?.ammoParts || [])], coverMotion: opts.coverMotion ?? null };
    const doll = cfg.doll || {};
    const cover = (s.stats.coverBase ?? COVER_BASE) * (opts.coverScale ?? 1) * (1 + (doll.coverHp || 0) / 100)
      + s.stats.hp * (cfg.coverCasterPct || 0) / 100;
    return {
      pos, rid: s.rid, cfg, stats: s.stats, d, rule, doll,
      hp: s.stats.hp * (1 + (cfg.cubeHpPct || 0) / 100), alive: true, deathFrame: null, dealt: 0,
      stunUntil: -1, invulnUntil: -1, tauntUntil: -1, tauntedBy: null, tauntedUntil: -1, undyingUntil: -1,
      stealthUntil: -1, healShareUntil: -1, decoy: 0, decoyUntil: -1, reloadAt: null,
      buffs: cubeBuffs(cfg), hitCount: 0, hitNow: 0, shots: 0, gun: null,
      shields: [], cover, coverMax: cover,
      coverDef: s.stats.coverDef ?? COVER_DEF, hidden: new Uint8Array(horizon + 1),
      /* 소장품·큐브의 받는 대미지 감소는 니케 몸에만 들어간다. */
      reduceBase: (doll.reduce || 0) + (cfg.cubeReduce || 0),
    };
  });
  /* 사격 이벤트는 전투 중에 한 발씩 만든다 (pullShots). 차지 속도·최대 장탄·재장전 속도·펠릿 버프는 사격마다 읽는다. */
  const bucket = Array.from({ length: horizon + 1 }, () => null);
  slots.forEach(sl => {
    if (!sl) return;
    sl.st = { t: 0, ammo: 0 };
    const vals = kind => sl.buffs.filter(b => b.kind === kind && b.until >= sl.st.now).map(b => b.value);
    const sum = kind => vals(kind).reduce((x, y) => x + y, 0);
    const live = {
      charge: () => vals('chargeSpd'),
      /* '차지 시간 N초로 고정' 은 무기 차지 시간과의 차이(초)로 적혀 있다 */
      chargeFix: () => { const v = vals('chargeFix'); return v.length ? secF((sl.d.charge || 0) / FPS + v[v.length - 1]) : null; },
      /* 시전자 기준 차지 속도로 줄어드는 ms 합 */
      chargeCasterMs: () => sum('chargeCasterMs'),
      warm: () => sum('warmUp'),
      pelletFix: () => { const v = vals('pelletFix'); return v.length ? v[v.length - 1] : null; },
      infinite: () => vals('infiniteAmmo').length > 0,
      ammoParts: () => vals('ammoPct'),
      reloadFrames: () => reloadFrames(sl, sl.st.now),
      pellets: () => sum('pellets'),
      ammoFlat: () => sum('ammoFlat'),
      rof: () => sum('rofUp'),
      /* 차지 시간 N초 ▼ (마나 S2): 초 단위로 더한다 */
      chargeTime: () => sum('chargeTime'),
    };
    /* 부활, 강제 재장전, 무기 변경이 끝난 뒤 그 프레임부터 새로 쏜다. keepAmmo 면 남은 탄을 유지한다 */
    sl.newStream = (start, keepAmmo = false) => { Object.assign(sl.st, { t: start, phase: 'shoot', keepAmmo, resumed: start > START_DELAY }); sl.stream = shotStream(data, sl.rid, sl.cfg, sl.pos, input.side, horizon, live, sl.st, start); };
    sl.newStream(START_DELAY);
  });
  slots.forEach(sl => { if (sl) sl.team = slots; });
  const side = {
    data, input, slots, bucket,
    gauge: new Float64Array(horizon + 1),
    cumulative: Array.from({ length: n }, () => new Float64Array(horizon + 1)),
    dealtTrace: Array.from({ length: n }, () => new Float64Array(horizon + 1)),
    hpTrace: Array.from({ length: n }, () => new Float64Array(horizon + 1)),
    sum: 0, full: null, nextStageAt: null, cast: [], bursts: [],
    fbUntil: -1, fullBurst: null, fbStartAt: null, chainBroken: false, deaths: [], events: [], gainNow: new Float64Array(n),
    spentNow: 0, shared: [], pending: [], fbBonus: 0, firstCast: null, stageNow: 0,
  };
  slots.forEach(sl => { if (sl) { sl.side = side; setupSkills(sl); sl.st.landWait = shotSetsCharge(sl); } });
  return side;
}

export const buffSum = (sl, kind, f) => sl.buffs.reduce((v, b) => v + (b.kind === kind && b.until >= f ? b.value : 0), 0);

/* 최대 체력 - 최대 체력 ▲ (%) 와 시전자 기준 최대 체력 ▲ (고정값) 버프를 더한다. */
export const maxHpOf = (sl, f) => sl.stats.hp * (1 + buffSum(sl, 'maxHp', f) / 100) + buffSum(sl, 'maxHpFlat', f);

/* 장탄 base 발 무기의 지금 최대 장탄 (최대 장탄 수 ▲·▼ 옵션, 큐브, 소장품, 버프) */
export const gunMagazine = (sl, base, cfg, f) => magazine(base, {
  ...cfg, ammoParts: [...(cfg.ammoParts || (cfg.ammoPct ? [cfg.ammoPct] : [])), ...sl.buffs.filter(b => b.kind === 'ammoPct' && b.until >= f).map(b => b.value)] })
  + buffSum(sl, 'ammoFlat', f);
export const magazineOf = (sl, f) => (sl.rule.noReload ? Infinity : gunMagazine(sl, sl.d.ammo, sl.cfg, f));
/* 재장전 프레임. 재장전 속도 합이 100% 를 넘으면 1프레임. reloadFix: 재장전 속도 증가 상태로 고정 (다른 재장전 속도 대신 쓴다).
   clip 은 한 번에 채우는 탄의 비율(%)이고 재장전 비율 ▼ (그레이브 방열)가 곱해진다 */
export const reloadFrames = (sl, f, seconds = sl.d.reload, clip = sl.d.clip ?? 100) => {
  const fix = sl.buffs.findLast(b => b.kind === 'reloadFix' && b.until >= f);
  return reloadSpan(seconds, fix ? fix.value : (sl.cfg.reloadPct || 0) + buffSum(sl, 'reloadSpd', f),
    clip * (1 + buffSum(sl, 'reloadRatio', f) / 100), magazineOf(sl, f));
};

/* 최종 공격력 = 기본 공격력 x (1 + 공증 옵션 + 스킬 공격력 ▲ 합) + 고정값.
   atkBase 가 없는 입력(예전 호출)은 stats.atk 에 공증이 이미 곱해진 값으로 본다. */
export function effectiveAtk(sl, f) {
  const s = sl.stats;
  /* atkPerLost: 잃은 체력 1% 당 공격력 N% ▲ (길로틴 S2) */
  const perLost = buffSum(sl, 'atkPerLost', f);
  const pct = buffSum(sl, 'atk', f) + (perLost ? perLost * Math.max(0, 1 - sl.hp / maxHpOf(sl, f)) * 100 : 0);
  if (s.atkBase == null) return Math.max(1, s.atk * (1 + pct / 100) + buffSum(sl, 'atkFlat', f));
  return Math.max(1, s.atkBase * (1 + (s.atkPct || 0) + pct / 100) + buffSum(sl, 'atkFlat', f));
}

/* 최종 방어력. 잃은 체력 1% 당 방어력 N% ▲ (목단 S1) 포함 */
export function effectiveDef(sl, f) {
  const lost = Math.max(0, 1 - sl.hp / maxHpOf(sl, f)) * 100;
  const pct = (sl.doll.def || 0) + buffSum(sl, 'def', f) + buffSum(sl, 'defPerLost', f) * lost;
  return Math.max(0, sl.stats.def * (1 + pct / 100) + buffSum(sl, 'defFlat', f));
}

/* 관통 특화 (무기 자체 또는 스킬 버프). 사격 한 번에 한 번 정해 엄폐 판정과 관통 대미지 ▲ 가 같이 쓴다. */
const piercing = (sl, f) => !!(sl.gun?.own ? sl.gun.pierce : sl.d.pierce) || buffSum(sl, 'pierce', f) > 0;

/* 폭발하는 사격인지 - 바뀐 무기는 폭발 범위가 있을 때만 폭발한다 */
const splashing = sl => (sl.gun?.own ? sl.gun.range > 0 : !!sl.d.splash);

export function critRateOf(att, f, how = {}) {
  /* critFix: 크리티컬 확률 N% 로 고정 (키리 S1) */
  const fix = att.buffs.findLast(b => b.kind === 'critFix' && b.until >= f);
  if (fix) return fix.value / 100;
  return Math.min(1, (att.stats.critRate ?? 0.15) + buffSum(att, 'critRate', f) / 100 + (how.normal ? buffSum(att, 'critRateNormal', f) / 100 : 0));
}

function dealMultiplier(att, tgt, f, side, opts, how) {
  const s = att.stats;
  const rate = critRateOf(att, f, how);
  const hurt = (s.critDamage ?? 0.5) + buffSum(att, 'critDmg', f) / 100;
  /* 크리티컬은 일반 공격, 버스트 스킬 대미지, 발동형 스킬 대미지, 지속 대미지 모두에 적용한다. */
  const crit = rate * hurt;
  const fb = side.fbUntil >= f && !how.noFb ? 0.5 : 0;
  const core = how.core ? 1 + buffSum(att, 'coreUp', f) / 100 : 0;
  /* 엄폐물은 코드가 없고, 니케에게 걸린 받는 대미지 증감도 받지 않는다. */
  /* beatsAlso: '{코드} 코드 적에게 우월 코드 대미지 적용' (라피 : 레드 후드, 슈가 애장품) */
  const beats = !how.cover && (BEATS[att.d.element] === tgt.d.element
    || att.buffs.some(b => b.kind === 'beatsAlso' && b.element === tgt.d.element && b.until >= f));
  /* 우월 코드 계수 = 110% + 우코 옵션 + 우월 코드 대미지 ▲ 버프 */
  const code = beats ? 1 + ELEMENT_BONUS + (s.elementBonus || 0) + buffSum(att, 'beatsUp', f) / 100 : 1;
  /* 공격 대미지 ▲ 묶음: 관통·폭발·순차·방무·지속·버스트(광역/단일) 대미지 ▲ 는 해당 공격에만 더한다. */
  const given = 1 + (buffSum(att, 'dmgUp', f)
    + (how.ignoreDef ? buffSum(att, 'ignoreUp', f) : 0)
    + (how.count ? how.seqUp ?? buffSum(att, 'seqUp', f) : 0)
    + (how.dot ? buffSum(att, 'dotUp', f) : 0)
    + (how.normal && (how.pierce ?? piercing(att, f)) ? buffSum(att, 'pierceUp', f) : 0)
    + (how.splash || (how.normal && splashing(att)) ? buffSum(att, 'splashUp', f) : 0)
    + (how.burstAoe ? buffSum(att, 'burstAoeUp', f) : 0)
    + (how.burstSingle ? buffSum(att, 'burstSingleUp', f) : 0)) / 100;
  /* 분배 대미지 ▲ 는 받는 대미지와 같은 묶음에 더한다 */
  const taken = how.cover ? 1 + (how.split ? buffSum(att, 'splitUp', f) / 100 : 0)
    : Math.max(0, 1 + ((how.split ? buffSum(att, 'splitUp', f) : 0) + buffSum(tgt, 'vuln', f) - buffSum(tgt, 'reduce', f) - tgt.reduceBase
      - tgt.buffs.reduce((v, b) => v + (b.kind === 'reduceFrom' && b.until >= f && b.element === att.d.element ? b.value : 0), 0)) / 100);
  return (1 + crit + fb + core) * code * given * taken * (opts.damageScale ?? 1);
}

/* 회복을 받으면 healedAt 을 남긴다 - '회복 효과 적용 시' (크라운 S2) 발동용 */
export const restore = (t, amount, f = 0, shared = false) => {
  if (!t.alive) return;
  /* 체력 회복 균등 분배 (나유타 S1): 받은 회복을 분배가 걸린 살아 있는 아군이 똑같이 나눠 받는다 */
  if (!shared && t.healShareUntil >= f && t.team) {
    const group = t.team.filter(x => x?.alive && x.healShareUntil >= f);
    if (group.length > 1) {
      for (const m of group) restore(m, amount / group.length, f, true);
      return;
    }
  }
  const max = maxHpOf(t, f), got = amount * (1 + buffSum(t, 'healUp', f) / 100);
  const over = t.hp + got - max;
  t.hp = Math.min(max, t.hp + got);
  /* 인법 IFAK (델타 : 닌자 시프): 유지 시간 동안 받은 회복량을 충전한다 */
  if (t.ifak && t.ifak.until >= f) t.ifak.sum = Math.min(t.ifak.cap, t.ifak.sum + got);
  /* 초과 회복 저장 (앵커 : 이노센트 메이드 등) - 넘친 만큼 보호막으로 */
  if (over > 0 && t.store && t.store.until >= f) {
    const now = shieldHp(t.shields, f, t.store.by, 'store');
    if (now < t.store.cap) addShield(t.shields, t.store.by, 'store', Math.min(t.store.cap, now + over), t.store.until, f);
  }
  if (amount > 0) { t.healedAt = f; t.healedFrom = t.healedBy ?? null; }
  t.healedBy = null;
};

/* 사격 한 발의 번호. 공용 보호막은 피사체 하나라, 폭발 한 번이 여러 니케를 맞혀도 보호막에는 한 번만 들어간다. */
let attackId = null, attackSeq = 0;
let curAttack = null;   // 진단용 공격 기록 (opts.onAttack) - 사격 한 번 동안만 켠다
const newAttack = () => (attackId = ++attackSeq);
const sharedOn = (side, f) => !!side && shieldHp(side.shared, f) > 0;

/* 자신에게 걸린 보호막. store 는 초과 회복 저장(센티)이라 보호막이 아니라 체력처럼 줄어든다 */
const ownShield = (t, f) => t.shields.some(s => s.skill !== 'store' && shieldOn(s, f));
/* 디코이와 보호막은 엄폐물보다 앞에 있어 숨어 있어도 먼저 맞는다 */
const guarded = (t, f, tgtSide) => decoyOn(t, f) || ownShield(t, f) || sharedOn(tgtSide, f);
let shieldUp = 1;   // 보호막에 가하는 대미지 ▲ (지금 공격하는 니케)
function drain(list, left, f) {
  for (const s of list) {
    if (left <= 0) break;
    if (s.skill === 'store' || !shieldOn(s, f)) continue;
    const used = Math.min(s.hp, left * shieldUp);
    s.hp -= used;
    left -= used / shieldUp;
  }
  return left;
}
/* 공격이 디코이·보호막을 맞힌다. 뒤로 넘어가는 대미지와 앞의 물체가 받은 대미지를 돌려준다 (영상 확인).
   block 단일 대상 사격: 맨 앞의 물체 하나가 전부 막고, 깨진 뒤 남은 대미지도 버린다.
   decoy 대상을 지정한 스킬: 디코이만 대신 맞고 보호막은 지나간다.   through 폭발·관통: 앞의 물체를 각각 맞히고 뒤에도 그대로 들어간다. */
function hitGuard(tgt, dmg, f, tgtSide, mode) {
  const through = mode === 'through';
  let left = dmg, taken = 0;
  if (decoyOn(tgt, f)) {
    const used = Math.min(tgt.decoy, dmg);
    tgt.decoy -= used;
    taken += used;
    if (!through) left = 0;
    if (curAttack) curAttack.decoy += used;
  }
  if (left > 0 && ownShield(tgt, f)) {
    /* 보호막 무적(레이블 버스트 '자신이 설치한 보호막 무적') 동안 그 보호막은 줄지 않는다 */
    const locked = tgt.shieldLock?.until >= f && tgt.shields.some(s => s.by === tgt.shieldLock.by && shieldOn(s, f));
    const used = locked ? 0 : left - drain(tgt.shields, left, f);
    taken += used;
    if (!through) left = 0;
    if (curAttack) curAttack.shield += used;
  }
  if (left > 0 && sharedOn(tgtSide, f) && !(through && tgtSide.sharedHitId === attackId)) {
    tgtSide.sharedHitId = attackId;
    const used = left - drain(tgtSide.shared, left, f);
    taken += used;
    if (!through) left = 0;
    if (curAttack) curAttack.shared += used;
  }
  tgt.absorbed = (tgt.absorbed || 0) + taken;
  return [left, taken];
}

/* 체력이 깎인다. 초과 회복 저장분이 먼저 줄고, 불굴이면 1 아래로 내려가지 않는다. */
function wound(tgt, left, f) {
  for (const s of tgt.shields) {
    if (s.skill !== 'store' || !shieldOn(s, f)) continue;
    const used = Math.min(s.hp, left);
    s.hp -= used;
    left -= used;
    tgt.absorbed = (tgt.absorbed || 0) + used;
    if (curAttack) curAttack.shield += used;
  }
  if (curAttack) curAttack.body += left;
  tgt.hp -= left;
  if (tgt.undyingUntil >= f && tgt.hp < 1) tgt.hp = 1;
}

/* 엄폐물 체력을 깎는다. 부서진 프레임을 남겨 같은 프레임의 나머지 대미지도 부서지기 전 기준으로 나눈다 (영상 확인) */
function hurtCover(t, dmg, f) {
  if (t.cover > 0 && t.cover <= dmg) t.coverOutAt = f;
  t.cover = Math.max(0, t.cover - dmg);
}

/* 니케가 받는 대미지. 묶인 아군이 살아 있으면 정해진 몫대로 나눠 받는다 (자칼·아니스 S2 는 균등, 베이는 차등이고 베이의 엄폐물도 받는다) */
function takeDamage(tgt, dmg, f) {
  const s = shareGroup(tgt, f);
  if (s && s.group.length > 1 && s.group.includes(tgt)) {
    const covers = s.covers.filter(([m]) => m.cover > 0 || m.coverOutAt === f);
    const sum = [...s.parts, ...covers].reduce((a, [, w]) => a + w, 0);
    /* 무적인 아군의 몫은 사라진다 - 남은 아군이 더 받지 않는다 (영상 실측) */
    for (const [m, w] of s.parts) if (m.invulnUntil < f) (m === tgt ? wound : woundShared)(m, dmg * w / sum, f);
    for (const [m, w] of covers) hurtCover(m, dmg * w / sum, f);
    return;
  }
  wound(tgt, dmg, f);
}
/* 아군에게서 나눠 받은 몫은 자신의 디코이·보호막이 먼저 받고 넘친 만큼 체력이 깎인다 */
function woundShared(m, dmg, f) {
  let left = dmg;
  if (decoyOn(m, f)) {
    const used = Math.min(m.decoy, left);
    m.decoy -= used;
    left -= used;
  }
  if (left > 0 && m.shieldLock?.until >= f && m.shields.some(s => s.by === m.shieldLock.by && shieldOn(s, f))) left = 0;
  left = drain(m.shields, left, f);
  m.absorbed = (m.absorbed || 0) + dmg - left;
  wound(m, left, f);
}

let reacting = false;   // 반격 처리 중인지 (반격이 다시 반격을 부르지 않게 한다)
export function strike(att, tgt, pct, f, side, foe, opts, how = {}) {
  const immune = tgt.invulnUntil >= f;
  /* 앞의 물체: 사격은 how.front, 스킬은 how.via 로 정한다. '적 전체' 와 연결 효과의 대미지(명중 시 추가 대미지, 홍련 반격, 지속 대미지)는 디코이와 보호막을 지난다 */
  const front = how.front ?? (how.via === 'area' && guarded(tgt, f, foe) ? 'through' : how.via === 'target' && decoyOn(tgt, f) ? 'decoy' : null);
  if (!tgt.alive || (immune && !front)) return 0;
  /* atkIsHp: '최대 체력의 N% 를 공격력으로 환산한' 대미지 (킬로) - 공격력 대신 그 값만 쓴다 */
  const asHp = buffSum(att, 'atkIsHp', f);
  const atk = asHp ? maxHpOf(att, f) * asHp / 100 : effectiveAtk(att, f);
  const def = effectiveDef(tgt, f);
  const base = how.ignoreDef ? atk : Math.max(1, atk - def);
  const dmg = base * pct * dealMultiplier(att, tgt, f, side, opts, how);
  shieldUp = 1 + buffSum(att, 'shieldDmgUp', f) / 100;
  /* 무적인 니케의 엄폐물이 맞듯 앞의 물체는 무적이어도 맞는다. 전투 기록의 준 대미지에는 앞의 물체가 받은 몫도 들어간다 */
  const [left, taken] = front ? hitGuard(tgt, dmg, f, foe, front) : [dmg, 0];
  if (left > 0 && !immune) takeDamage(tgt, left, f);
  shieldUp = 1;
  att.dealt += taken + (immune ? 0 : left);
  if (immune) return 0;
  /* 사망 원인 기록: 마지막으로 때린 니케와 공격 종류 */
  tgt.lastHit = { rid: att.rid, by: att, src: how.src || (how.dot ? 'dot' : 'skill'), f };
  if (att.bomb && !how.bomb) { const r = curAttack; curAttack = null; bombAdd(att, dmg, f, side, foe, opts); curAttack = r; }
  if (tgt.stigmaRef && !how.stigma && tgt.stigmaRef.until >= f) tgt.stigmaRef.sum += dmg;
  const steal = buffSum(att, 'lifesteal', f);
  if (steal) { att.healedBy = att; restore(att, (dmg * steal) / 100, f); }
  opts.onHit?.({ f, att, tgt, dmg, how });
  /* 피격 횟수: 사격은 fireShot 이 명중 수로 세고, 스킬 대미지는 여기서 센다. 반격 처리 중에 맞은 것은 세지 않는다 */
  if (!how.dot && tgt.stealthUntil >= f) showUp(tgt, f);
  if (!how.dot && !reacting) { tgt.strikes += 1; tgt.hurtBy = att; if (how.src !== 'shot') tgt.skillHits += 1; }
  return dmg;
}

/* 누적 폭발 (트로니 T.Rony 봄버): 시전자가 주는 대미지의 일부를 쌓고, 시전자 공격력 x cap% 에 닿으면 대상과 양옆 적에게 분배 대미지 후 해제 */
function bombAdd(att, dmg, f, side, foe, opts) {
  const b = att.bomb;
  if (!b.t.alive || b.until < f) { att.bomb = null; return; }
  b.sum += dmg * Math.max(0, 1 + buffSum(att, 'bombUp', f) / 100);
  if (b.sum < effectiveAtk(att, f) * b.cap / 100) return;
  att.bomb = null;
  const near = foe.slots.filter(x => x?.alive && Math.abs(x.pos - b.t.pos) <= blastCells(b.range) - 1);
  for (const x of near) strike(att, x, b.cap / 100 / near.length, f, side, foe, opts, { split: true, bomb: true, src: 'bomb' });
}

/* 공격 한 번으로 여럿을 맞히는 스킬 (공용 보호막은 한 번만 맞는다) */
export function oneAttack(fn) { newAttack(); fn(); attackId = null; }

/* 스킬 대미지 한 번. follow: 사격의 '명중 시 대상에게' 대미지는 그 사격이 맞은 곳을 따라간다 - 엄폐물에 막혔으면 엄폐물에만, 엄폐물과 몸을 함께 맞혔으면 둘 다 */
export function skillHit(caster, t, pct, f, side, foe, opts, how, follow = false) {
  const onCover = follow && t.coverHitBy === caster && t.coverHitF === f;
  if (!(onCover && t.coverBlocked)) strike(caster, t, pct, f, side, foe, opts, how);
  if (onCover && t.cover > 0) hitCover(caster, t, pct, f, side, opts, how);
}

/* 타겟팅 규칙의 출처는 분석 프로젝트 Arena-Lab 의 docs/ARENA_TARGETING.md 에 정리했다 (레포 밖). */
const wantedOf = (att, foe) => (att.wanted ??= hitPositions(foe.data, att.rid, att.cfg));
/* P5 부터 쏘는 무기(SR, 바뀐 무기 포함)는 P5 > P4 > ... 순서, 나머지는 P1 > P2 > ... */
const fromRight = (att, foe) => (att.gun?.own ? att.gun.w.aim === 'ReverseSlotOrder' : wantedOf(att, foe)[0] >= 3);

/* 도발·주목 중 누구를 쏘나 (없으면 null). 마지막에 받은 것이 이긴다.
   주목이 둘 이상 켜져 있으면 켜진 순서와 상관없이 평타 기본 순서 - P5 부터 쏘는 무기는 오른쪽, 나머지는 왼쪽. */
export function tauntTarget(att, foe, f) {
  const own = att.tauntedBy?.alive && att.tauntedUntil >= f ? att.tauntedBy : null;
  const focus = foe.slots.filter(x => x?.alive && x.tauntUntil >= f);
  const glob = focus.length ? (fromRight(att, foe) ? focus.at(-1) : focus[0]) : null;
  if (own && glob) return att.tauntedAt >= Math.max(...focus.map(x => x.tauntFrom ?? -1)) ? own : glob;
  return own || glob;
}

/* 폭발 반경이 덮는 칸 수 (맞은 칸 포함 한쪽으로): 500 2칸, 750 3칸, 1000 4칸, 1500 5칸 */
export const blastCells = range => (range >= 1250 ? 5 : range >= 1000 ? 4 : range >= 750 ? 3 : range >= 500 ? 2 : 1);

/* 폭발·넓은 폭 무기가 primary 를 맞힐 때 함께 맞는 니케 (primary 가 맨 앞).
   폭발 범위 N% ▲ 는 무기의 폭발 범위에 곱하고, 바뀐 무기는 그 무기의 폭발 범위를 쓴다 (없으면 조준 대상 하나).
   RL 은 primary 를 가운데로 반경 (기본 맞는 칸 수 - 1) - P1 을 쏘면 P1·P2, 도발로 P2 를 쏘면 P1·P2·P3 (NIKKE DECK).
   그 밖의 여러 칸 무기(홍련 : 신살 넓은 폭)는 기본 칸 모양을 primary 에서부터 그대로 옮긴다. */
function spreadFrom(att, foe, primary, f) {
  const m = att.gun?.own ? att.gun : null;
  const wanted = m ? [0] : wantedOf(att, foe);
  const blast = m ? m.range : att.d.weapon === 'RL' ? att.d.range || 0 : 0;
  const up = blast ? buffSum(att, 'rangeUp', f) : 0;
  const cells = blast && (m || up > 0) ? Math.max(wanted.length, blastCells(blast * (1 + up / 100))) : wanted.length;
  if (cells < 2) return [primary];
  const alive = foe.slots.filter(x => x?.alive);
  const near = m || att.d.weapon === 'RL'
    ? alive.filter(x => Math.abs(x.pos - primary.pos) <= cells - 1)
    : wanted.map(p => foe.slots[primary.pos + p - wanted[0]]).filter(x => x?.alive);
  return [primary, ...near.filter(x => x !== primary).sort((a, b) => Math.abs(a.pos - primary.pos) - Math.abs(b.pos - primary.pos))];
}

/* 평타 조준. 대상이 죽거나, 쏘는 쪽이 재장전하거나, 도발이 끝나면 기본 순서에서 엄폐하지 않은 첫 니케를 다시 고른다.
   재장전하거나 기절한 대상은 바꾸지 않고 그 엄폐물을 계속 쏜다 (영상 확인). */
function aimOf(att, foe, f) {
  const order = (fromRight(att, foe) ? [4, 3, 2, 1, 0] : [0, 1, 2, 3, 4]).map(p => foe.slots[p]);
  const visibleAt = (g, skip) => order.find(x => x?.alive && x !== skip && x.stealthUntil < g && !x.hidden[g]);
  /* 진단용 opts.retargetDelay: 대상이 숨은 뒤 이 프레임 수가 지나면 대상을 바꾼다 (기본은 바꾸지 않음) */
  const delay = foe.opts?.retargetDelay ?? Infinity;
  const lock = foe.opts?.chargeLock && att.d.charge > 0 && (foe.opts.chargeLock !== 'SR' || att.d.weapon === 'SR');
  if (!att.aim?.alive || att.aimReset || att.aim.stealthUntil >= f) {
    att.aim = (lock && visibleAt(Math.max(0, f - att.d.charge))) || visibleAt(f) || order.find(x => x?.alive && x.stealthUntil < f) || order.find(x => x?.alive);
    att.aimReset = false;
    att.aimHid = null;
  } else if (!lock) {
    /* 진단용 opts.chargeLock ('all' | 'SR'): 차지 무기는 차지 시작 때 고른 대상을 재장전·사망 전까지 유지한다 (숨으면 엄폐물에 맞는다) */
    for (let g = (att.aimAt ?? f) + 1; g <= f; g++) {
      if (!att.aim.hidden[g]) { att.aimHid = null; continue; }
      att.aimHid ??= g;
      if (g - att.aimHid < delay) continue;
      const next = visibleAt(g, att.aim);
      if (next) { att.aim = next; att.aimHid = null; }
    }
  }
  att.aimAt = f;
  return att.aim;
}

/* 평타 대상 (맨 앞이 조준 대상). 도발·주목을 먼저 따르고, 폭발·넓은 폭 무기는 조준 대상 주변까지 맞힌다. */
function resolveTargets(att, foe, f) {
  const alive = foe.slots.filter(x => x?.alive);
  if (!alive.length) return [];
  /* 조준 범위 내 적 전체 동시 조준 (모더니아 섬멸 모드) */
  if (att.gun?.allTargets) return alive;
  const taunter = tauntTarget(att, foe, f);
  if (taunter) {
    att.aimReset = true;   // 도발이 끝나면 처음부터 다시 고른다
    return spreadFrom(att, foe, taunter, f);
  }
  /* 무기 교체(버스트로 무기가 바뀔 때·돌아올 때)와 자신의 기절이 풀린 뒤에도 처음부터 다시 고른다 (아카라이브 65307271) */
  const mode = att.gun;
  if (att.aimMode !== undefined && att.aimMode !== mode) att.aimReset = true;
  att.aimMode = mode;
  if (att.stunUntil >= (att.aimAt ?? Infinity)) att.aimReset = true;
  return spreadFrom(att, foe, aimOf(att, foe, f), f);
}
/* 지금 조준 중인 적 (스킬의 '조준 대상에게') */
export const aimNow = (sl, f) => resolveTargets(sl, sl.side.foe, f)[0] || null;

/* 지금 차지 속도 합 (%) = 옵션·큐브 + 버프 */
const chargeSpeedSum = (sl, f) => (sl.cfg.chargeValues || []).reduce((x, y) => x + y, 0) + buffSum(sl, 'chargeSpd', f);

/* 사격 한 발의 대미지 배율. m: 바뀐 무기 (없으면 원래 무기) */
function shotPercent(att, f, m) {
  const d = att.d;
  /* overCharge: 차지 속도 합이 100% 를 넘은 몫의 N% 만큼 차지 대미지 ▲ (레드 후드 S1) */
  const over = buffSum(att, 'overCharge', f) * Math.max(0, chargeSpeedSum(att, f) - 100) / 10000;
  const up = buffSum(att, 'chargeUp', f) / 100 + (att.stats.chargeBonus || 0) + (att.cfg.cubeChargeDmg || 0) / 100 + over;
  /* RL·SR 소장품은 기본 차지 배율에 곱한다 (nikke.gg 대미지 공식). 엄폐물 BLOCK 숫자로 확인했다.
     스킬의 '차지 대미지 N% 배율 ▲' (헬름 애장품 버스트) 도 같은 묶음에 더한다. */
  const mul = 1 + ((att.doll.chargeMul || 0) + buffSum(att, 'chargeMul', f)) / 100;
  /* 소장품의 일반 공격 배율은 무기 변경 중에는 들어가지 않는다. tick: 광선의 첫 타격 뒤 대미지 (라플라스) */
  if (m) return (m.tick != null && m.count > 0 ? m.tick : m.pct) / 100 * (m.fullCharge > 100 ? (m.fullCharge / 100) * mul + up : 1);
  /* CDN 의 샷건 대미지는 펠릿 합계라 펠릿 수를 곱하지 않는다. 연장 무기만 총구 수를 곱한다. */
  const charge = d.charge > 0 ? (d.fullCharge / 100) * mul + up : 1;
  return (d.damage / 100) * (1 + ((att.doll.normalMul || 0) + buffSum(att, 'normalMul', f)) / 100) * d.muzzle * charge;
}

/* 주는 회복량 ▲ (힐링 큐브) */
export const healGiven = (sl, f) => 1 + ((sl.cfg.cubeHealGiven || 0) + buffSum(sl, 'healGiven', f)) / 100;

/* 은신('1인 공격 대상에서 제외')한 적은 평타의 조준과 능력치 기준 대상 선택에서 빠진다. 무작위 대상·적 전체 공격은 은신한 적도 맞힌다 (사용자 확인). */
export const pickable = (list, f) => {
  const seen = list.filter(x => x.stealthUntil < f);
  return seen.length ? seen : list;
};

const isHidden = (t, f) => t.hidden[f] === 1 || t.stunUntil >= f;

function hitCover(sl, t, pct, f, side, opts, how = {}) {
  /* coverDef 버프: 엄폐물 방어력 N% ▲ (솔져 O.W. S2) */
  const base = Math.max(1, effectiveAtk(sl, f) - (how.ignoreDef ? 0 : t.coverDef * (1 + buffSum(t, 'coverDef', f) / 100)));
  t.coverHitBy = sl; t.coverHitF = f;
  const dmg = base * pct * dealMultiplier(sl, t, f, side, opts, { cover: true, ignoreDef: !!how.ignoreDef });
  hurtCover(t, dmg, f);
  if (curAttack) curAttack.cover += dmg;
  opts.onCover?.({ f, att: sl, tgt: t, dmg });
  if (listens(t, 'OnCoverHurtRatio')) trigger(t, { OnCoverHurtRatio: 1 }, { f, targets: [sl], depth: 1 });
  /* 영상 기록과 맞추면 엄폐물에 막힌 평타도 그 니케의 대미지 기록에는 들어간다. */
  if (opts.coverCounts ?? true) sl.dealt += dmg;
}

/* 평타가 엄폐물에 막혔으면 true. 숨어 있을 때 일반 탄은 엄폐물만, 관통은 엄폐물과 몸을 함께 맞힌다.
   런쳐 폭발은 숨었는지와 상관없이 엄폐물과 몸을 각각 맞힌다 (nikke.gg 아레나 메커니즘). */
function coverTakes(sl, t, pct, f, side, opts, pierce = piercing(sl, f)) {
  if (t.cover <= 0) return false;   // 무적인 니케의 엄폐물도 맞는다 (영상 확인)
  if (splashing(sl)) {
    hitCover(sl, t, pct, f, side, opts);
    return false;
  }
  if (!isHidden(t, f)) {
    /* 진단용 opts.exposedCover = {q, block}: 숨지 않은 대상에게 쏜 일반 탄의 q 몫이 엄폐물에도 맞는다 (block: 그만큼 몸 대미지에서 뺀다) */
    /* pierceCover: 관통탄이 숨지 않은 대상의 몸과 엄폐물을 함께 맞힌다 (레드 후드, 영상 확인). opts.pierceCover 는 모든 관통탄에 켜는 진단용 */
    if (pierce && (sl.d.pierceCover || opts.pierceCover)) { hitCover(sl, t, pct, f, side, opts); return false; }
    const ex = opts.exposedCover;
    if (!ex?.q) return false;
    hitCover(sl, t, pct * ex.q, f, side, opts);
    return ex.block ? 1 - ex.q : false;
  }
  hitCover(sl, t, pct, f, side, opts);
  return !pierce;
}

/* 사격 한 번. e: 원래 무기의 사격 이벤트 (null 이면 바뀐 무기의 사격) */
function fireShot(sl, e, side, foe, f, opts, gain = 0) {
  /* 무기가 바뀌기 전에 쏜 발사체는 원래 무기 값으로 계산한다 */
  const m = e && sl.mode?.own ? null : sl.mode;
  sl.gun = m;
  const targets = resolveTargets(sl, foe, f);
  const full = e?.streamPct ? false : m?.own ? m.fullCharge > 100 : sl.d.charge > 0;
  if (e?.streamFirst) startStream(sl, f);
  /* '풀 차지 시' 는 차지가 다 찬 순간이라 그 사격 대미지보다 먼저 건다 */
  if (full) { sl.fullNow = f; trigger(sl, { OnFullCharge: 1 }, { f, targets }); sl.gun = m; }
  const pct = (e?.streamPct ?? shotPercent(sl, f, m)) * (e?.pelletMul || 1);
  const units = e ? e.units : m.units;
  const count = sl.d.weapon === 'RL' || !e ? 1 : e.units;
  /* '풀 차지 시' 관통 버프(스노우 화이트 : 헤비암즈 S2)까지 들어간 뒤 정한다 */
  const pierce = piercing(sl, f);
  const crit = critRateOf(sl, f, { normal: true });
  /* 게이지는 맞은 수만큼 차지만 대미지 칸 수는 따로 정할 수 있다 (홍련 : 신살은 맞힌 엄폐물까지 게이지에 든다). */
  newAttack();
  /* 진단용 opts.onAttack: 사격 한 번의 입력과 결과(엄폐물·분신·보호막·몸 대미지, 게이지)를 같은 공격 번호로 묶는다 */
  const rec = opts.onAttack ? { id: attackId, f, att: sl, pos: sl.pos, rid: sl.rid, weapon: m?.own ? m.weapon : sl.d.weapon, aim: wantedOf(sl, foe),
    targets: targets.map(t => t.pos), blocked: [], bullets: e ? e.bullets || 0 : 1, units, pierce, pct,
    critRate: crit, cover: 0, decoy: 0, shield: 0, shared: 0, body: 0, gauge: gain } : null;
  curAttack = rec;
  const reach = sl.rule.damageTargets ? sl.rule.damageTargets[m ? 1 : 0] : targets.length;
  /* 디코이는 따로 맞는 오브젝트라 하나 더 센다 */
  const subjects = targets.length + targets.filter(t => decoyOn(t, f)).length;
  const base = wantedOf(sl, foe).length;
  const gun = m?.own ? m : sl.d;
  const blast = gun.weapon === 'RL' && gun.range > 50 && units > 0 && !e?.streamPct && !(e && sl.rule.pattern);
  const perHit = (e ? e.gain / units : m.rate * (1 + (sl.cfg.gaugePct || 0) / 100)) + buffSum(sl, 'gaugeFlat', f);
  let hits = e ? units : m.units * (m.weapon === 'RL' ? subjects * 2 : 1);
  if (blast) {
    /* 폭발 히트 수는 맞은 인원에 비례하고, 보호막 하나마다 1히트를 더한다(추가 대미지 히트 없음). 공용 보호막은 팀 전체에 하나다. */
    const shell = e ? sl.d.muzzle || 1 : m.units;
    const barriers = targets.filter(t => ownShield(t, f)).length + (targets.length && sharedOn(foe, f) ? 1 : 0);
    hits += (e && units >= base ? Math.floor(units / base) * (subjects - base) : 0) + barriers * shell;
  }
  const more = perHit * (hits - (e ? units : 0)) || 0;
  side.gainNow[sl.pos] += more;
  if (rec) rec.gauge += more;
  const noDef = buffSum(sl, 'ignoreDefNormal', f) > 0;
  const echo = full ? buffSum(sl, 'echo', f) : 0;
  targets.forEach((t, i) => {
    t.hitCount += count;
    if (i >= reach) { t.hitNow += count; return; }
    const front = guarded(t, f, foe) ? (pierce || splashing(sl) ? 'through' : 'block') : null;
    if (front === 'block') { t.guardBy = sl; t.guardF = f; }
    const ct = front === 'block' ? false : coverTakes(sl, t, pct, f, side, opts, pierce);
    t.coverBlocked = ct === true;
    if (ct === true) { rec?.blocked.push(t.pos); return; }
    /* 엄폐물만 맞은 사격은 피격 횟수(홍련·자칼 반격 게이지)에 넣지 않는다 */
    t.hitNow += count;
    const dmg = strike(sl, t, typeof ct === 'number' ? pct * ct : pct, f, side, foe, opts, { normal: true, src: 'shot', pierce, ignoreDef: noDef, front });
    /* 풀 차지 공격이 준 대미지의 N% 고정 대미지 (에밀리아 S2) */
    if (echo && dmg && t.alive && front !== 'block') { takeDamage(t, dmg * echo / 100, f); sl.dealt += dmg * echo / 100; }
  });
  attackId = null;
  curAttack = null;
  if (rec) opts.onAttack(rec);
  sl.gun = sl.mode;
  sl.shots += 1;
  if (m) m.count += 1;
  if (e?.last) sl.aimReset = true;   // 재장전하면 다음 사격 때 대상을 처음부터 다시 고른다
  if (full) fireLockOn(sl, f);
  /* 이 사격의 대미지 뒤에 터지는 발동 */
  const n = targets.length, names = { OnUseAmmo: 1, OnShotRatio: 1, OnHitNum: 1, OnHitNumExceptCore: 1, OnPelletHitNum: units * n, OnCriticalHitNum: n * crit, OnPelletCriticalHitNum: units * n * crit,
    OnHitNumberOver: n, OnPelletHitPerShot: units };
  if (full) Object.assign(names, { OnFullChargeShot: 1, OnFullChargeHit: 1, OnFullChargeShotNum: 1, OnFullChargeHitNum: 1, OnFullChargeBonusRangeHitNum: 1, OnFullChargeNum: 1 });
  if (e?.last || (!e && m.shotsLeft == null && m.ammo - 1 <= 0)) Object.assign(names, { OnLastShotHit: 1, OnLastAmmoUse: 1 });
  sl.afterShot = true;
  if (m?.ah) hitWith(sl, m, targets, f);   // 바뀐 무기의 '명중 시 대상에게' 효과
  trigger(sl, names, { f, targets, hit: true });
  for (const t of targets) if (t.hitMarks.length) markedHit(sl, t, f);
  sl.afterShot = false;
  countShot(sl, f);
  if (e?.streamLast) trigger(sl, { OnReturnDefaultWeapon: 1 }, { f, targets });
}

/* ── 바뀐 무기의 사격 ───────────────────────────── */
/* 차지 프레임. 차지 속도(옵션·큐브·버프)·차지 시간 ▼·시전자 기준 차지 속도를 일반 사격과 같이 받는다. */
function gunCharge(sl, m, f) {
  const on = kind => sl.buffs.filter(b => b.kind === kind && b.until >= f).map(b => b.value);
  const fix = on('chargeFix');
  if (fix.length) return Math.max(1, secF(m.chargeMs / 1000 + fix[fix.length - 1]));
  const all = [...(sl.cfg.chargeValues || []), ...on('chargeSpd')];
  return chargeTicks(Math.max(0, (m.chargeMs - chargeCutMs(all, m.chargeMs)) * (1 + slowOf(all) / 100)
    + buffSum(sl, 'chargeTime', f) * 1000 - buffSum(sl, 'chargeCasterMs', f)));
}
/* 이번 사격에서 다음 사격까지의 간격. first: 무기가 바뀐 순간부터 첫 사격까지 */
function gunGap(sl, m, f, first = false) {
  if (first && m.first != null) return m.first;
  if (m.chargeMs > 0) {
    if (first) return gunCharge(sl, m, f);
    /* 누르고 있으면 이어서 차지하는 무기(DOWNCharge)는 사격 뒤 대기가 없고 발사 속도보다 빨리 쏘지 못한다 (레드 후드 영상 간격 19f = 10 엔진 프레임) */
    return m.w.input === 'DOWNCharge' ? Math.max(gunCharge(sl, m, f), autoInterval(m.rpm)) : gunCharge(sl, m, f) + RECOVER;
  }
  if (m.warm) {
    if (!first) m.warm.now = Math.min(m.w.rof[1], m.warm.now + m.warm.step * Math.max(0, 1 + buffSum(sl, 'warmUp', f) / 100));
    return Math.max(1, ceilF(FPS * 60 / m.warm.now));
  }
  return Math.max(1, ceilF(autoInterval(m.rpm) / (1 + buffSum(sl, 'rofUp', f) / 100)));
}
export function endMode(sl, f) {
  const m = sl.mode;
  sl.mode = sl.gun = null;
  if (m.own) sl.newStream(f, true);
  trigger(sl, { OnReturnDefaultWeapon: 1 }, { f, targets: [] });
}
function runGuns(side, foe, f, opts) {
  for (const sl of side.slots) {
    const m = sl?.mode;
    if (!m || !sl.alive) continue;
    if (m.until < f) { endMode(sl, f); continue; }
    if (!m.own) continue;
    m.next ??= m.at + gunGap(sl, m, f, true);
    if (sl.stunUntil >= f || f < m.next) continue;
    side.spentNow += 1;
    fireShot(sl, null, side, foe, f, opts);
    if (sl.mode !== m) continue;   // 이 사격으로 무기가 다시 바뀌었다
    if (m.shotsLeft != null && --m.shotsLeft <= 0) { endMode(sl, f); continue; }
    let wait = 0;
    if (!(buffSum(sl, 'infiniteAmmo', f) > 0)) m.ammo -= 1;
    if (m.ammo <= 0) {
      /* 재장전 시간이 없는 무기는 탄을 다 쓰면 끝난다 (E.H. 사제 탄창, 벨벳 탄환 주머니) */
      if (!m.reload) { endMode(sl, f); continue; }
      wait = reloadFrames(sl, f, m.reload, 100);
      sl.reloadAt = f + wait;
      m.ammoMax = gunMagazine(sl, m.w.ammo, { ...sl.cfg, ammoMax: null }, f);
      m.ammo = m.ammoMax;
      if (m.warm) m.warm.now = m.w.rof[0];
    }
    m.next = f + wait + gunGap(sl, m, f);
  }
}

/* 스킬 표 밖의 시간 처리: 큐브 효과, 회복량 충전(델타 : 닌자 시프), 낙인 만료(도로시) */
function runTimers(side, foe, f) {
  for (const sl of side.slots) {
    if (!sl) continue;
    /* 어시스터 큐브: 체력 20% 이하가 되면 최대 체력 ▲ 20초, 늘어난 만큼 현재 체력도 는다 (전투 중 1회로 가정) */
    if (sl.alive && sl.cfg.cubeLowHp && !sl.lowHpCube && sl.hp / maxHpOf(sl, f) <= 0.2) {
      const before = maxHpOf(sl, f);
      sl.buffs.push({ cube: true, kind: 'maxHp', value: sl.cfg.cubeLowHp, until: f + 20 * FPS });
      sl.hp += maxHpOf(sl, f) - before;
      sl.lowHpCube = true;
    }
    /* 베젤 큐브: 풀 버스트 시작마다 시전자 기준 최대 체력만 ▲ (현재 체력은 그대로), 최대 3중첩 */
    if (sl.alive && sl.cfg.cubeMaxOnly && side.fullBurst === f && (sl.cubeStacks || 0) < 3) {
      sl.cubeStacks = (sl.cubeStacks || 0) + 1;
      sl.buffs.push({ cube: true, kind: 'maxHpFlat', value: sl.stats.hp * sl.cfg.cubeMaxOnly / 100, until: Infinity });
    }
    /* 인법 IFAK 만료: 충전량만큼 아군 전체 회복 */
    if (sl.alive && sl.ifak && sl.ifak.until <= f) {
      for (const x of side.slots) if (x?.alive && sl.ifak.sum > 0) restore(x, sl.ifak.sum, f);
      sl.ifak = null;
    }
    /* 낙인 만료 (도로시): 대상이 받은 대미지 누적량(시전자 공격력 x cap% 까지)을 적 전체에 분배 */
    if (sl.stigma && sl.stigma.until < f) {
      const o = sl.stigma;
      sl.stigma = null;
      o.t.stigmaRef = null;
      const amt = Math.min(o.sum, effectiveAtk(sl, f) * o.cap / 100);
      const live = foe.slots.filter(x => x?.alive && x.invulnUntil < f);
      for (const x of live) { takeDamage(x, amt / live.length, f); x.lastHit = { rid: sl.rid, by: sl, src: 'stigma', f }; }
      if (live.length) sl.dealt += amt;
    }
  }
}

function applyBurst(caster, side, f, stage) {
  caster.castAt = caster.burstAt = f;
  caster.burstCut = 0;
  side.firstCast ??= side.cast;
  side.stageNow = stage;
  /* 3버스트 니케의 버스트 '추가 대미지'는 풀 버스트 시작 버프를 받은 뒤 계산한다 (nikke-calc timeline.py _pending_burst_dmg, 유저 확인). */
  castSkill(caster, caster.burstKey, 'burst', { f, targets: [], defer: caster.d.step === 3 && stage === 3 });
  side.stageNow = 0;
  for (const sl of side.slots) if (sl?.alive) trigger(sl, { OnUseBurstSkill: 1, OnBurstSkillUseNum: 1 }, { f, targets: [caster] });
}
const enterStage = (side, stage, f) => { for (const sl of side.slots) if (sl?.alive) trigger(sl, { OnEnterBurstStep: stage }, { f, targets: [] }); };

function stepBursts(side, f, data) {
  /* 풀 버스트가 끝나면 게이지를 비우고 다음 순환을 시작한다. 결과의 full·fullBurst 는 첫 순환 값으로 남긴다. */
  if (side.fullBurst != null && side.full != null && side.fbUntil === f - 1) {
    side.fullFirst ??= side.full;
    side.fullBurstFirst ??= side.fullBurst;
    side.full = null;
    side.sum = 0;
    side.cast = [];
    side.reuseOff = true;   // 레드 후드 재사용 시간 초기화는 전투 중 1회
  }
  /* 3버스트를 쓰고 FULL_BURST_DELAY 뒤에 풀 버스트가 시작된다 */
  if (side.fbStartAt === f) {
    side.fbStartAt = null;
    side.fullBurst = f;
    /* 풀 버스트 길이는 마지막 단계를 쓴 니케가 정한다 (표 BurstDuration, 기본 10초) */
    side.fbUntil = f + Math.ceil((data.skills?.nikkes[side.bursts.at(-1).rid]?.full ?? 1000) * FPS / 100) + (side.fbBonus || 0);
    side.fbBonus = 0;
  }
  if (side.nextStageAt !== f) return;
  const castPos = new Set(side.cast.map(s => s.pos));
  /* 버스트 재사용 시간이 남은 니케는 이번 순환에서 뺀다 */
  const cooling = pos => !castPos.has(pos) && side.slots[pos] && burstReadyAt(side.slots[pos], f) > f;
  const gone = pos => !side.slots[pos]?.alive && !castPos.has(pos);
  /* 단계마다 그 차례에 쓸 수 있는 니케를 고른다. 뒤 단계 후보가 쓰러져 있어도 앞 단계는 쓴다 (partial). */
  const chain = burstChain(data, side.input.team, pos => gone(pos) || cooling(pos), side.reuseOff, true);
  let next = chain?.[side.cast.length];
  if (!next) {
    /* 재사용 시간만 기다리면 이어지는 체인은 기다린다 */
    if (burstChain(data, side.input.team, gone, side.reuseOff, true)?.[side.cast.length]) {
      side.nextStageAt = f + 1;
      return;
    }
    side.chainBroken = true;
    side.nextStageAt = null;
    return;
  }
  /* 차례인 니케가 기절 중이면 같은 단계의 다른 니케가 쓴다. 쓸 수 있는 니케가 없으면 기절이 풀릴 때까지 기다린다. */
  if (side.slots[next.pos].stunUntil >= f) {
    const stunned = pos => !castPos.has(pos) && side.slots[pos]?.stunUntil >= f;
    const alt = burstChain(data, side.input.team,
      pos => gone(pos) || cooling(pos) || stunned(pos), side.reuseOff, true)?.[side.cast.length];
    if (!alt) {
      side.nextStageAt = f + 1;
      return;
    }
    next = alt;
  }
  const caster = side.slots[next.pos];
  side.cast.push({ pos: next.pos });
  side.bursts.push({ f, rid: next.rid, pos: next.pos, stage: side.cast.length });
  applyBurst(caster, side, f, next.step === 0 ? Math.min(side.cast.length, 3) : next.step);
  /* 버스트 N단계 진입 시: 1단계는 게이지가 가득 찬 순간(runTimers), 2단계는 B1 직후.
     3단계는 B2 직후. */
  if (side.cast.length === 1) enterStage(side, 2, f);
  if (side.cast.length === 2) enterStage(side, 3, f);
  /* 3단계까지 이어진 체인만 풀 버스트로 간다. 다음 단계 후보가 지금 없으면 그 차례에 다시 확인한다. */
  if (side.cast.length === chain.length && !chain.partial) {
    side.fbStartAt = f + FULL_BURST_DELAY;
    side.nextStageAt = null;
  } else {
    side.nextStageAt = f + NEXT_BURST_DELAY;
  }
}

/* 결정 프레임이 된 니케의 사격 이벤트를 뽑아 프레임 칸에 넣는다. */
function pullShots(side, f) {
  const horizon = side.bucket.length - 1;
  for (const sl of side.slots) {
    if (!sl?.stream || !sl.alive) continue;
    sl.st.now = f;
    while (sl.st.t <= f) {
      const r = sl.stream.next();
      if (r.done) { sl.st.t = Infinity; break; }
      const e = r.value;
      if (e === WAIT) continue;
      if (e.cover) { sl.hidden.fill(1, Math.max(0, e.cover[0]), Math.min(horizon, e.cover[1]) + 1); sl.reloadAt = e.cover[1]; continue; }
      (side.bucket[Math.max(f, e.f)] ||= []).push({ e, sl });
    }
  }
}

function runShots(side, foe, f, opts) {
  const list = side.bucket[f];
  if (!list) return;
  /* 같은 프레임은 자리, 이벤트 종류(사격, 주기, 지속), 만든 순서로 */
  if (list.length > 1) list.sort((x, y) => x.sl.pos - y.sl.pos || x.e.phase - y.e.phase || x.e.seq - y.e.seq);
  for (const { e, sl } of list) {
    /* 기절 중에는 사격과 그 사격에 딸린 충전(phase 0)만 빠지고, 주기·지속 충전은 그대로 들어간다 */
    if (!sl.alive || (sl.stunUntil >= f && e.phase === 0)) continue;
    const gain = e.gain + buffSum(sl, 'gaugeFlat', f) * e.units;
    side.gainNow[sl.pos] += gain;
    side.spentNow += e.bullets || 0;
    if (!e.bullets) continue;
    fireShot(sl, e, side, foe, f, opts, gain);
  }
}

/* 맞은 횟수로 발동하는 스킬과 반격 게이지, 아군이 쓴 탄으로 발동하는 스킬 */
function runReactions(side, f) {
  const spent = side.spentNow;
  side.spentNow = 0;
  reacting = true;
  for (const sl of side.slots) {
    if (!sl?.alive) continue;
    const c = sl.rule.counter, hits = hurtCount(sl, f);
    if (c && hits) {
      const every = lvOf(c.every, sl.cfg.skills), chance = lvOf(c.chance, sl.cfg.skills) / 100;
      const unit = (sl.d.rate * (1 + (sl.cfg.gaugePct || 0) / 100) + buffSum(sl, 'gaugeFlat', f)) * c.units;
      /* 확률 반격은 기댓값으로 매 피격에 나눠 넣고, N회 피격 반격은 발동마다 넣는다 */
      if (chance) side.gainNow[sl.pos] += sl.hitNow * chance * unit;
      else if (every) {
        sl.counterCount = (sl.counterCount || 0) + hits;
        while (sl.counterCount >= every) { sl.counterCount -= every; side.gainNow[sl.pos] += unit; }
      }
    }
    const by = sl.hurtBy ? [sl.hurtBy] : [];
    if (hits && listens(sl, 'OnHurtCount')) trigger(sl, { OnHurtCount: hits }, { f, targets: by });
    if (sl.strikes && listens(sl, 'OnHurtRatio')) trigger(sl, { OnHurtRatio: sl.strikes }, { f, targets: by });
    if (spent && listens(sl, 'OnUseTeamAmmo')) trigger(sl, { OnUseTeamAmmo: spent }, { f, targets: [] });
  }
  reacting = false;
}

/* opts.deaths: 'all' 바로 죽는다 | 'afterFull' 자기 팀 풀 버스트 전에는 체력 0 이어도 버틴다 (DEATH_HOLD_CAP 까지) | 'hold' (기본) | 'none'.
   'hold' 는 afterFull 과 같되 체력 0 이 된 순간 '전투불능 시' 효과(로산나 S2, 미하라 사슬)는 바로 발동한다.
   상대 스펙을 몰라 사망 시점 예측이 빗나가므로, 이른 사망이 버스트 체인을 무너뜨리지 않게 쓰러짐을 미룬다. */
const DEATH_HOLD_CAP = 600;
const holds = mode => mode === 'afterFull' || mode === 'hold';
const canDie = (side, f, mode) => mode === 'all' || (holds(mode) && (side.fullBurst != null || f >= DEATH_HOLD_CAP));

function runDeaths(sides, f, mode = 'all', forced = null) {
  const died = [];
  /* 진단용 forced: [{pos: frame}, {pos: frame}] - 영상의 사망 시점에 쓰러뜨리고, 그 밖엔 체력 0 이 되어도 버틴다. */
  if (forced) {
    sides.forEach((side, k) => {
      for (const sl of side.slots) {
        if (!sl?.alive) continue;
        const at = forced[k]?.[sl.pos];
        if (at != null && f >= at) sl.hp = 0;
        else if (sl.hp <= 0) sl.hp = 1;
      }
    });
    mode = 'all';
  }
  let changed = false;
  for (const side of sides) {
    const can = canDie(side, f, mode);
    for (const sl of side.slots) {
      if (!sl?.alive || sl.hp > 0) continue;
      if (!sl.downCounted && (can || mode === 'hold')) {
        /* '전투불능에 이르는 공격에 피격 시' - 이때 불굴을 얻으면 체력 1 로 버틴다 (마키마 S2) */
        trigger(sl, { OnDead: 1 }, { f, targets: [] });
        if (sl.undyingUntil >= f) { sl.hp = 1; continue; }
        sl.downCounted = true;
        died.push(sl);
      }
      if (can) {
        Object.assign(sl, { alive: false, hp: 0, deathFrame: f, justDied: true });
        side.deaths.push({ f, pos: sl.pos, rid: sl.rid, by: sl.lastHit && { rid: sl.lastHit.rid, src: sl.lastHit.src, f: sl.lastHit.f } });
        changed = true;
      }
    }
  }
  for (const d of died) {
    trigger(d, { OnDeadComplete: 1 }, { f, targets: [d] });
    for (const side of sides) {
      const mine = d.side === side;
      for (const sl of side.slots) {
        if (!sl?.alive || sl === d) continue;
        const names = { OnNikkeDead: mine ? [0, 1] : 0 };
        if (!mine) { names.OnEnemyDead = 1; if (d.lastHit?.by === sl) names.OnKillRatio = 1; }
        trigger(sl, names, { f, targets: [d] });
      }
    }
  }
  if (!changed) return;
  for (const side of sides) for (const sl of side.slots) if (sl?.justDied) { sl.justDied = false; if (!sl.alive) { infect(sl, f); clearAll(sl); sl.mode = sl.gun = null; sl.queue = []; sl.jobs = []; } }
  /* '자신이 생존해 있을 때 한하여' 처럼 조건이 풀린 효과를 바로 지운다 */
  for (const side of sides) expire(side, f, true);
}

function settle(side, f, horizon) {
  const n = side.slots.length;
  let total = 0;
  for (let i = 0; i < n; i++) {
    total += side.gainNow[i];
    side.cumulative[i][f] = (f ? side.cumulative[i][f - 1] : 0) + side.gainNow[i];
    side.gainNow[i] = 0;
    const sl = side.slots[i];
    if (sl) {
      side.dealtTrace[i][f] = sl.dealt;
      /* 최대 체력 ▲ 가 끝나면 넘친 체력을 깎는다. */
      const cap = maxHpOf(sl, f);
      if (sl.hp > cap) sl.hp = cap;
      side.hpTrace[i][f] = Math.max(0, sl.hp) / sl.stats.hp;
      sl.hitNow = sl.skillHits = sl.strikes = 0;
      sl.hurtBy = null;
    }
  }
  if (side.full == null) {
    side.sum = Math.round((side.sum + total) * 1000) / 1000;
    if (side.sum >= 100) {
      side.full = f;
      side.nextStageAt = f + FIRST_BURST_DELAY;
    }
  }
  side.gauge[f] = Math.min(100, side.sum);
  return horizon;
}

/* a, b: { team: [{ rid, cfg, stats } | null], side }  opts: { damageScale } */
export function simulateBattle(data, a, b, opts = {}, horizon = HORIZON) {
  const A = makeSide(data, a, horizon, opts);
  const B = makeSide(data, b, horizon, opts);
  A.foe = B; B.foe = A;
  A.opts = opts; B.opts = opts;
  /* 무작위 대상용 난수 (mulberry32). opts.seed 가 없으면 1 - 화면 결과는 항상 같다. */
  let seed = (opts.seed ?? 1) >>> 0;
  A.rand = B.rand = () => {
    seed = (seed + 0x6D2B79F5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const both = fn => { fn(A, B); fn(B, A); };
  for (let f = 0; f <= horizon; f++) {
    both(s => stepBursts(s, f, data));
    both(s => expire(s, f));
    both((s, foe) => runTimers(s, foe, f));
    both((s, foe) => runTriggers(s, foe, f));
    both(s => startReloads(s, f));
    both((s, foe) => runGuns(s, foe, f, opts));
    both(s => runTicks(s, f));
    both(s => pullShots(s, f));
    both((s, foe) => runShots(s, foe, f, opts));
    both(s => runReactions(s, f));
    both(s => startReloads(s, f));
    runDeaths([A, B], f, opts.deaths ?? 'hold', opts.forcedDeaths);
    both(s => settle(s, f, horizon));
  }
  const out = side => ({
    gauge: side.gauge,
    full: side.fullFirst ?? side.full,
    bursts: side.bursts,
    fullBurst: side.fullBurstFirst ?? side.fullBurst,
    chainBroken: side.chainBroken,
    deaths: side.deaths,
    cumulative: side.cumulative,
    hpTrace: side.hpTrace,
    dealt: side.slots.map(x => x?.dealt || 0),
    cover: side.slots.map(x => (x ? { max: x.coverMax, left: x.cover } : null)),
    absorbed: side.slots.map(x => x?.absorbed || 0),   // 분신·보호막·공용 보호막이 막은 대미지 (진단용)
    dealtTrace: side.dealtTrace,
    events: side.events,
    wiped: side.slots.some(Boolean) && side.slots.every(x => !x || !x.alive),
  });
  return { a: out(A), b: out(B) };
}
