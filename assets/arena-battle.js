/* 아레나 전투 시뮬레이션 (Draft) - 양쪽을 프레임마다 함께 돌려 대미지·체력·사망이 서로의 대상 선택과 버스트 체인에 영향을 주게 한다.
   대미지 = (공격력 - 방어력) x 무기 배율 x 차지 배율 x (1 + 크리티컬 기댓값 + 풀 버스트 50%) x 코드 상성 x 버프 (오버킬 포함 기록).
   다루지 않는 것: 재사용 시간 감소, 첫 풀 버스트 이후 사이클, 전투 중에만 바뀌는 차지 속도·장탄·재장전, 명중률, 별도 자원 체계. */

import { burstChain, hitPositions, shotStream, WAIT, ruleOf, magazine, chargeCut, sumChargeSpeed, slowOf, HORIZON, FULL_BURST_DELAY, START_DELAY, RECOVER } from './arena-sim.js';

/* 첫 버스트는 컷신 영상, 다음 버스트 간격은 컷신 끈 영상의 HUD 로 잰 값이다 (arena-sim.js 설명 참고). */
const FIRST_BURST_DELAY = 25;
const NEXT_BURST_DELAY = 32;
const FULL_BURST_FRAMES = 600;
const FPS = 60;
/* 챔피언 아레나(400레벨) 엄폐물. 다른 레벨은 호출하는 쪽이 stats.coverBase, stats.coverDef 로 넘긴다. */
export const COVER_BASE = 1500000;
export const COVER_DEF = 24428;

/* 코드 상성 - 키가 값을 이긴다. */
const BEATS = { Water: 'Fire', Fire: 'Wind', Wind: 'Iron', Iron: 'Electronic', Electronic: 'Water' };
const ELEMENT_BONUS = 0.1;

const lvOf = (rule, skills) => (rule ? rule.values[(skills?.[rule.skill] ?? 10) - 1] ?? 0 : 0);
const atSkill = (arr, skills, key = 'burst') => (arr ? arr[(skills?.[key] ?? 10) - 1] ?? 0 : 0);
const DOT_INTERVAL = 60;

/* 애장품 스킬 교체 (build_arena.py 의 fav). phase 1·2·3 은 애장품 0·1·2 단계에서 바뀐다.
   cfg.treasureLevel 이 없으면 최고 단계(2)로 본다. 바뀐 스킬의 procs 만 갈아끼우고, 버스트가 바뀌면 burst·mode 도 바꾼다. */
function withFavorite(base, cfg) {
  const fav = base.fav;
  if (!cfg?.treasure || !fav) return base;
  const level = cfg.treasureLevel ?? 2;
  const on = k => fav.phase?.[k] != null && fav.phase[k] <= level + 1;
  const swapped = ['s1', 's2'].filter(on);
  const d = { ...base, procs: [...(base.procs || []).filter(p => !swapped.includes(p.skill)), ...swapped.flatMap(k => fav[k] || [])] };
  if (on('burst')) {
    d.burst = fav.burst || [];
    d.mode = fav.mode ?? null;
  }
  return d;
}

/* 아레나 큐브의 전투 상시 효과 (configFromRoster 가 cfg 에 넣는다): 방어력·최대 체력·방어력 무시 대미지·관통 대미지 ▲ */
function cubeBuffs(cfg) {
  const out = [];
  const add = (kind, v) => { if (v) out.push({ kind, value: v, until: Infinity }); };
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
    const d = withFavorite(data.nikkes[s.rid], s.cfg);
    const rule = ruleOf(data, s.rid, s.cfg?.treasure);
    const cfg = { ...(s.cfg || {}), chargeValues: [...(s.cfg?.chargeValues || [])], ammoParts: [...(s.cfg?.ammoParts || [])], coverMotion: opts.coverMotion ?? null };
    const doll = cfg.doll || {};
    const cover = (s.stats.coverBase ?? COVER_BASE) * (opts.coverScale ?? 1) * (1 + (doll.coverHp || 0) / 100)
      + s.stats.hp * (cfg.coverCasterPct || 0) / 100;
    return {
      pos, rid: s.rid, cfg, stats: s.stats, d, rule, doll,
      hp: s.stats.hp * (1 + (cfg.cubeHpPct || 0) / 100), alive: true, deathFrame: null, dealt: 0,
      stunUntil: -1, invulnUntil: -1, tauntUntil: -1, tauntedBy: null, tauntedUntil: -1, undyingUntil: -1, immuneUntil: -1,
      stealthUntil: rule.stealth ?? -1, decoy: 0, share: null, shareUntil: -1, state: {}, critSeen: 0,
      reloadAt: null, hitsTaken: 0,
      buffs: cubeBuffs(cfg), hitCount: 0, spent: 0, shots: 0, rot: 0,
      castAt: null, modeUntil: -1, modeNext: null, dots: [], hots: [],
      shield: 0, shieldUntil: -1, cover, coverMax: cover,
      coverDef: s.stats.coverDef ?? COVER_DEF, hidden: new Uint8Array(horizon + 1),
      /* 소장품·큐브의 받는 대미지 감소는 니케 몸에만 들어간다. */
      reduceBase: (doll.reduce || 0) + (cfg.cubeReduce || 0),
      chainLeft: null, chainNext: 0, chainStack: 0,
      procs: (d.procs || []).map((p, i) => ({ ...p, id: i, seen: p.seen0 || 0, fired: 0, coolUntil: -1, next: p.first ?? null })),
    };
  });
  /* 사격 이벤트는 전투 중에 한 발씩 만든다 (pullShots). 차지 속도·최대 장탄·재장전 속도·펠릿 버프는 사격마다 읽는다. */
  const bucket = Array.from({ length: horizon + 1 }, () => null);
  slots.forEach(sl => {
    if (!sl) return;
    sl.st = { t: 0, ammo: 0 };
    const vals = kind => sl.buffs.filter(b => b.kind === kind && b.until >= sl.st.now).map(b => b.value);
    const live = {
      /* 차지 속도 증가 효과 면역(리버렐리오)이면 양수 버프는 받지 않는다 */
      charge: () => vals('chargeSpd').filter(v => v < 0 || !(sl.chargeImmuneUntil >= sl.st.now)),
      chargeFix: () => { const v = vals('chargeFix'); return v.length ? Math.round(v[v.length - 1] * FPS) : null; },
      /* 시전자 기준 차지 속도로 줄어드는 프레임 합. 차지 속도 증가 효과 면역이면 받지 않는다 */
      chargeCasterF: () => (sl.chargeImmuneUntil >= sl.st.now ? 0 : vals('chargeCasterF').reduce((x, y) => x + y, 0)),
      warm: () => vals('warmUp').reduce((x, y) => x + y, 0),
      pelletFix: () => { const v = vals('pelletFix'); return v.length ? v[v.length - 1] : null; },
      /* 장탄 수 무한: 무기 변경 효과 또는 버프 (그레이브 미래 예지) */
      infinite: () => (!!sl.d.mode?.infinite && inMode(sl, sl.st.now)) || vals('infiniteAmmo').length > 0,
      ammoParts: () => vals('ammoPct'),
      reload: () => vals('reloadSpd').reduce((x, y) => x + y, 0),
      pellets: () => vals('pellets').reduce((x, y) => x + y, 0),
      ammoFlat: () => vals('ammoFlat').reduce((x, y) => x + y, 0),
      rof: () => vals('rofUp').reduce((x, y) => x + y, 0),
      /* 차지 시간 N초 ▼ (마나 S2): 초 단위로 더한다 */
      chargeTime: () => vals('chargeTime').reduce((x, y) => x + y, 0),
    };
    /* 부활하면 그 프레임부터 새로 쏜다 */
    sl.newStream = start => { sl.st.t = start; sl.stream = shotStream(data, sl.rid, sl.cfg, sl.pos, input.side, horizon, live, sl.st, start); };
    sl.newStream(START_DELAY);
  });
  let aura = 0;
  slots.forEach(sl => { if (sl) sl.team = slots; });
  slots.forEach(sl => {
    if (sl?.rule.aura) aura += sl.d.rate * lvOf(sl.rule.aura, sl.cfg.skills) / 100;
  });
  return {
    input, slots, bucket, aura,
    gauge: new Float64Array(horizon + 1),
    cumulative: Array.from({ length: n }, () => new Float64Array(horizon + 1)),
    dealtTrace: Array.from({ length: n }, () => new Float64Array(horizon + 1)),
    hpTrace: Array.from({ length: n }, () => new Float64Array(horizon + 1)),
    sum: 0, full: null, nextStageAt: null, cast: [], bursts: [],
    fbUntil: -1, fullBurst: null, fbStartAt: null, chainBroken: false, deaths: [], events: [], gainNow: new Float64Array(n),
    spentNow: 0, shared: 0, sharedUntil: -1,
  };
}

/* perState 버프는 지금 가진 상태 중첩 수를 곱한다 (골든 칩 크리티컬 대미지 등). */
const buffSum = (sl, kind, f) => sl.buffs.reduce((v, b) => v + (b.kind === kind && b.until >= f
  ? b.value * (b.perState ? (sl.state[b.perState]?.until >= f ? sl.state[b.perState].stacks : 0) / (b.perDiv || 1) : 1) : 0), 0);

/* 최대 체력 - 최대 체력 ▲ (%) 와 시전자 기준 최대 체력 ▲ (고정값) 버프를 더한다. */
const maxHpOf = (sl, f) => sl.stats.hp * (1 + buffSum(sl, 'maxHp', f) / 100) + buffSum(sl, 'maxHpFlat', f);

/* 지금 최대 장탄 (최대 장탄 수 ▲ 버프 포함) */
const magazineOf = (sl, f) => sl.rule.noReload ? Infinity : magazine(sl.d.ammo, {
  ...sl.cfg, ammoParts: [...(sl.cfg.ammoParts || (sl.cfg.ammoPct ? [sl.cfg.ammoPct] : [])), ...sl.buffs.filter(b => b.kind === 'ammoPct' && b.until >= f).map(b => b.value)] })
  + buffSum(sl, 'ammoFlat', f);


/* 아군 대상 고르기. block.filter: { cls, element, weapon } (클래스·코드·무기), block.leftmost: 왼쪽부터 n 기.
   block.excludeSelf / includeSelf: '자신을 제외한' / '자신과'. */
function matches(sl, flt, f = 0) {
  if (!flt) return true;
  if (flt.cls && sl.d.cls !== flt.cls) return false;
  if (flt.element && sl.d.element !== flt.element) return false;
  if (flt.weapon && sl.d.weapon !== flt.weapon) return false;
  if (flt.squad && sl.d.squad !== flt.squad) return false;
  if (flt.step && sl.d.step !== flt.step) return false;
  if (flt.cast != null && (sl.castAt != null) !== flt.cast) return false;
  if (flt.state && !(sl.state[flt.state]?.until >= f && sl.state[flt.state].stacks > 0)) return false;
  if (flt.rid && sl.rid !== flt.rid) return false;
  return true;
}
function allyTargets(block, caster, slots, f = 0) {
  if (block.to === 'deadHighestAtk') {
    /* 전투불능 상태 최종 공격력이 가장 높은 아군 (라푼젤 부활) */
    return slots.filter(x => x && !x.alive).sort((a, b) => b.stats.atk - a.stats.atk || a.pos - b.pos).slice(0, 1);
  }
  /* 전투불능 상태 아군 전체 (라푼젤 : 생츄어리 나노 입자 투여) */
  if (block.to === 'deadAll') {
    const dead = slots.filter(x => x && !x.alive && matches(x, block.filter, f));
    return block.n ? dead.slice(0, Math.max(1, Math.round(atSkill(block.n, caster.cfg.skills, block.skill)))) : dead;
  }
  const alive = slots.filter(x => x?.alive !== false && x);
  const n = Math.max(1, Math.round(atSkill(block.n, caster.cfg.skills, block.skill) || 1));
  /* filter.squad === 'own' 은 시전자와 같은 스쿼드 */
  const flt = block.filter?.squad === 'own' ? { ...block.filter, squad: caster.d.squad } : block.filter;
  let pool = alive.filter(x => matches(x, flt, f) && !(block.excludeSelf && x === caster));
  switch (block.to) {
    case 'self': return [caster];
    case 'allyAll': case 'allyFilter': break;
    case 'allyLeftmost': pool = [...pool].sort((a, b) => a.pos - b.pos).slice(0, n); break;
    case 'allyLowestHp':
      pool = [...pool].sort((a, b) => (block.ratio ? a.hp / maxHpOf(a, f) - b.hp / maxHpOf(b, f) : a.hp - b.hp) || a.pos - b.pos).slice(0, n);
      break;
    case 'allyHighestAtk':
      pool = [...pool].sort((a, b) => effectiveAtk(b, f) - effectiveAtk(a, f) || a.pos - b.pos).slice(0, n);
      break;
    case 'allyLowestAtk':
      pool = [...pool].sort((a, b) => effectiveAtk(a, f) - effectiveAtk(b, f) || a.pos - b.pos).slice(0, n);
      break;
    case 'allyLongestCharge': pool = [...pool].sort((a, b) => (b.d.charge || 0) - (a.d.charge || 0) || a.pos - b.pos).slice(0, n); break;
    case 'allyLowestCover': pool = [...pool].sort((a, b) => a.cover - b.cover || a.pos - b.pos).slice(0, n); break;
    case 'coverBroken': pool = pool.filter(x => x.cover <= 0).slice(0, n); break;
    case 'neighbors': pool = alive.filter(x => Math.abs(x.pos - caster.pos) === 1); break;
    case 'allyRight': pool = alive.filter(x => x.pos === caster.pos + 1); break;
    case 'allyHighestDef': pool = [...pool].sort((a, b) => b.stats.def - a.stats.def || a.pos - b.pos).slice(0, n); break;
    /* 나의 왕 (차임): 크라운이 있으면 크라운, 없으면 자신을 제외한 공격력이 가장 높은 아군 (가정) */
    case 'allyKing': {
      const others = alive.filter(x => x !== caster);
      const king = others.find(x => x.rid === block.rid);
      pool = king ? [king] : others.sort((a, b) => effectiveAtk(b, f) - effectiveAtk(a, f) || a.pos - b.pos).slice(0, 1);
      break;
    }
    case 'selfAndLowerDef': pool = alive.filter(x => x === caster || x.stats.def < caster.stats.def); break;
    default: return [];
  }
  if (block.includeSelf && !pool.includes(caster) && caster.alive !== false) pool = [caster, ...pool];
  return pool;
}
const ALLY_TO = new Set(['deadHighestAtk', 'deadAll', 'allyLongestCharge', 'allyRight', 'allyKing', 'allyHighestDef', 'self', 'allyAll', 'allyFilter', 'allyLeftmost', 'allyLowestHp', 'allyHighestAtk', 'allyLowestAtk', 'allyLowestCover',
  'coverBroken', 'neighbors', 'selfAndLowerDef']);

/* ── 스킬 발동 기록 (화면의 타임라인용) ─────────────────────
   { f, pos, skill: 's1'|'s2'|'burst', src: 같은 발동끼리 묶는 키, fx: [효과 갈래], until: 지속 끝 프레임 | null } */
const FX = {
  damage: 'damage', dot: 'damage',
  heal: 'heal', hot: 'heal', lifesteal: 'heal',
  shield: 'shield', sharedShield: 'shield',
  stun: 'control', taunt: 'control', invuln: 'control', undying: 'control', stealth: 'control',
  decoy: 'shield', coverRevive: 'shield', coverHeal: 'shield', coverHot: 'shield', coverMaxUp: 'shield',
  vuln: 'debuff', atkDown: 'debuff', defDown: 'debuff', defCasterDown: 'debuff', dispel: 'debuff',
  gauge: 'gauge',
};
const fxOf = kind => FX[kind] || 'buff';

function logSkill(side, sl, f, skill, src, items = [], extra = {}) {
  if (!side.events) return;
  const skills = sl.cfg.skills;
  const key = String(skill || '').replace(/^fav\./, '');
  let dur = 0;
  const fx = new Set(extra.fx || []);
  for (const item of items) {
    fx.add(fxOf(item.kind));
    if (item.kind !== 'damage' && item.kind !== 'heal') dur = Math.max(dur, atSkill(item.dur, skills, skill) * FPS);
  }
  const until = extra.until ?? (dur > 0 ? f + Math.round(dur) : null);
  side.events.push({ f, pos: sl.pos, skill: key, src, fx: [...fx], until });
}

/* 최종 공격력 = 기본 공격력 x (1 + 공증 옵션 + 전투 시작 공격력 ▲ + 스킬 공격력 ▲ 합) + 고정값.
   atkBase 가 없는 입력(예전 호출)은 stats.atk 에 공증이 이미 곱해진 값으로 본다. */
function effectiveAtk(sl, f) {
  const s = sl.stats;
  /* atkPerLost: 잃은 체력 1% 당 공격력 N% ▲ (길로틴 S2) */
  const perLost = buffSum(sl, 'atkPerLost', f);
  const pct = buffSum(sl, 'atk', f) + (perLost ? perLost * Math.max(0, 1 - sl.hp / maxHpOf(sl, f)) * 100 : 0);
  if (s.atkBase == null) return Math.max(1, s.atk * (1 + pct / 100) + buffSum(sl, 'atkFlat', f));
  /* atkAdd: 전투 시작 '시전자의 최종 최대 체력의 N% 만큼 공격력 ▲' - 최종 최대 체력이라 아레나 큐브 최대 체력 ▲ 를 곱한다 */
  return Math.max(1, s.atkBase * (1 + (s.atkPct || 0) + pct / 100) + (s.atkAdd || 0) * (1 + (sl.cfg?.cubeHpPct || 0) / 100) + buffSum(sl, 'atkFlat', f));
}

/* 관통 특화 (무기 자체 또는 스킬 버프). 사격 한 번에 한 번 정해 엄폐 판정과 관통 대미지 ▲ 가 같이 쓴다. */
const piercing = (sl, f) => !!(sl.d.pierce || buffSum(sl, 'pierce', f) > 0);

const critRateOf = (att, f, how = {}) => Math.min(1, (att.stats.critRate ?? 0.15) + buffSum(att, 'critRate', f) / 100
  + (how.normal ? buffSum(att, 'critRateNormal', f) / 100 : 0));

function dealMultiplier(att, tgt, f, side, opts, how) {
  const s = att.stats;
  const rate = critRateOf(att, f, how);
  const hurt = (s.critDamage ?? 0.5) + buffSum(att, 'critDmg', f) / 100;
  /* 크리티컬은 일반 공격, 버스트 스킬 대미지, 발동형 스킬 대미지, 지속 대미지 모두에 적용한다. */
  const crit = rate * hurt;
  const fb = side.fbUntil >= f ? 0.5 : 0;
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
    + (how.count || how.countState ? buffSum(att, 'seqUp', f) : 0)
    + (how.dot ? buffSum(att, 'dotUp', f) : 0)
    + (how.normal && (how.pierce ?? piercing(att, f)) ? buffSum(att, 'pierceUp', f) : 0)
    + (how.normal && att.d.splash ? buffSum(att, 'splashUp', f) : 0)
    + (how.burstAoe ? buffSum(att, 'burstAoeUp', f) : 0)
    + (how.burstSingle ? buffSum(att, 'burstSingleUp', f) : 0)) / 100;
  /* 분배 대미지 ▲ 는 받는 대미지와 같은 묶음에 더한다 */
  const taken = how.cover ? 1 + (how.split ? buffSum(att, 'splitUp', f) / 100 : 0)
    : Math.max(0, 1 + ((how.split ? buffSum(att, 'splitUp', f) : 0) + buffSum(tgt, 'vuln', f) - buffSum(tgt, 'reduce', f) - tgt.reduceBase
      - tgt.buffs.reduce((v, b) => v + (b.kind === 'reduceFrom' && b.until >= f && b.element === att.d.element ? b.value : 0), 0)) / 100);
  return (1 + crit + fb + core) * code * given * taken * (opts.damageScale ?? 1);
}

/* 회복을 받으면 healedAt 을 남긴다 - '회복 효과 적용 시' (크라운 S2) 발동용 */
const restore = (t, amount, f = 0, shared = false) => {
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
    const room = Math.max(0, t.store.cap - (t.shieldUntil >= f ? t.shield : 0));
    if (room > 0) { t.shield = (t.shieldUntil >= f ? t.shield : 0) + Math.min(room, over); t.shieldUntil = Math.max(t.shieldUntil, t.store.until); }
  }
  if (amount > 0) { t.healedAt = f; t.healedFrom = t.healedBy ?? null; }
  t.healedBy = null;
};

/* 공격 한 번(사격 한 발, 버스트 대미지 한 줄)의 번호. null 이면 공격마다 따로 센다.
   공용 보호막은 피사체 하나라, 같은 공격이 여러 니케를 맞혀도 보호막에는 한 번만 들어가고 나머지 니케는 막힌다. */
let attackId = null, attackSeq = 0;
let curAttack = null;   // 진단용 공격 기록 (opts.onAttack) - 사격 한 번 동안만 켠다
const newAttack = () => (attackId = ++attackSeq);
const sharedOn = (side, f) => !!side && side.sharedUntil >= f && side.shared > 0;

/* 받는 대미지 분배 - 묶인 아군이 살아 있으면 똑같이 나눠 받는다 (자칼·아니스 S2). */
let shieldUp = 1;   // 보호막에 가하는 대미지 ▲ (지금 공격하는 니케)
let hitProcNow = false;   // 지금 '명중 시 대상에게'(to: hit) proc 을 적용 중인지
function takeDamage(tgt, dmg, f, tgtSide) {
  const group = tgt.share && tgt.shareUntil >= f ? tgt.share.filter(x => x.alive) : null;
  if (group && group.length > 1 && group.includes(tgt)) {
    /* 베이 S2: 자신의 엄폐물도 차등 분배에 들어가 엄폐물 최대 체력 비율만큼 받는다 */
    const covers = tgt.shareWeighted ? group.filter(m => m.shareCoverUntil >= f && m.cover > 0) : [];
    /* 나눠 받는 조각은 한 대미지라 공용 보호막에서 차례로 빠진다 */
    const id = attackId;
    if (id != null && tgtSide?.sharedHitId === id) return;
    if (id != null && sharedOn(tgtSide, f)) tgtSide.sharedHitId = id;
    attackId = null;
    /* 차등 분배(베이)는 최대 체력 비율로, 균등 분배는 똑같이 */
    const w = tgt.shareWeighted ? group.map(m => maxHpOf(m, f)) : group.map(() => 1);
    const sum = w.reduce((a, b) => a + b, 0) + covers.reduce((a, m) => a + m.coverMax, 0);
    group.forEach((m, i) => absorb(m, dmg * w[i] / sum, f, tgtSide));
    for (const m of covers) m.cover = Math.max(0, m.cover - dmg * m.coverMax / sum);
    attackId = id;
    return;
  }
  absorb(tgt, dmg, f, tgtSide);
}

/* 분신(디코이), 보호막 순으로 먼저 받고 넘친 만큼 체력이 깎인다. 공용 보호막은 팀이 함께 쓴다.
   불굴이면 체력이 1 아래로 내려가지 않는다. */
function absorb(tgt, dmg, f, tgtSide) {
  let left = dmg;
  if (tgt.decoy > 0) {
    const used = Math.min(tgt.decoy, left);
    tgt.decoy -= used;
    left -= used;
    if (curAttack) curAttack.decoy += used;
  }
  if (tgt.shieldUntil >= f && tgt.shield > 0) {
    /* 보호막 무적(레이블 망상 공유) 동안은 보호막이 줄지 않고 대미지를 전부 막는다 */
    if (tgt.shieldLockUntil >= f) return;
    const used = Math.min(tgt.shield, left * shieldUp);
    tgt.shield -= used;
    left -= used / shieldUp;
    if (curAttack) curAttack.shield += used / shieldUp;
  }
  if (attackId != null && tgtSide?.sharedHitId === attackId) return;   // 이 공격은 이미 공용 보호막을 맞혔다
  if (left > 0 && sharedOn(tgtSide, f)) {
    if (attackId != null) tgtSide.sharedHitId = attackId;
    const used = Math.min(tgtSide.shared, left * shieldUp);
    tgtSide.shared -= used;
    left -= used / shieldUp;
    if (curAttack) curAttack.shared += used / shieldUp;
  }
  tgt.absorbed = (tgt.absorbed || 0) + dmg - left;
  if (curAttack) curAttack.body += left;
  tgt.hp -= left;
  if (tgt.undyingUntil >= f && tgt.hp < 1) tgt.hp = 1;
  /* '전투불능에 이르는 공격에 피격 시' (마키마 S2): 체력 1 로 버티고 다음 프레임에 그 proc 을 터뜨린다 */
  if (tgt.hp < 1 && tgt.procs) {
    const p = tgt.procs.find(q => q.on === 'lethal' && (q.pending || q.fired < (q.limit ? atSkill(q.limit, tgt.cfg.skills, q.skill) : 1)));
    if (p) { tgt.hp = 1; p.pending = true; }
  }
}

function strike(att, tgt, pct, f, side, foe, opts, how = {}) {
  if (!tgt.alive || tgt.invulnUntil >= f) return;
  /* hpAtk: '최종 최대 체력의 N% 를 공격력으로 합산한' 대미지 */
  /* hpOnly: '최대 체력의 N% 를 공격력으로 환산한' 대미지 (킬로) - 공격력 대신 그 값만 쓴다 */
  const atk = (how.hpOnly ? 0 : effectiveAtk(att, f)) + (how.hpAtk ? maxHpOf(att, f) * atSkill(how.hpAtk, att.cfg.skills) / 100 : 0);
  /* 잃은 체력 1% 당 방어력 N% ▲ (목단 S1) */
  const lost = Math.max(0, 1 - tgt.hp / maxHpOf(tgt, f)) * 100;
  const defPct = (tgt.doll.def || 0) + buffSum(tgt, 'def', f) + buffSum(tgt, 'defPerLost', f) * lost;
  const def = Math.max(0, tgt.stats.def * (1 + defPct / 100) + buffSum(tgt, 'defFlat', f));
  const base = how.ignoreDef ? atk : Math.max(1, atk - def);
  const dmg = base * pct * dealMultiplier(att, tgt, f, side, opts, how);
  shieldUp = 1 + buffSum(att, 'shieldDmgUp', f) / 100;
  takeDamage(tgt, dmg, f, foe);
  shieldUp = 1;
  /* 사망 원인 기록: 마지막으로 때린 니케와 공격 종류 */
  tgt.lastHit = { rid: att.rid, src: how.src || (how.dot ? 'dot' : 'skill'), f };
  att.dealt += dmg;
  if (att.bomb && !how.bomb) { const r = curAttack; curAttack = null; bombAdd(att, dmg, f, side, foe, opts); curAttack = r; }
  if (tgt.stigmaRef && !how.stigma && tgt.stigmaRef.until >= f) tgt.stigmaRef.sum += dmg;
  if (how.src === 'shot') att.lastShot = { t: tgt, dmg, f };
  const steal = buffSum(att, 'lifesteal', f);
  if (steal) { att.healedBy = att; restore(att, (dmg * steal) / 100, f); }
  opts.onHit?.({ f, att, tgt, dmg, how });
  if (!how.dot) onHitTaken(tgt, att, f, foe, side, opts);
}

/* 누적 폭발 (트로니 T.Rony 봄버): 시전자가 주는 대미지의 일부를 쌓고, 시전자 공격력 x cap% 에 닿으면 대상과 양옆 적에게 분배 대미지 후 해제 */
function bombAdd(att, dmg, f, side, foe, opts) {
  const b = att.bomb;
  if (!b.t.alive || b.until < f) { att.bomb = null; return; }
  b.sum += dmg * b.ratio / 100 * (1 + buffSum(att, 'bombUp', f) / 100);
  if (b.sum < effectiveAtk(att, f) * b.cap / 100) return;
  att.bomb = null;
  const near = foe.slots.filter(x => x?.alive && Math.abs(x.pos - b.t.pos) <= 1);
  for (const x of near) strike(att, x, b.cap / 100 / near.length, f, side, foe, opts, { split: true, bomb: true, src: 'bomb' });
}

/* 피격 시 발동: every(N회 피격), chance(확률 - 기댓값으로 쌓아 1 이 되면 발동), limit(전투 중 횟수), cool(재발동 대기 프레임). */
let hitDepth = 0;
function onHitTaken(tgt, att, f, side, foe, opts) {
  tgt.hitsTaken += 1;
  /* 반격 대미지가 다시 반격을 부르지 않게 한 단계만 */
  if (hitDepth > 0) return;
  hitDepth += 1;
  const outer = attackId, outerRec = curAttack;
  attackId = null; curAttack = null;
  try { hitProcs(tgt, att, f, side, foe, opts); } finally { hitDepth -= 1; attackId = outer; curAttack = outerRec; }
}
function hitProcs(tgt, att, f, side, foe, opts) {
  for (const p of tgt.procs) {
    if (p.on !== 'hitTaken') continue;
    if (p.every) {
      p.seen += 1;
      const every = Math.max(1, Math.round(atSkill(p.every, tgt.cfg.skills, p.skill)));
      if (p.seen < every) continue;
      p.seen = 0;
    } else if (p.chance) {
      p.seen += atSkill(p.chance, tgt.cfg.skills, p.skill) / 100;
      if (p.seen < 1) continue;
      p.seen -= 1;
    }
    fireProc(tgt, p, side, foe, f, opts, [att]);
  }
}

/* 타겟팅 규칙의 출처는 분석 프로젝트 Arena-Lab 의 docs/ARENA_TARGETING.md 에 정리했다 (레포 밖). */
const wantedOf = (att, foe) => (att.wanted ??= hitPositions(foe.data, att.rid, att.cfg));
/* P5 부터 쏘는 무기(SR)는 P5 > P4 > ... 순서, 나머지는 P1 > P2 > ... */
const fromRight = (att, foe) => wantedOf(att, foe)[0] >= 3;

/* 도발·주목 중 누구를 쏘나 (없으면 null). 마지막에 받은 것이 이긴다.
   주목이 둘 이상 켜져 있으면 켜진 순서와 상관없이 평타 기본 순서 - P5 부터 쏘는 무기는 오른쪽, 나머지는 왼쪽. */
function tauntTarget(att, foe, f) {
  const own = att.tauntedBy?.alive && att.tauntedUntil >= f ? att.tauntedBy : null;
  const focus = foe.slots.filter(x => x?.alive && x.tauntUntil >= f);
  const glob = focus.length ? (fromRight(att, foe) ? focus.at(-1) : focus[0]) : null;
  if (own && glob) return att.tauntedAt >= Math.max(...focus.map(x => x.tauntFrom ?? -1)) ? own : glob;
  return own || glob;
}

/* 폭발·넓은 폭 무기가 primary 를 맞힐 때 함께 맞는 니케 (primary 가 맨 앞).
   RL 은 primary 를 가운데로 반경 (기본 맞는 칸 수 - 1) - P1 을 쏘면 P1·P2, 도발로 P2 를 쏘면 P1·P2·P3 (NIKKE DECK).
   그 밖의 여러 칸 무기(홍련 : 신살 넓은 폭)는 기본 칸 모양을 primary 에서부터 그대로 옮긴다. */
function spreadFrom(att, foe, primary) {
  const wanted = wantedOf(att, foe);
  if (wanted.length < 2) return [primary];
  const alive = foe.slots.filter(x => x?.alive);
  const near = att.d.weapon === 'RL'
    ? alive.filter(x => Math.abs(x.pos - primary.pos) <= wanted.length - 1)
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
  if (att.d.weapon === 'RL' && buffSum(att, 'rangeUp', f) > 0) return alive;
  /* 조준 범위 내 적 전체 동시 조준 (모더니아 섬멸 모드) */
  if (att.d.mode?.allTargets && inMode(att, f)) return alive;
  const taunter = tauntTarget(att, foe, f);
  if (taunter) {
    att.aimReset = true;   // 도발이 끝나면 처음부터 다시 고른다
    return spreadFrom(att, foe, taunter);
  }
  /* 무기 교체(버스트로 무기가 바뀔 때·돌아올 때)와 자신의 기절이 풀린 뒤에도 처음부터 다시 고른다 (아카라이브 65307271) */
  const mode = inMode(att, f);
  if (att.aimMode !== undefined && att.aimMode !== mode) att.aimReset = true;
  att.aimMode = mode;
  if (att.stunUntil >= (att.aimAt ?? Infinity)) att.aimReset = true;
  return spreadFrom(att, foe, aimOf(att, foe, f));
}

const inMode = (sl, f) => sl.modeUntil >= f;

function shotPercent(att, f) {
  const d = att.d;
  const up = buffSum(att, 'chargeUp', f) / 100 + (att.stats.chargeBonus || 0) + (att.cfg.cubeChargeDmg || 0) / 100;
  /* RL·SR 소장품은 기본 차지 배율에 곱한다 (nikke.gg 대미지 공식). 엄폐물 BLOCK 숫자로 확인했다.
     스킬의 '차지 대미지 N% 배율 ▲' (헬름 애장품 버스트) 도 같은 묶음에 더한다. */
  const mul = 1 + ((att.doll.chargeMul || 0) + buffSum(att, 'chargeMul', f)) / 100;
  if (inMode(att, f)) {
    const m = d.mode;
    const charge = m.fullCharge > 100 ? (m.fullCharge / 100) * mul + up : 1;
    return (atSkill(m.pct, att.cfg.skills, m.skill) / 100) * charge;
  }
  /* CDN 의 샷건 대미지는 펠릿 합계라 펠릿 수를 곱하지 않는다. 연장 무기만 총구 수를 곱한다.
     SG·SMG 소장품의 일반 공격 배율은 무기 변경 중에는 안 들어간다. */
  const charge = d.charge > 0 ? (d.fullCharge / 100) * mul + up : 1;
  return (d.damage / 100) * (1 + ((att.doll.normalMul || 0) + buffSum(att, 'normalMul', f)) / 100) * d.muzzle * charge;
}

/* 생존 한정 효과('자신이 생존해 있을 때 한하여')를 거는 동안의 시전자. 그 시전자가 쓰러지면 runDeaths 가 버프를 지운다. */
let buffOwner = null, buffTag = null;
function pushBuff(t, kind, value, until, key, stack) {
  /* tag: 이름 붙은 상태가 풀리면 같이 지울 버프 (tagClear) - 지금 거는 효과의 tag */
  const owner = { ...(buffOwner ? { owner: buffOwner } : {}), ...(buffTag ? { tag: buffTag } : {}) };
  if (key == null) {
    t.buffs.push({ kind, value, until, ...owner });
    return;
  }
  const had = t.buffs.find(b => b.key === key);
  if (!had) {
    t.buffs.push({ kind, value, until, key, stacks: 1, base: value, max: stack || 1, ...owner });
    return;
  }
  had.until = until;
  if (stack > 1) {
    had.stacks = Math.min(stack, had.stacks + 1);
    had.value = value * had.stacks;
  } else had.value = value;   // 다시 걸면 지금 값으로 (용사 레벨 수 X N% 처럼 값이 커지는 효과)
}

/* 주는 회복량 ▲ (힐링 큐브) */
const healGiven = (sl, f) => 1 + ((sl.cfg.cubeHealGiven || 0) + buffSum(sl, 'healGiven', f)) / 100;

/* 효과 목록을 대상들에게 적용한다. key 가 있으면 같은 효과는 중첩 규칙대로 갱신한다. */
/* 적에게 거는 해로운 효과 - 해로운 효과 면역이면 막힌다. */
const HARMFUL = new Set(['vuln', 'stun', 'taunt', 'atkDown', 'defDown', 'defCasterDown', 'dispel', 'ammoDown']);

function applyItems(caster, targets, items, f, side, foe, opts, skillKey, keyBase, spread = false, extraHow = {}) {
  const outer = attackId;
  try { applyItemsInner(caster, targets, items, f, side, foe, opts, skillKey, keyBase, spread, extraHow); } finally { attackId = outer; buffTag = null; }
}
function applyItemsInner(caster, targets, items, f, side, foe, opts, skillKey, keyBase, spread, extraHow) {
  const skills = caster.cfg.skills;
  items.forEach((item, i) => {
    attackId = null;
    buffTag = null;
    /* scaleState: 거는 순간 시전자 상태 중첩 수를 곱한다 (마스트 : 로망틱 메이드 'N% X 취기 중첩 수') */
    /* 값이 없는 플래그 효과(관통 특화, 일반 공격 방어력 무시 등)는 1 로 둬서 buffSum > 0 으로 켜졌는지 본다 */
    /* boost: 시전자의 그 종류 버프만큼 값이 오른다 (브래디 '맛의 여운 효과 N% ▲') */
    const value = (item.v ? atSkill(item.v, skills, skillKey) : 1) * (item.scaleState ? (caster.state[item.scaleState]?.stacks || 0) : 1)
      * (item.boost ? 1 + buffSum(caster, item.boost, f) / 100 : 1);
    /* durState: 유지 시간 X 시전자 상태 중첩 수 (레이블 '{N}초 X 망상 파괴 횟수만큼 유지') */
    const until = f + Math.round(atSkill(item.dur, skills, skillKey) * FPS * (item.durState ? (caster.state[item.durState]?.stacks || 0) : 1));
    const key = keyBase ? `${keyBase}:${i}` : null;
    if (item.when && !condOk(caster, item.when, f, side)) return;
    buffTag = item.tag || null;
    if (item.kind === 'damage' && (item.count || item.countState)) {
      /* 순차 공격 - 무작위 대상은 살아 있는 적을 돌아가며 맞힌다. countState 는 그 상태 중첩 수만큼 (메이든 MP). */
      const n = item.countState ? (caster.state[item.countState]?.stacks || 0) : Math.round(atSkill(item.count, skills, skillKey));
      for (let k = 0; k < n; k++) {
        /* 대상 지정 공격(명중한 적 등)은 그 적만 맞히고, 무작위 대상만 돌아가며 맞힌다. */
        const pool = spread && foe ? foe.slots.filter(x => x?.alive) : targets;
        if (!pool.length) return;
        const t = pool[caster.rot++ % pool.length];
        const scale = item.perState ? (caster.state[item.perState]?.stacks || 0) : 1;
        strike(caster, t, value * scale / 100, f, side, foe, opts, { ...item, ...extraHow, src: keyBase || 'burst' });
      }
      return;
    }
    if (item.kind === 'gauge') {
      /* 버스트 게이지 직접 충전 (팀 게이지) */
      side.gainNow[caster.pos] += value;
      return;
    }
    if (item.kind === 'fbExtend') {
      /* 풀 버스트 타임 지속 시간 ▲ (초) - 이미 시작했으면 늘리고, 아니면 다음 풀 버스트에 더한다. */
      if (side.fullBurst != null && side.fbUntil >= f) side.fbUntil += Math.round(value * FPS);
      else side.fbBonus = (side.fbBonus || 0) + Math.round(value * FPS);
      return;
    }
    if (item.kind === 'share' || item.kind === 'shareWeighted') {
      const group = targets.filter(t => t.alive);
      for (const t of group) { t.share = group; t.shareUntil = Math.max(t.shareUntil, until); t.shareWeighted = item.kind === 'shareWeighted'; }
      return;
    }
    if (item.kind === 'damage') newAttack();
    for (const t of targets) {
      /* tgtElement: 그 코드인 대상에게만 (헬름 : 아쿠아마린 '대상이 전격 코드라면') */
      if (item.tgtElement && t.d.element !== item.tgtElement) continue;
      const enemy = foe && foe.slots.includes(t);
      if (enemy && HARMFUL.has(item.kind) && t.immuneUntil >= f) continue;
      switch (item.kind) {
        case 'damage': {
          const mult = item.modeMult && inMode(caster, f) ? item.modeMult : 1;
          let scale = item.perState ? Math.floor((caster.state[item.perState]?.stacks || 0) / (item.perDiv || 1)) : 1;
          /* perTargetState: 맞는 적에게 쌓인 상태 중첩 수만큼 (아스카 : WILLE 섬멸의 안티 AT 필드) */
          if (item.perTargetState) scale *= t.state[item.perTargetState]?.until >= f ? t.state[item.perTargetState].stacks : 0;
          if (!scale) break;
          /* 분배 대미지는 맞은 적 수로 나눈다. critProb: '크리티컬로 명중했다면' 추가 대미지 - 크리티컬 확률 기댓값을 곱한다 (율리아 마르카토) */
          const share = item.split ? targets.length : 1;
          if (item.critProb) scale *= critRateOf(caster, f, {});
          strike(caster, t, (value * mult * scale) / 100 / share, f, side, foe, opts, { ...item, ...extraHow, src: keyBase || 'burst' });
          /* 진단용 opts.hitProcCover: 이번 사격이 대상의 엄폐물에도 맞았다면 '명중 시 대상에게' 추가 대미지가 엄폐물에도 들어간다 */
          if (opts.hitProcCover && hitProcNow && t.coverHitBy === caster && t.coverHitF === f && t.cover > 0)
            hitCover(caster, t, (value * mult * scale) / 100 / share, f, side, opts, { ignoreDef: !!item.ignoreDef });
          break;
        }
        case 'undying': t.undyingUntil = Math.max(t.undyingUntil, until); break;
        case 'immune': t.immuneUntil = Math.max(t.immuneUntil, until); break;
        case 'stealth': t.stealthUntil = Math.max(t.stealthUntil, until); break;
        case 'decoy': t.decoy = Math.max(t.decoy, (maxHpOf(caster, f) * value) / 100); t.decoyMax = Math.max(t.decoyMax || 0, t.decoy); break;
        /* 디코이 회복 (라이): 시전자 최대 체력 비례, 디코이 최대 체력을 넘지 않는다 */
        case 'decoyHeal': if (t.decoy > 0) t.decoy = Math.min(t.decoyMax || Infinity, t.decoy + (maxHpOf(caster, f) * value) / 100); break;
        case 'maxHp': {
          /* 최대 체력이 늘면 늘어난 만큼 현재 체력도 는다. */
          const before = maxHpOf(t, f);
          pushBuff(t, 'maxHp', value, until, key && `${caster.rid}:${key}`, atSkill(item.stack, skills, skillKey));
          if (!item.only) t.hp += Math.max(0, maxHpOf(t, f) - before);
          break;
        }
        case 'maxHpCaster': case 'maxHpCasterFinal': {
          const before = maxHpOf(t, f);
          /* '시전자 기준' 은 시전자 기본 최대 체력, '시전자의 최종 최대 체력 비례' 는 버프·큐브가 들어간 최대 체력 */
          const baseHp = item.kind === 'maxHpCasterFinal' ? maxHpOf(caster, f) : caster.stats.hp;
          pushBuff(t, 'maxHpFlat', (baseHp * value) / 100, until, key && `${caster.rid}:${key}`, 1);
          /* perState: 받는 쪽 상태 중첩 수만큼 (솔린 : 프로스트 티켓 티켓 수) */
          if (item.perState) (t.buffs.find(x => key && x.key === `${caster.rid}:${key}`) || t.buffs.at(-1)).perState = item.perState;
          if (!item.only) t.hp += Math.max(0, maxHpOf(t, f) - before);
          t.hp = Math.min(t.hp, maxHpOf(t, f));
          break;
        }
        case 'atkFromHp':
          pushBuff(t, 'atkFlat', (maxHpOf(caster, f) * value) / 100, until, key && `${caster.rid}:${key}`, 1);
          break;
        case 'defCaster':
          pushBuff(t, 'defFlat', (caster.stats.def * value) / 100, until, key && `${caster.rid}:${key}`, 1);
          break;
        case 'defCasterDown':
          pushBuff(t, 'defFlat', -(caster.stats.def * value) / 100, until, key && `${caster.rid}:${key}`, atSkill(item.stack, skills, skillKey));
          break;
        case 'atkDown': pushBuff(t, 'atk', -value, until, key && `${caster.rid}:${key}`, atSkill(item.stack, skills, skillKey)); break;
        case 'defDown': pushBuff(t, 'def', -value, until, key && `${caster.rid}:${key}`, atSkill(item.stack, skills, skillKey)); break;
        case 'dispel': {
          /* 이로운 효과 해제 n개 - 시간이 정해진 증가 효과를 최근 것부터 지운다. */
          let left = Math.round(value || 1);
          for (let k = t.buffs.length - 1; k >= 0 && left > 0; k--) {
            const b = t.buffs[k];
            if (b.until >= f && b.value > 0 && b.until < f + 600 * FPS) { t.buffs.splice(k, 1); left -= 1; }
          }
          break;
        }
        case 'coverRevive': if (t.cover <= 0) t.cover = (t.coverMax * value) / 100; break;
        /* coverHealedAt: '엄폐물 체력 회복 시' 트리거 (티아 S1) */
        case 'coverHeal': if (t.cover > 0) { t.cover = Math.min(t.coverMax, t.cover + (t.coverMax * value) / 100); t.coverHealedAt = f; } break;
        case 'coverHealCaster': if (t.cover > 0) { t.cover = Math.min(t.coverMax, t.cover + (maxHpOf(caster, f) * value) / 100); t.coverHealedAt = f; } break;
        case 'coverHot': t.hots.push({ cover: (t.coverMax * value) / 100, next: f + DOT_INTERVAL, until }); break;
        case 'coverHotCaster': t.hots.push({ cover: (maxHpOf(caster, f) * value) / 100, next: f + DOT_INTERVAL, until }); break;
        case 'warmDown': pushBuff(t, 'warmUp', -value, until, key && `${caster.rid}:${key}`); break;
        case 'chargeDown': {
          if (t.chargeDownImmuneUntil >= f) break;
          pushBuff(t, 'chargeSpd', -value, until, key && `${caster.rid}:${key}`);
          if (item.shots) t.buffs[t.buffs.length - 1].shotsLeft = Math.round(atSkill(item.shots, skills, skillKey));
          break;
        }
        case 'coverMaxUp': {
          const add = (maxHpOf(caster, f) * value) / 100;
          t.coverMax += add;
          if (t.cover > 0) t.cover += add;
          break;
        }
        case 'state': {
          /* 이름 붙은 상태와 중첩 (화력 게이지, 머슬 업 등). set 이면 값을 정하고 아니면 add 만큼 더한다. */
          const st = t.state[item.name] || { stacks: 0, until: -1 };
          st.stacks = item.set != null ? item.set : Math.max(Math.min(item.min ?? 0, st.stacks), Math.min(item.max ?? Infinity, st.stacks + (item.add ?? 1)));
          st.until = item.dur ? until : Infinity;
          t.state[item.name] = st;
          break;
        }
        case 'stateClear': delete t.state[item.name]; break;
        /* mark: 적에게 표식을 걸고 그 뒤 아군 전체가 맞힌 횟수를 센다 (일레그 : 붐 앤 쇼크 빙의). markDone 이 need 회에 터진다. */
        case 'mark': (t.marks ||= {})[item.name] = { by: caster, base: t.hitCount, need: atSkill(item.need, skills, skillKey), until }; break;
        /* 탄환 N% 제거 - 남은 탄을 비워 다음 사격 뒤 재장전한다 */
        case 'stealthClear': t.stealthUntil = f - 1; break;
        case 'shieldClear': t.shield = 0; break;
        /* 방금 사격이 그 적에게 준 대미지의 N% 고정 대미지 (에밀리아 S2) */
        case 'echoDmg':
          if (caster.lastShot?.t === t && caster.lastShot.f === f && t.alive) {
            const d = caster.lastShot.dmg * value / 100;
            takeDamage(t, d, f, foe);
            caster.dealt += d;
            t.lastHit = { rid: caster.rid, src: 'skill', f };
          }
          break;
        case 'stigma': caster.stigma = { t, until, sum: 0, cap: value }; t.stigmaRef = caster.stigma; break;
        /* 무기 변경을 버스트가 아닌 다른 시점에 시작 (드레이크 : 그레이트 빌런 '풀 버스트 타임 시작 시 사용 무기 변경') */
        case 'modeStart': startMode(t, f); if (item.dur) t.modeUntil = until; break;
        /* 스킬 N 강제 사용: 그 스킬의 액티브 발동을 지금 한 번 (율리아 애장품 '전투 시작 시 스킬 1 강제 사용') */
        case 'castSkill':
          for (const q of t.procs) if (q.active && q.skill === item.skill) fireProc(t, q, side, foe, f, opts);
          break;
        /* 누적 폭발 스킬: 시전자당 하나 (트로니 'T.Rony 봄버 상태의 적이 없다면') */
        case 'accumBomb':
          if (caster.bomb?.t.alive && caster.bomb.until >= f) break;
          caster.bomb = { t, until, ratio: value, cap: atSkill(item.cap, skills, skillKey), sum: 0 };
          break;
        /* 이름 붙은 상태 유지 시간 N초 ▲ (프리카 앵콜 '퍼포먼스 유지시간 N초 ▲') */
        case 'stateExtend': if (t.state[item.name]?.until >= f && Number.isFinite(t.state[item.name].until)) t.state[item.name].until += Math.round(value * FPS); break;
        /* 보호막 체력 회복 (킬로): 시전자 최대 체력 비례로 지금 보호막을 채운다 */
        case 'shieldHeal': if (t.shield > 0 && t.shieldUntil >= f) t.shield += maxHpOf(caster, f) * value / 100; break;
        case 'ifak': t.ifak = { sum: 0, cap: effectiveAtk(caster, f) * value / 100 * (1 + buffSum(caster, 'ifakUp', f) / 100), until }; break;
        case 'ammoRemove': if (t.st && Number.isFinite(magazineOf(t, f))) t.st.ammo = Math.max(0, t.st.ammo - Math.round(magazineOf(t, f) * value / 100)); break;
        case 'shieldLock': t.shieldLockUntil = Math.max(t.shieldLockUntil ?? -1, until); break;
        case 'tagClear': t.buffs = t.buffs.filter(b => b.tag !== item.name); break;
        case 'chainStack':
          /* 미하라 사슬 감기 중첩 ▲ (최대 20) */
          if (t.chainStack > 0) t.chainStack = Math.min(20, t.chainStack + value);
          break;
        case 'chainAdd':
          /* 포획 사슬 충전 (최대 10) - 남은 사슬은 chainStrike 가 바로 이어서 쏜다 */
          t.chainLeft = Math.min(10, (t.chainLeft ?? 0) + value);
          if (t.chainNext < f) t.chainNext = f;
          break;
        case 'cdReduce':
          /* 액티브 스킬 재사용 시간 N% ▼ - 남은 시간을 전체 재사용 시간의 N% 만큼 당긴다 */
          for (const q of t.procs) {
            if (!q.active || q.skill !== item.target || q.next == null) continue;
            const full = Math.round(atSkill(q.every, t.cfg.skills, q.skill) * FPS);
            q.next = Math.max(f + 1, q.next - Math.round(full * value / 100));
          }
          break;
        case 'ammoDown': pushBuff(t, 'ammoPct', -value, until, key && `${caster.rid}:${key}`, atSkill(item.stack, skills, skillKey)); break;
        case 'chargeSpd': case 'ammoPct': case 'reloadSpd': case 'pellets': case 'ammoFlat': case 'rofUp':
          /* 사격 규칙(chargeStack 등)이 이미 센 자기 차지 속도 스택은 다시 넣지 않는다 (레드 후드·에밀리아·라플라스 : 얼티밋 히어로) */
          if (item.kind === 'chargeSpd' && t === caster && (caster.rule.chargeStack || caster.rule.chargeAfterFirst || caster.rule.chargeRamp)) break;
          pushBuff(t, item.kind, value, until, key && `${caster.rid}:${key}`, atSkill(item.stack, skills, skillKey));
          break;
        case 'ammoAdd': case 'ammoAddPct': {
          /* 탄환 충전 N발 / 최대 장탄의 N% - 최대 장탄을 넘지 않는다 */
          if (!t.st) break;
          const max = magazineOf(t, f);
          t.st.ammo = Math.max(0, Math.min(max, t.st.ammo + (item.kind === 'ammoAdd' ? Math.round(value) : Math.round(max * value / 100))));
          break;
        }
        /* 명중률 증감은 아레나에서 맞는 탄 수를 바꾸지 않는다(모든 탄 명중). '명중률 증가 상태라면' 조건용으로만 남긴다. */
        case 'accuracyDown': pushBuff(t, 'accuracy', -value, until, key && `${caster.rid}:${key}`, atSkill(item.stack, skills, skillKey)); break;
        case 'healGivenDown': pushBuff(t, 'healGiven', -value, until, key && `${caster.rid}:${key}`); break;
        case 'healDown': pushBuff(t, 'healUp', -value, until, key && `${caster.rid}:${key}`); break;
        case 'healShare': t.healShareUntil = Math.max(t.healShareUntil ?? -1, until); break;
        case 'shareCover': t.shareCoverUntil = Math.max(t.shareCoverUntil ?? -1, until); break;
        case 'chargeDownImmune': t.chargeDownImmuneUntil = Math.max(t.chargeDownImmuneUntil ?? -1, until); break;
        /* 버스트 게이지 충전 속도 ▲: 충전 1회마다 시전자 기본 충전량의 N% 를 더한다 (아니스 : 스타 aura 와 같은 기준) */
        case 'gaugeSpd': pushBuff(t, 'gaugeFlat', caster.d.rate * value / 100, until, key && `${caster.rid}:${key}`); break;
        case 'burstCdDown': case 'burstCdUp':
          if (t.burstReadyAt != null) t.burstReadyAt += (item.kind === 'burstCdUp' ? 1 : -1) * Math.round(value * FPS);
          break;
        case 'stackDown':
          /* 중첩 가능 해로운 효과 중첩량 N개 ▼ */
          for (const b of t.buffs) {
            if (b.max > 1 && b.until >= f && (b.base < 0 || b.kind === 'vuln')) { b.stacks = Math.max(1, b.stacks - Math.round(value)); b.value = b.base * b.stacks; }
          }
          break;
        case 'cleanse': {
          /* 해로운 효과 해제 N개: 최근에 걸린 해로운 버프부터 지운다 */
          let left = Math.round(value || 1);
          for (let k = t.buffs.length - 1; k >= 0 && left > 0; k--) {
            const b = t.buffs[k];
            if (b.until >= f && (b.value < 0 || b.kind === 'vuln')) { t.buffs.splice(k, 1); left -= 1; }
          }
          if (left > 0 && t.stunUntil >= f) t.stunUntil = f - 1;
          break;
        }
        case 'chargeFix': case 'warmUp': case 'pelletFix':
          pushBuff(t, item.kind, value, until, key && `${caster.rid}:${key}`);
          if (item.shots) { const b = t.buffs.find(x => x.key === `${caster.rid}:${key}`) || t.buffs[t.buffs.length - 1]; b.shotsLeft = Math.round(atSkill(item.shots, skills, skillKey)); }
          break;
        case 'chargeImmune': t.chargeImmuneUntil = Math.max(t.chargeImmuneUntil ?? -1, until); break;
        /* 시전자 기준 차지 속도 N% ▲: 시전자의 지금 차지 프레임 x N% 를 받는 니케의 차지에서 뺀다 (리버렐리오·앨리스 S1) */
        case 'chargeCaster': {
          const own = caster.st?.chargeNow?.() || caster.d.charge || 0;
          pushBuff(t, 'chargeCasterF', own * value / 100, until, key && `${caster.rid}:${key}`);
          break;
        }
        case 'hpCost':
          /* 현재 체력 N% ▼ - 자기 체력을 깎지만 이것으로 쓰러지지는 않는다 */
          t.hp = Math.max(1, t.hp - maxHpOf(t, f) * value / 100);
          break;
        case 'stackUp':
          /* 중첩 가능 이로운 효과 중첩량 N개 ▲ - 걸려 있는 중첩형 버프를 최대 중첩까지 올린다 */
          for (const b of t.buffs) {
            if (b.max > 1 && b.until >= f && b.base > 0) { b.stacks = Math.min(b.max, b.stacks + Math.round(value)); b.value = b.base * b.stacks; }
          }
          break;
        case 'reduceFrom': case 'beatsAlso':
          /* '{코드} 코드 적으로부터 받는 대미지 N% ▼' */
          t.buffs.push({ kind: item.kind, element: item.element, value, until });
          break;
        case 'coverMaxCaster': {
          /* 시전자 최대 체력 비례 엄폐물 최대 체력 ▲ (베이) */
          const add = maxHpOf(caster, f) * value / 100;
          t.coverMax += add;
          t.cover += add;
          t.buffs.push({ kind: 'coverMaxFlat', value: add, until });
          break;
        }
        case 'healStore':
          /* 초과 받는 체력 회복량 저장 ('시전자 기준 최대 체력 N% 까지' = 시전자 기본 최대 체력) - 넘친 회복을 보호막처럼 쌓는다 */
          t.store = { cap: caster.stats.hp * value / 100, until };
          break;
        case 'revive':
          /* 전투불능 아군 부활 - 체력 N% 로 다시 싸우고 사격을 새로 시작한다 */
          if (t.alive) break;
          t.alive = true;
          t.downCounted = false;
          t.deathFrame = null;
          t.hp = maxHpOf(t, f) * value / 100;
          t.newStream?.(f + 1);
          side.events.push({ f, pos: t.pos, kind: 'revive' });
          break;
        case 'dot': {
          /* perTargetState: 대상의 그 상태 중첩 수를 곱한다 (마스트 폭풍 = 해풍 중첩 복사). plain: 지속 대미지가 아닌 1초 간격 대미지 */
          const k = item.perTargetState ? (t.state[item.perTargetState]?.until >= f ? t.state[item.perTargetState].stacks : 0) : 1;
          if (k > 0) t.dots.push({ att: caster, side, foe, pct: value * k / 100, next: f + DOT_INTERVAL, until, plain: !!item.plain });
          break;
        }
        case 'heal': t.healedBy = caster; restore(t, (maxHpOf(caster, f) * value) / 100 * healGiven(caster, f), f); break;
        /* 최대 체력이 가장 높은 아군 1기의 최대 체력 복제 N% (신 S1) */
        case 'maxHpCopy': {
          const top = Math.max(...side.slots.filter(x => x?.alive).map(x => maxHpOf(x, f)));
          const before = maxHpOf(t, f);
          pushBuff(t, 'maxHpFlat', top * value / 100, until, key && `${caster.rid}:${key}`, 1);
          t.hp += Math.max(0, maxHpOf(t, f) - before);
          break;
        }
        case 'hot':
          t.hots.push({ amount: (maxHpOf(caster, f) * value) / 100 * healGiven(caster, f), next: f + DOT_INTERVAL, until, by: caster });
          break;
        case 'shield':
          /* shieldUp: 다음 보호막 체력 ▲ (델타 : 닌자 시프 버스트) */
          t.shield = Math.max(t.shield, (maxHpOf(caster, f) * value) / 100 * (1 + buffSum(t, 'shieldUp', f) / 100));
          t.buffs = t.buffs.filter(b => b.kind !== 'shieldUp');   // '다음 보호막' 은 한 번 쓰면 끝난다
          t.shieldUntil = Math.max(t.shieldUntil, until);
          t.shieldedAt = f;
          break;
        case 'sharedShield': {
          const own = side.slots.includes(t) ? side : foe;
          own.shared = Math.max(own.shared, (maxHpOf(caster, f) * value) / 100);
          own.sharedUntil = Math.max(own.sharedUntil, until);
          for (const x of own.slots) if (x?.alive) x.shieldedAt = f;
          break;
        }
        case 'stun': t.stunUntil = Math.max(t.stunUntil, until); break;
        case 'invuln': t.invulnUntil = Math.max(t.invulnUntil, until); break;
        case 'taunt':
          /* 적에게 건 도발은 그 적만 시전자를 쏜다 (노아 S2 '명중 대상에게 도발').
             자신·아군에게 건 도발('주목 : 적 전체 도발')은 상대 전체가 시전자를 쏜다. */
          /* 받은 시점(tauntedAt·tauntFrom)은 '마지막에 받은 도발·주목이 이긴다' 판정에 쓴다. */
          if (foe.slots.includes(t)) {
            t.tauntedBy = caster;
            t.tauntedUntil = until;
            t.tauntedAt = f;
          } else {
            caster.tauntUntil = Math.max(caster.tauntUntil, until);
            caster.tauntFrom = f;
          }
          break;
        /* 공격력이 가장 높은 아군 1기의 공격력 복제 N% (길티 '빌려 갈게에….') */
        case 'atkCopy': {
          const top = Math.max(...side.slots.filter(x => x?.alive && x !== t).map(x => effectiveAtk(x, f)), 0);
          pushBuff(t, 'atkFlat', top * value / 100, until, key && `${caster.rid}:${key}`, atSkill(item.stack, skills, skillKey) || 1);
          break;
        }
        case 'atkCaster': {
          /* 시전자 기준 공격력 - 시전자의 기본 공격력 기준 (공증 옵션·버프 제외). 중첩 상태 수만큼 곱할 수 있다 (perState) */
          const scale = item.perState ? (caster.state[item.perState]?.stacks || 0) : 1;
          pushBuff(t, 'atkFlat', (caster.stats.atkBase ?? caster.stats.atk) * value * scale / 100, until, key && `${caster.rid}:${key}`, atSkill(item.stack, skills, skillKey) || 1);
          break;
        }
        default:
          pushBuff(t, item.kind, value, until, key && `${caster.rid}:${key}`, atSkill(item.stack, skills, skillKey));
          /* '[N발 유지]' - 풀 차지 사격 N발 뒤 끝난다 (fireShot 이 센다) */
          if (item.shots) {
            const b = t.buffs.find(x => x.key === (key && `${caster.rid}:${key}`)) || t.buffs.at(-1);
            b.shotsLeft = Math.round(atSkill(item.shots, skills, skillKey));
          }
          if (item.perState && item.kind !== 'atkCaster') {
            const b = t.buffs.find(x => x.key === (key && `${caster.rid}:${key}`)) || t.buffs.at(-1);
            b.perState = item.perState;
            b.perDiv = item.perDiv;
          }
      }
      /* tag: 이름 붙은 상태가 풀리면 같이 지울 버프 (tagClear) */
      if (item.tag && key) for (const b of t.buffs) if (b.key === `${caster.rid}:${key}`) b.tag = item.tag;
    }
  });
}

function blockTargets(block, caster, side, foe, shotTargets, f = 0) {
  if (block.to === 'deadHighestAtk' || block.to === 'deadAll') return allyTargets(block, caster, side.slots, f);
  if (ALLY_TO.has(block.to)) return allyTargets(block, caster, side.slots.filter(x => x?.alive), f);
  const picked = pickEnemies(block, caster, side, foe, shotTargets, f);
  /* 대상을 고르는 스킬(공격력이 가장 높은 적 등)도 도발을 따라 도발한 니케를 맨 앞에 둔다. 무작위·적 전체·명중 대상은 그대로다. */
  if (['enemyHighestAtk', 'enemyHighestHp', 'enemyHighestCurHp', 'enemyLowestHp', 'enemyN'].includes(block.to) && !block.random) {
    const taunter = tauntTarget(caster, foe, f);
    if (taunter && !picked.includes(taunter)) return [taunter, ...picked].slice(0, Math.max(1, picked.length));
    if (taunter) return [taunter, ...picked.filter(x => x !== taunter)];
  }
  return picked;
}

function pickEnemies(block, caster, side, foe, shotTargets, f) {
  const alive = foe.slots.filter(x => x?.alive);
  const n = Math.max(1, Math.round(atSkill(block.n, caster.cfg.skills, block.skill) || 1));
  switch (block.to) {
    case 'enemyAll': return alive;
    case 'hit': return block.primary ? (shotTargets || alive).slice(0, 1) : (shotTargets || alive);
    /* hitNear: 명중 대상과 양옆 적 (일레그 '대상과 주변의 적 2기에게') */
    case 'hitNear': {
      const p0 = (shotTargets || alive)[0];
      return p0 ? alive.filter(x => Math.abs(x.pos - p0.pos) <= 1).sort((a, b) => (a === p0 ? -1 : b === p0 ? 1 : a.pos - b.pos)) : [];
    }
    case 'enemyHighestAtk': return [...alive].sort((a, b) => effectiveAtk(b, f) - effectiveAtk(a, f) || a.pos - b.pos).slice(0, n);
    case 'enemyHighestHp': return [...alive].sort((a, b) => maxHpOf(b, f) - maxHpOf(a, f) || a.pos - b.pos).slice(0, n);
    case 'enemyLowestHp': return [...alive].sort((a, b) => a.hp - b.hp || a.pos - b.pos).slice(0, n);
    case 'enemyHighestCurHp': return [...alive].sort((a, b) => b.hp - a.hp || a.pos - b.pos).slice(0, n);
    case 'enemyLowestDef': return [...alive].sort((a, b) => a.stats.def - b.stats.def || a.pos - b.pos).slice(0, n);
    case 'enemyHighestDef': return [...alive].sort((a, b) => b.stats.def - a.stats.def || a.pos - b.pos).slice(0, n);
    default: {
      /* extraTargets: 적용 대상 수 ▲ 버프 (레이 '섬멸 태세 추가 효과 적용 대상 1 ▲') */
      const count = Math.max(1, Math.round(atSkill(block.n, caster.cfg.skills, block.skill)) + (block.extraTargets ? Math.round(buffSum(caster, block.extraTargets, f)) : 0));
      /* '무작위 적 N기' - 시드 난수로 뽑는다 (같은 시드면 같은 결과, 채점 표본마다 시드가 다르다) */
      if (block.random && side.rand) {
        const pool = [...alive];
        for (let i = pool.length - 1; i > 0; i--) {
          const j = Math.floor(side.rand() * (i + 1));
          [pool[i], pool[j]] = [pool[j], pool[i]];
        }
        return pool.slice(0, count);
      }
      const sorted = block.prefer
        ? [...alive].sort((a, b) => Number(b.d.cls === block.prefer) - Number(a.d.cls === block.prefer) || a.pos - b.pos)
        : alive;
      return sorted.slice(0, count);
    }
  }
}

/* 발동 조건 (build_arena.py 의 cond / 효과별 when).
   selfHpBelow / selfHpAbove (%), fb (풀 버스트 타임 중), noFb, state: [이름, 최소 중첩], stateBelow: [이름, 미만], notState: 이름, buff: 종류.
   alive (시전자 생존), enemiesAtMost / enemiesAtLeast (살아 있는 적 수). */
function condOk(sl, c, f, side) {
  if (!c) return true;
  const ratio = sl.hp / maxHpOf(sl, f) * 100;
  const v = x => atSkill(x, sl.cfg.skills, c.skill);
  if (c.selfHpBelow != null && !(ratio <= v(c.selfHpBelow))) return false;
  if (c.selfHpAbove != null && !(ratio >= v(c.selfHpAbove))) return false;
  if (c.fb && !(side.fbUntil >= f && side.fullBurst != null)) return false;
  if (c.noFb && side.fbUntil >= f && side.fullBurst != null) return false;
  if (c.alive && !sl.alive) return false;
  if (c.mode && !inMode(sl, f)) return false;
  if (c.noMode && inMode(sl, f)) return false;
  if (c.stealth && !(sl.stealthUntil >= f)) return false;
  if (c.shield && !(sl.shieldUntil >= f && sl.shield > 0)) return false;
  if (c.noShield && sl.shieldUntil >= f && sl.shield > 0) return false;
  if (c.noBurstWithin != null && sl.castAt != null && f - sl.castAt <= c.noBurstWithin) return false;
  /* otherCls: 자신을 제외한 그 클래스 아군이 있는지 (델타 : 닌자 시프 '방어형 아군이 없다면') */
  if (c.otherCls != null && side.slots.some(x => x && x !== sl && x.d.cls === c.otherCls) !== !!c.otherClsHas) return false;
  /* taunting: 주목(적 전체 도발) 상태 */
  if (c.taunting && !(sl.tauntUntil >= f)) return false;
  /* healedByOther: 방금 받은 회복이 자신이 쓴 것이 아니다 (백학 '자신이 사용한 회복 효과가 아니라면') */
  if (c.healedByOther && sl.healedFrom === sl) return false;
  if (c.squadMate && !side.slots.some(x => x && x !== sl && x.d.squad && x.d.squad === sl.d.squad)) return false;
  if (c.decoy && !(sl.decoy > 0)) return false;
  if (c.undying && !(sl.undyingUntil >= f)) return false;
  if (c.coverAlive && !(sl.cover > 0)) return false;
  /* noCoverBroken: 엄폐물이 파괴된 아군이 없을 때 (릴리 버스트) */
  if (c.noCoverBroken && side.slots.some(x => x?.alive && x.cover <= 0)) return false;
  if (c.coverBroken && !(sl.cover <= 0)) return false;
  if (c.teamHas && !side.slots.some(x => x?.alive && x.rid === c.teamHas)) return false;
  if (c.teamLacks && side.slots.some(x => x?.alive && x.rid === c.teamLacks)) return false;
  if (c.burstWithin != null && !(sl.castAt != null && f - sl.castAt <= c.burstWithin)) return false;
  if (c.otherStep != null) {
    /* 자신을 제외한 기본 버스트 단계가 Step N 인 아군이 있는지 (아니스 : 스타 스쿼드 구성) */
    const has = side.slots.some(x => x && x !== sl && x.d.step === c.otherStep);
    if (has !== !!c.otherStepHas) return false;
  }
  if (c.stateExact) {
    const st = sl.state[c.stateExact[0]];
    if ((st && st.until >= f ? st.stacks : 0) !== c.stateExact[1]) return false;
  }
  if (c.state) {
    const st = sl.state[c.state[0]];
    if (!st || st.until < f || st.stacks < (c.state[1] ?? 1)) return false;
  }
  if (c.stateBelow) {
    const st = sl.state[c.stateBelow[0]];
    if ((st && st.until >= f ? st.stacks : 0) >= c.stateBelow[1]) return false;
  }
  /* buff: 그 종류 버프가 걸려 있는지 (모더니아 '명중률 증가 상태라면') */
  if (c.buff && !(buffSum(sl, c.buff, f) > 0)) return false;
  if (c.noBuff && buffSum(sl, c.noBuff, f) > 0) return false;
  /* states: 여러 상태를 모두 가져야 한다 [[이름, 최소 중첩], ...] */
  if (c.states && !c.states.every(([n, k]) => sl.state[n]?.until >= f && sl.state[n].stacks >= (k ?? 1))) return false;
  if (c.notState) {
    const st = sl.state[c.notState];
    if (st && st.until >= f && st.stacks > 0) return false;
  }
  /* 전투불능 아군 수 (라푼젤 : 생츄어리 '전투 불능 아군 수량 별 효과') */
  const down = side.slots.filter(x => x && !x.alive).length;
  if (c.deadAtLeast != null && down < c.deadAtLeast) return false;
  if (c.deadAtMost != null && down > c.deadAtMost) return false;
  const foes = side.foe?.slots.filter(x => x?.alive).length;
  if (c.enemiesAtMost != null && foes > c.enemiesAtMost) return false;
  /* enemyElement: 그 코드 적이 있다면 (퀸(마코토) '풍압 코드 적이 있다면') */
  if (c.enemyElement && !side.foe?.slots.some(x => x?.alive && x.d.element === c.enemyElement)) return false;
  if (c.enemiesAtLeast != null && foes < c.enemiesAtLeast) return false;
  return true;
}

function fireProc(sl, p, side, foe, f, opts, shotTargets) {
  if (p.afterBurst && sl.castAt == null) return;
  if (p.limit != null && p.fired >= atSkill(p.limit, sl.cfg.skills, p.skill)) return;
  if (p.coolUntil >= f) return;
  if (!condOk(sl, p.cond, f, side)) return;
  let targets = blockTargets(p, sl, side, foe, shotTargets, f);
  /* 대상 상태 조건: targetIf { stunned, state: 이름, notState: 이름 } */
  if (p.targetIf) {
    const ti = p.targetIf;
    targets = targets.filter(t => (!ti.stunned || t.stunUntil >= f) && (!ti.chained || t.chainStack > 0)
      && (!ti.state || (t.state[ti.state]?.until >= f && t.state[ti.state].stacks > 0)) && (!ti.element || t.d.element === ti.element)
      && (!ti.notState || !(t.state[ti.notState]?.until >= f && t.state[ti.notState].stacks > 0)));
    if (!targets.length) return;
  }
  if (p.hitIf && !(shotTargets || []).some(t => t.state[p.hitIf]?.until >= f && t.state[p.hitIf].stacks > 0)) return;
  /* hitIfN: 맞힌 적이 그 상태를 N중첩 이상 가졌을 때 (프림 '대상이 잠 옴 최대 중첩 상태라면 자신에게') */
  if (p.hitIfN && !(shotTargets || []).some(t => t.state[p.hitIfN[0]]?.until >= f && t.state[p.hitIfN[0]].stacks >= p.hitIfN[1])) return;
  /* hitElement: 맞힌 적이 그 코드일 때만 (이브 '대상이 전격 코드라면 자신에게') */
  if (p.hitElement && !(shotTargets || []).some(t => t.d.element === p.hitElement)) return;
  /* '체력 N% 이하라면 대상에게' - 조건에 맞는 대상만 */
  if (p.targetHpBelow) {
    const thr = atSkill(p.targetHpBelow, sl.cfg.skills, p.skill);
    targets = targets.filter(t => t.hp / maxHpOf(t, f) * 100 <= thr);
    if (!targets.length) return;
  }
  if (!targets.length && p.needTarget) return;
  p.fired += 1;
  if (p.cool) p.coolUntil = f + Math.round(atSkill(p.cool, sl.cfg.skills, p.skill) * FPS) - 1;
  buffOwner = p.cond?.aliveOnly ? sl : null;
  hitProcNow = p.to === 'hit';
  try { applyItems(sl, targets, p.items, f, side, foe, opts, p.skill, `p${p.id}`, p.to === 'enemyN'); } finally { buffOwner = null; hitProcNow = false; }
  logSkill(side, sl, f, p.skill, `p${p.id}`, p.items);
  /* 액티브 스킬(재사용 시간마다 자동 발동)이 터지면 '스킬 N 발동 시' 를 부른다 */
  if (p.active) {
    for (const q of sl.procs) if (q.on === 'skillCast' && q.castSkill === p.skill) fireProc(sl, q, side, foe, f, opts);
  }
}

const isHidden = (t, f) => t.hidden[f] === 1 || t.stunUntil >= f;

function hitCover(sl, t, pct, f, side, opts, how = {}) {
  /* coverDef 버프: 엄폐물 방어력 N% ▲ (솔져 O.W. S2) */
  const base = Math.max(1, effectiveAtk(sl, f) - (how.ignoreDef ? 0 : t.coverDef * (1 + buffSum(t, 'coverDef', f) / 100)));
  t.coverHitBy = sl; t.coverHitF = f;
  const dmg = base * pct * dealMultiplier(sl, t, f, side, opts, { cover: true, ignoreDef: !!how.ignoreDef });
  t.cover = Math.max(0, t.cover - dmg);
  if (curAttack) curAttack.cover += dmg;
  opts.onCover?.({ f, att: sl, tgt: t, dmg });
  /* '엄폐물 피격 시' (슈가 S1) - chance 는 기댓값으로 쌓는다 */
  for (const p of t.procs) {
    if (p.on !== 'coverHit') continue;
    if (p.chance) { p.seen += atSkill(p.chance, t.cfg.skills, p.skill) / 100; if (p.seen < 1) continue; p.seen -= 1; }
    fireProc(t, p, side.foe || {}, side, f, opts, [sl]);
  }
  /* 영상 기록과 맞추면 엄폐물에 막힌 평타도 그 니케의 대미지 기록에는 들어간다. */
  if (opts.coverCounts ?? true) sl.dealt += dmg;
}

/* 평타가 엄폐물에 막혔으면 true. 숨어 있을 때 일반 탄은 엄폐물만, 관통은 엄폐물과 몸을 함께 맞힌다.
   로켓 폭발은 숨었는지와 상관없이 엄폐물과 몸을 각각 맞힌다 (nikke.gg 아레나 메커니즘). */
function coverTakes(sl, t, pct, f, side, opts, pierce = piercing(sl, f)) {
  if (t.invulnUntil >= f || t.cover <= 0) return false;
  if (sl.d.splash) {
    hitCover(sl, t, pct, f, side, opts);
    return false;
  }
  if (!isHidden(t, f)) {
    /* 진단용 opts.exposedCover = {q, block}: 숨지 않은 대상에게 쏜 일반 탄의 q 몫이 엄폐물에도 맞는다 (block: 그만큼 몸 대미지에서 뺀다) */
    /* 진단용 opts.pierceCover: 관통탄은 숨지 않은 대상 앞 엄폐물도 같은 대미지로 맞힌다 */
    if (opts.pierceCover && pierce) { hitCover(sl, t, pct, f, side, opts); return false; }
    const ex = opts.exposedCover;
    if (!ex?.q) return false;
    hitCover(sl, t, pct * ex.q, f, side, opts);
    return ex.block ? 1 - ex.q : false;
  }
  hitCover(sl, t, pct, f, side, opts);
  return !pierce;
}

function fireShot(sl, e, side, foe, f, opts, gain = 0) {
  const targets = resolveTargets(sl, foe, f);
  /* '풀 차지 시' 는 차지가 다 찬 순간이라 그 사격 대미지보다 먼저 건다 */
  if (!e?.streamPct && (inMode(sl, f) ? sl.d.mode.fullCharge > 100 : sl.d.charge > 0))
    for (const p of sl.procs) if (p.on === 'fullCharge') fireProc(sl, p, side, foe, f, opts, targets);
  const pct = (e?.streamPct ?? shotPercent(sl, f)) * (e?.pelletMul || 1);
  const count = sl.d.weapon === 'RL' || !e ? 1 : e.units;
  /* '풀 차지 시' 관통 버프(스노우 화이트 : 헤비암즈 S2)까지 들어간 뒤 정한다 */
  const pierce = piercing(sl, f);
  /* 게이지는 맞은 수만큼 차지만 대미지 칸 수는 따로 정할 수 있다 (홍련 : 신살은 맞힌 엄폐물까지 게이지에 든다). */
  newAttack();
  /* 진단용 opts.onAttack: 사격 한 번의 입력과 결과(엄폐물·분신·보호막·몸 대미지, 게이지)를 같은 공격 번호로 묶는다 */
  const rec = opts.onAttack ? { id: attackId, f, att: sl, pos: sl.pos, rid: sl.rid, weapon: sl.d.weapon, aim: wantedOf(sl, foe),
    targets: targets.map(t => t.pos), blocked: [], bullets: e ? e.bullets || 0 : 1, units: e?.units ?? 0, pierce, pct,
    critRate: critRateOf(sl, f, { normal: true }), cover: 0, decoy: 0, shield: 0, shared: 0, body: 0, gauge: gain } : null;
  curAttack = rec;
  const reach = sl.rule.damageTargets ? (inMode(sl, f) ? sl.rule.damageTargets[1] : sl.rule.damageTargets[0]) : targets.length;
  /* RL 게이지는 폭발에 실제로 맞은 니케 수만큼 찬다 (맞은 대상 x 2 단위). 실측 단위(hits)를 둔 니케는 그 값을 쓴다. */
  if (e && sl.d.weapon === 'RL' && e.units > 0 && !e.streamPct && !inMode(sl, f)
      && sl.rule.hits == null && !sl.rule.pattern && !sl.rule.seq) {
    /* 공용 보호막이 켜져 있으면 폭발이 여럿을 덮어도 피사체 하나다. 디코이는 따로 맞는 오브젝트라 하나 더 센다. */
    const subjects = sharedOn(foe, f) ? Math.min(1, targets.length) : targets.length + targets.filter(t => t.decoy > 0).length;
    const ratio = subjects / wantedOf(sl, foe).length;
    if (ratio !== 1) {
      const adj = (e.gain + side.aura * e.units) * (ratio - 1);
      side.gainNow[sl.pos] += adj;
      if (rec) rec.gauge += adj;
    }
  }
  targets.forEach((t, i) => {
    if (i >= reach) {
      t.hitCount += count;
      t.hitNow = (t.hitNow || 0) + count;
      return;
    }
    t.hitCount += count;
    const ct = coverTakes(sl, t, pct, f, side, opts, pierce);
    if (ct === true) { rec?.blocked.push(t.pos); return; }
    /* 엄폐물만 맞은 사격은 피격 횟수(홍련·자칼 반격 게이지)에 넣지 않는다 */
    t.hitNow = (t.hitNow || 0) + count;
    /* 일반 공격을 방어력 무시 대미지로 적용 (은화 : 택티컬 업 카모플라쥬) */
    strike(sl, t, typeof ct === 'number' ? pct * ct : pct, f, side, foe, opts, { normal: true, src: 'shot', pierce, ignoreDef: buffSum(sl, 'ignoreDefNormal', f) > 0 });
  });
  attackId = null;
  curAttack = null;
  if (rec) opts.onAttack(rec);
  sl.shots += 1;
  const mode = inMode(sl, f);
  const full = e?.streamPct ? false : mode ? sl.d.mode.fullCharge > 100 : sl.d.charge > 0;
  /* '[N발 유지]' 버프는 사격마다 하나씩 줄어 0 이 되면 끝난다 */
  for (const b of sl.buffs) if (b.shotsLeft > 0 && b.until >= f && --b.shotsLeft === 0) b.until = f;
  /* 최대 장탄을 다 쓰면 재장전이 끝나는 시점에 '재장전 완료 시' 가 터진다. */
  if (e?.last) {
    sl.reloadAt = f + Math.max(1, Math.round(sl.d.reload * FPS * (1 - ((sl.cfg.reloadPct || 0) + buffSum(sl, 'reloadSpd', f)) / 100)));
    sl.aimReset = true;   // 재장전하면 다음 사격 때 대상을 처음부터 다시 고른다
  }
  for (const p of sl.procs) {
    let go = false;
    switch (p.on) {
      case 'fullHit': case 'fullShot': go = full; break;
      case 'modeShot': go = mode; break;
      case 'everyShot':
        /* '공격 시 N% 확률로' 는 기댓값으로 쌓아 1 이 되면 발동 */
        if (p.chance) { p.seen += atSkill(p.chance, sl.cfg.skills, p.skill) / 100; if (p.seen >= 1) { p.seen -= 1; go = true; } }
        else go = true;
        break;
      case 'pelletHits': {
        /* 펠릿 N회 명중 - 샷건 한 발의 펠릿 수만큼 센다 */
        p.seen += (e?.units || 1) * targets.length;
        const every = Math.max(1, atSkill(p.every, sl.cfg.skills, p.skill));
        if (p.seen >= every) { p.seen -= every; go = true; }
        break;
      }
      case 'last': go = !!e?.last; break;
      case 'critHits': {
        /* 크리티컬 N회 명중 - 크리티컬 확률 기댓값으로 센다. */
        p.seen += targets.length * critRateOf(sl, f, { normal: true });
        const every = Math.max(1, atSkill(p.every, sl.cfg.skills, p.skill));
        if (p.seen >= every) { p.seen -= every; go = true; }
        break;
      }
      case 'fullEvery': case 'everyShots': {
        if (p.on === 'fullEvery' && !full) break;
        if (p.streamOnly && !e?.streamPct) break;
        if (p.afterBurst && sl.castAt == null) break;
        /* countIf: 조건(상태)이 꺼져 있으면 세지 않고 처음부터 다시 센다 (추억 남기기 해제 시 초기화) */
        if (p.countIf && !condOk(sl, p.cond, f, side)) { p.seen = p.seen0 || 0; break; }
        p.seen += 1;
        const every = Math.max(1, Math.round(atSkill(p.every, sl.cfg.skills, p.skill)));
        if (p.seen >= every) {
          p.seen = 0;
          go = true;
        }
        break;
      }
      default:
    }
    if (go) fireProc(sl, p, side, foe, f, opts, targets);
  }
}

/* 사슬: 전투 시작 후 정해진 간격으로 한 개씩 쏘아 맞은 적에 지속 대미지가 쌓인다. */
function chainStrike(sl, side, foe, f, opts) {
  const c = sl.d.chain;
  const skills = sl.cfg.skills;
  if (sl.chainLeft == null) {
    sl.chainLeft = Math.round(atSkill(c.count, skills, 's1'));
    sl.chainNext = c.first;
  }
  if (sl.chainLeft > 0 && f >= sl.chainNext) {
    const alive = foe.slots.filter(x => x?.alive);
    if (alive.length) {
      const t = alive[sl.rot++ % alive.length];
      strike(sl, t, atSkill(c.hit, skills, 's1') / 100, f, side, foe, opts, { src: 'chain' });
      logSkill(side, sl, f, 's1', 'chain', [], { fx: ['damage', 'debuff'] });
      t.chainStack = Math.min(20, t.chainStack + 1);
      t.chainBy = sl;
      t.chainTick ??= f + DOT_INTERVAL;
    }
    sl.chainLeft -= 1;
    sl.chainNext += c.every;
  }
}

function pullChains(sl, side, foe, f) {
  const skills = sl.cfg.skills;
  for (const t of foe.slots) {
    if (!t?.alive || !t.chainStack) continue;
    t.dots.push({ att: sl, side, foe, pct: (atSkill(sl.d.chain.pull, skills) / 100) * t.chainStack,
      next: f + DOT_INTERVAL, until: f + 600 });
    t.chainStack = 0;
  }
}

function runTicks(side, f, opts) {
  for (const t of side.slots) {
    if (!t?.alive) continue;
    if (t.chainStack && t.chainTick <= f) {
      t.chainTick = f + DOT_INTERVAL;
      const by = t.chainBy;
      const pct = atSkill(by.d.chain.dot, by.cfg.skills, 's1') / 100;
      strike(by, t, pct * t.chainStack, f, side.foe, side, opts, { dot: true, src: 'dot' });
    }
    for (const hot of t.hots) {
      if (hot.next <= f && f <= hot.until) {
        hot.next += DOT_INTERVAL;
        if (hot.cover != null) {
          if (t.cover > 0) { t.cover = Math.min(t.coverMax, t.cover + hot.cover); t.coverHealedAt = f; }
        } else { t.healedBy = hot.by ?? null; restore(t, hot.amount, f); }
      }
    }
    for (const dot of t.dots) {
      if (dot.next <= f && f <= dot.until) {
        dot.next += DOT_INTERVAL;
        strike(dot.att, t, dot.pct, f, dot.side, dot.foe, opts, dot.plain ? { src: 'dot' } : { dot: true, src: 'dot' });
      }
    }
  }
}

function runTimers(side, foe, f, opts) {
  if (side.full != null && f === side.full + 1) fireStage(side, foe, 1, f, opts);
  runTimerSlots(side, foe, f, opts);
  /* 미뤄 둔 B3 버스트 추가 대미지 - 풀 버스트 시작 시 버프(fbStart)가 걸린 뒤 */
  if (side.pendingBonus?.length && side.fullBurst === f) {
    for (const { caster, block, how } of side.pendingBonus) {
      if (!caster.alive) continue;
      const targets = blockTargets({ ...block, skill: 'burst' }, caster, side, foe, null, f);
      applyItems(caster, targets, block.items, f, side, foe, opts, block.skill || 'burst', null, false, how);
    }
    side.pendingBonus = [];
  }
}

function runTimerSlots(side, foe, f, opts) {
  for (const sl of side.slots) {
    /* 어시스터 큐브: 체력 20% 이하가 되면 최대 체력 ▲ 20초, 늘어난 만큼 현재 체력도 는다 (전투 중 1회로 가정) */
    if (sl?.alive && sl.cfg.cubeLowHp && !sl.lowHpCube && sl.hp / maxHpOf(sl, f) <= 0.2) {
      const before = maxHpOf(sl, f);
      sl.buffs.push({ kind: 'maxHp', value: sl.cfg.cubeLowHp, until: f + 20 * FPS });
      sl.hp += maxHpOf(sl, f) - before;
      sl.lowHpCube = true;
    }
    /* 베젤 큐브: 풀 버스트 시작마다 시전자 기준 최대 체력만 ▲ (현재 체력은 그대로), 최대 3중첩 */
    if (sl?.alive && sl.cfg.cubeMaxOnly && side.fullBurst === f)
      pushBuff(sl, 'maxHpFlat', sl.stats.hp * sl.cfg.cubeMaxOnly / 100, Infinity, 'cube:maxOnly', 3);
    /* 인법 IFAK 만료: 충전량만큼 아군 전체 회복 */
    if (sl?.alive && sl.ifak && sl.ifak.until <= f) {
      for (const x of side.slots) if (x?.alive && sl.ifak.sum > 0) restore(x, sl.ifak.sum, f);
      sl.ifak = null;
    }
    /* 낙인 만료 (도로시): 대상이 받은 대미지 누적량(시전자 공격력 x cap% 까지)을 적 전체에 분배 */
    if (sl?.stigma && sl.stigma.until < f) {
      const o = sl.stigma;
      sl.stigma = null;
      o.t.stigmaRef = null;
      const amt = Math.min(o.sum, effectiveAtk(sl, f) * o.cap / 100);
      const live = foe.slots.filter(x => x?.alive && x.invulnUntil < f);
      for (const x of live) { takeDamage(x, amt / live.length, f, foe); x.lastHit = { rid: sl.rid, src: 'stigma', f }; }
      if (live.length) sl.dealt += amt;
    }
    if (!sl?.alive || sl.stunUntil >= f) continue;
    if (sl.d.chain) chainStrike(sl, side, foe, f, opts);
    if (inMode(sl, f) && sl.d.mode.chargeFrames && sl.modeNext != null && f >= sl.modeNext) {
      fireShot(sl, null, side, foe, f, opts);
      const m = sl.d.mode;
      /* 유지 시간이 발 수인 무기 변경 (길티 : 마이티 바니 '유지 시간 : 1발', E.H. 사제 탄창 개수) */
      const shotsMax = m.shots ?? (m.shotsState ? sl.modeShotMax : null);
      if (shotsMax != null && ++sl.modeShotCount >= shotsMax) sl.modeUntil = f;
      /* 무기 변경 탄창이 정해져 있으면(은화 : 택티컬 업 1발) 다 쏠 때마다 재장전하고, 재장전 시점의 최대 장탄으로 다시 채운다 */
      let reload = 0;
      if (sl.modeAmmo != null && --sl.modeAmmo <= 0) {
        reload = Math.max(1, Math.round(sl.d.reload * FPS * (1 - ((sl.cfg.reloadPct || 0) + buffSum(sl, 'reloadSpd', f)) / 100)));
        sl.modeAmmo = modeMagazine(sl, m.ammo, f);
      }
      sl.modeNext = f + modeCharge(sl, f) + RECOVER + reload;
    }
    for (const p of sl.procs) {
      if (p.on === 'start' && f === 0) fireProc(sl, p, side, foe, f, opts);
      else if (p.on === 'fbStart' && side.fullBurst === f) fireProc(sl, p, side, foe, f, opts);
      else if (p.on === 'fbEnd' && side.fullBurst != null && side.fbUntil === f) fireProc(sl, p, side, foe, f, opts);
      else if (p.on === 'reloadDone' && sl.reloadAt === f) fireProc(sl, p, side, foe, f, opts);
      else if (p.on === 'shieldEnd') {
        /* 보호막이 깨지거나 끝나는 순간 (레이블 '망상 상태 종료 시') */
        const has = sl.shield > 0 && sl.shieldUntil >= f;
        if (p.had && !has) fireProc(sl, p, side, foe, f, opts);
        p.had = has;
      }
      else if (p.on === 'markDone') {
        for (const t of foe.slots) {
          const mk = t?.marks?.[p.mark];
          if (!mk || mk.by !== sl) continue;
          if (!t.alive || mk.until < f) { delete t.marks[p.mark]; continue; }
          if (t.hitCount - mk.base >= mk.need) { delete t.marks[p.mark]; fireProc(sl, p, side, foe, f, opts, [t]); }
        }
      }
      /* 버스트 사용 N초 뒤 (아스카 : WILLE 섬멸 태세 종료 시 섬멸) */
      else if (p.on === 'burstDelay' && sl.castAt != null && f === sl.castAt + Math.round(atSkill(p.delay, sl.cfg.skills, p.skill) * FPS)) fireProc(sl, p, side, foe, f, opts);
      else if (p.on === 'hpBelow') {
        /* 지켜보는 아군(watch: self | 대상 고르기 규칙) 중 체력 비율이 기준 이하인 첫 니케에게 */
        const thr = atSkill(p.below, sl.cfg.skills, p.skill);
        const pool = p.watch === 'self' ? [sl]
          : allyTargets({ to: p.watch === 'neighbors' ? 'neighbors' : 'allyFilter', filter: p.watchFilter, excludeSelf: p.watchExcludeSelf },
            sl, side.slots.filter(x => x?.alive), f);
        /* edge: '체력 N% 이하 도달 시' - 기준 위에 있던 아군이 기준에 닿는 순간만 (100% 는 가득 찬 상태에서 깎이는 순간) */
        const above = t => (thr >= 100 ? t.hp >= maxHpOf(t, f) - 1e-6 : t.hp / maxHpOf(t, f) * 100 > thr);
        p.armed ??= {};
        const hit = p.edge
          ? pool.find(t => t.alive && p.armed[t.pos] && !above(t))
          : pool.find(t => t.alive && t.hp / maxHpOf(t, f) * 100 <= thr && !(p.onceEach && t.state[`hp:${sl.rid}:${p.id}`]));
        if (p.edge) for (const t of pool) p.armed[t.pos] = above(t);
        if (hit) {
          const before = p.fired;
          fireProc(sl, p, side, foe, f, opts, [hit]);
          if (p.fired > before && p.onceEach) hit.state[`hp:${sl.rid}:${p.id}`] = { stacks: 1, until: Infinity };
        }
      }
      else if (p.on === 'lethal' && p.pending) {
        p.pending = false;
        fireProc(sl, p, side, foe, f, opts);
      }
      else if (p.on === 'coverHealed' && sl.coverHealedAt != null && sl.coverHealedAt > (p.lastAt ?? -1)) {
        p.lastAt = sl.coverHealedAt;
        fireProc(sl, p, side, foe, f, opts);
      }
      else if ((p.on === 'healed' && sl.healedAt != null && sl.healedAt > (p.lastAt ?? -1))
        || (p.on === 'shielded' && sl.shieldedAt != null && sl.shieldedAt > (p.lastAt ?? -1))) {
        /* '회복 효과 적용 시'·'보호막 적용 시' - 자신이 받은 뒤 다음 프레임에 한 번 */
        p.lastAt = p.on === 'healed' ? sl.healedAt : sl.shieldedAt;
        fireProc(sl, p, side, foe, f, opts);
      }
      else if (p.on === 'hpFull') {
        /* '양 옆 아군 중 1기가 최대 체력 도달 시' - 체력이 최대 아래였다가 최대가 되는 순간 (시작 시 가득 찬 것은 세지 않는다) */
        const pool = allyTargets({ to: 'neighbors' }, sl, side.slots.filter(x => x?.alive), f);
        p.notFull ??= {};
        let hit = null;
        for (const t of pool) {
          const full = t.hp >= maxHpOf(t, f) - 1e-6;
          if (full && p.notFull[t.pos]) hit ??= t;
          p.notFull[t.pos] = !full;
        }
        if (hit) fireProc(sl, p, side, foe, f, opts, [hit]);
      }
      else if (p.on === 'periodicFrames' && f >= p.next) {
        fireProc(sl, p, side, foe, f, opts);
        /* afterBurstFor: 버스트 뒤 그 프레임 동안만 짧은 주기 (마리안 : 퀸 임전 10초) */
        const short = sl.castAt != null && p.afterBurstEvery && (p.afterBurstFor == null || f - sl.castAt < p.afterBurstFor);
        p.next = f + (short ? p.afterBurstEvery : p.every);
      } else if (p.on === 'periodic' || p.on === 'periodicFb') {
        if (p.on === 'periodicFb' && side.fbUntil < f) continue;
        /* activeCdDown: 액티브 스킬 재사용 시간 ▼ (아르카나 마법사 카드) */
        const cdCut = p.active ? Math.min(90, buffSum(sl, 'activeCdDown', f)) / 100 : 0;
        const gap = Math.max(1, Math.round(atSkill(p.every, sl.cfg.skills, p.skill) * FPS * (1 - cdCut)));
        /* activeCdFlat: 재사용 시간 N초 ▼ 버프 동안 남은 대기에서 N초를 뺀다 (도로시 발현 '스킬 2 재사용 시간 18초 ▼') */
        const cdFlat = p.active ? Math.min(gap - FPS, Math.round(buffSum(sl, 'activeCdFlat', f) * FPS)) : 0;
        /* first0: 전투 시작에 한 번 터지고 그 뒤 주기마다 (엠마 환경 조성). 그 밖(액티브 스킬 포함)은 한 주기 뒤 첫 발동. */
        p.next ??= p.first0 ? f : f + gap;
        if (f >= p.next - Math.max(0, cdFlat)) {
          p.next = cdFlat > 0 ? f + gap : p.next + gap;
          fireProc(sl, p, side, foe, f, opts);
        }
      }
    }
  }
}

/* 무기 변경 차지 프레임. 원문에 '고정' 이 없으면 일반 사격과 같이 차지 속도(옵션·큐브·버프)·차지 시간 ▼·시전자 기준 차지 속도를 받는다.
   fixedCharge: '차지 시간 N초로 고정', chargeState: 상태 중첩 별 고정값 (맥스웰 : 오디너리 미케닉 과전류 단계별 차지 시간) */
function modeCharge(sl, f) {
  const m = sl.d.mode;
  if (m.chargeState) {
    const k = sl.state[m.chargeState]?.stacks || 0;
    let fr = m.chargeFrames;
    for (const [min, v] of m.chargeSteps) if (k >= min) fr = v;
    return fr;
  }
  if (m.fixedCharge) return m.chargeFrames;
  const on = kind => sl.buffs.filter(b => b.kind === kind && b.until >= f).map(b => b.value);
  const fix = on('chargeFix');
  if (fix.length) return Math.round(fix[fix.length - 1] * FPS);
  const immune = sl.chargeImmuneUntil >= f;
  const all = [...(sl.cfg.chargeValues || []), ...on('chargeSpd').filter(v => v < 0 || !immune)];
  const base = m.chargeFrames;
  return Math.max(1, (base - chargeCut(sumChargeSpeed(all)) * base / FPS) * (1 + slowOf(all) / 100)
    + Math.round(on('chargeTime').reduce((x, y) => x + y, 0) * FPS) - (immune ? 0 : on('chargeCasterF').reduce((x, y) => x + y, 0)));
}

/* 무기 변경 최대 장탄 - 원문 장탄 수에 최대 장탄 수 ▲·▼ (옵션·큐브·소장품·버프) 를 일반 무기와 같은 방식으로 더한다 */
/* ammoMax(영상에서 읽은 일반 무기 최대 장탄)는 무기 변경 탄창이 아니라서 쓰지 않는다 */
const modeMagazine = (sl, base, f) => base > 0 ? magazine(base, {
  ...sl.cfg, ammoMax: null, ammoParts: [...(sl.cfg.ammoParts || (sl.cfg.ammoPct ? [sl.cfg.ammoPct] : [])), ...sl.buffs.filter(b => b.kind === 'ammoPct' && b.until >= f).map(b => b.value)] })
  + buffSum(sl, 'ammoFlat', f) : 0;

/* manual: 버스트가 아닌 modeStart 효과로만 시작하는 무기 변경 */
function startMode(caster, f) {
  const m = caster.d.mode;
  caster.modeUntil = f + Math.round(atSkill(m.dur, caster.cfg.skills, m.skill) * FPS);
  caster.modeNext = m.chargeFrames ? f + modeCharge(caster, f) : null;
  caster.modeShotCount = 0;
  caster.modeAmmo = m.ammo ? modeMagazine(caster, m.ammo, f) : null;
  /* E.H. '최대 장탄 수 : 1발 X 사제 탄창 개수' - 다 쏘면 무기 변경이 끝난다 */
  caster.modeShotMax = m.shotsState ? modeMagazine(caster, caster.state[m.shotsState]?.stacks || 0, f) : null;
  if (caster.modeShotMax === 0) caster.modeUntil = f - 1;
}

function applyBurst(caster, side, foe, f, opts, stage) {
  const blocks = caster.d.burstStage
    ? (caster.d.burstStage[Math.min(stage, 3) - 1] || []).map(i => caster.d.burst[i]).filter(Boolean)
    : caster.d.burst || [];
  caster.castAt = f;
  const m = caster.d.mode;
  let modeUntil = null;
  if (m && !m.manual && (!caster.d.modeStage || caster.d.modeStage === stage)) {
    startMode(caster, f);
    modeUntil = caster.modeUntil;
  }
  /* 블록 조건(cond)은 버스트를 쓰는 순간에 본다 - 네온 초화력(화력 게이지 100)처럼 앞 블록이 상태를 바꾸므로 먼저 모두 판정한다. */
  const live = blocks.filter(b => condOk(caster, b.cond && { ...b.cond, skill: 'burst' }, f, side));
  /* 3버스트 니케의 버스트 '추가 대미지'는 풀 버스트 시작 버프를 받은 뒤 계산한다 (nikke-calc timeline.py _pending_burst_dmg, 유저 확인) */
  const defer = caster.d.step === 3 && stage === 3;
  for (const block of live) {
    const n = block.to === 'enemyN' ? Math.round(atSkill(block.n, caster.cfg.skills)) : null;
    const how = { burstAoe: block.to === 'enemyAll', burstSingle: n === 1 || block.to === 'enemyHighestAtk' && n === 1 };
    const later = defer ? block.items.filter(it => it.kind === 'damage' && it.bonus) : [];
    if (later.length) (side.pendingBonus ||= []).push({ caster, block: { ...block, items: later }, how });
    const now = later.length ? block.items.filter(it => !later.includes(it)) : block.items;
    if (!now.length) continue;
    const targets = blockTargets({ ...block, skill: 'burst' }, caster, side, foe, null, f);
    /* block.skill: 다른 스킬의 효과를 버스트 단계에 붙인 블록 (레드 후드 S2) - 그 스킬 레벨로 값을 찾는다 */
    buffOwner = block.cond?.aliveOnly ? caster : null;
    try { applyItems(caster, targets, now, f, side, foe, opts, block.skill || 'burst', null, false, how); } finally { buffOwner = null; }
  }
  const items = live.flatMap(b => b.items || []);
  let dur = 0;
  for (const it of items) if (it.kind !== 'damage' && it.kind !== 'heal') dur = Math.max(dur, atSkill(it.dur, caster.cfg.skills) * FPS);
  logSkill(side, caster, f, 'burst', 'burst', items, {
    fx: [...(modeUntil != null ? ['mode'] : []), ...(caster.d.chain ? ['damage'] : [])],
    until: Math.max(modeUntil ?? 0, dur ? f + Math.round(dur) : 0) || null,
  });
  if (caster.d.chain) pullChains(caster, side, foe, f);
  for (const p of caster.procs) {
    if (p.on === 'onBurst') fireProc(caster, p, side, foe, f, opts);
  }
  /* '아군이 버스트 스킬 사용 시' (자신 포함) - 루피 : 윈터 쇼퍼 쇼핑 */
  for (const sl of side.slots) {
    if (!sl?.alive) continue;
    for (const p of sl.procs) if (p.on === 'allyBurst') fireProc(sl, p, side, foe, f, opts);
  }
}

function fireStage(side, foe, stage, f, opts) {
  for (const sl of side.slots) {
    if (!sl?.alive) continue;
    for (const p of sl.procs) if (p.on === 'stage' && p.stage === stage) fireProc(sl, p, side, foe, f, opts);
  }
}

function stepBursts(side, foe, f, opts, data) {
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
    side.fbUntil = f + FULL_BURST_FRAMES + (side.fbBonus || 0);
    side.fbBonus = 0;
  }
  if (side.nextStageAt !== f) return;
  const castPos = new Set(side.cast.map(s => s.pos));
  /* 버스트 재사용 시간이 남은 니케는 이번 순환에서 뺀다 */
  const cooling = pos => !castPos.has(pos) && side.slots[pos]?.burstReadyAt > f;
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
  const stageNow = side.cast.length + 1;
  caster.burstReadyAt = f + Math.round((caster.d.burstCd ?? 40) * FPS);
  /* 레드 후드: 1·2단계 버스트가 자기 재사용 시간을 40초 줄여(전투 중 1회) 다음 단계도 쓸 수 있다 */
  if (caster.d.burstReuse && stageNow <= 2 && !side.reuseOff) caster.burstReadyAt = f;
  side.cast.push({ pos: next.pos });
  side.bursts.push({ f, rid: next.rid, pos: next.pos, stage: side.cast.length });
  applyBurst(caster, side, foe, f, opts, next.step === 0 ? Math.min(side.cast.length, 3) : next.step);
  /* 버스트 N단계 진입 시: 1단계는 게이지가 가득 찬 순간(runTimers), 2단계는 B1 직후.
     3단계는 B2 직후 (파서는 fbStart 로 읽고, 수동 규칙만 stage 3 을 쓴다). */
  if (side.cast.length === 1) fireStage(side, foe, 2, f, opts);
  if (side.cast.length === 2) fireStage(side, foe, 3, f, opts);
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
      if (e.cover) { sl.hidden.fill(1, Math.max(0, e.cover[0]), Math.min(horizon, e.cover[1]) + 1); continue; }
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
    if (!sl.alive || sl.stunUntil >= f) continue;
    const gain = e.gain + (side.aura + buffSum(sl, 'gaugeFlat', f)) * e.units;
    side.gainNow[sl.pos] += gain;
    side.spentNow += e.bullets || 0;
    if (!e.bullets) continue;
    if (inMode(sl, f) && sl.d.mode.chargeFrames) continue;
    fireShot(sl, e, side, foe, f, opts, gain);
  }
}

/* 맞은 횟수로 차는 반격과, 소비 탄으로 차는 충전. */
function runReactions(side, f) {
  const unit = sl => sl.d.rate * (1 + (sl.cfg.gaugePct || 0) / 100) + side.aura + buffSum(sl, 'gaugeFlat', f);
  for (const sl of side.slots) {
    if (!sl?.alive) continue;
    const c = sl.rule.counter;
    if (c) {
      const every = lvOf(c.every, sl.cfg.skills);
      const chance = lvOf(c.chance, sl.cfg.skills) / 100;
      /* 확률 반격은 기댓값으로 매 피격에 나눠 넣으므로 타임라인에는 찍지 않는다. */
      if (chance && sl.hitNow) side.gainNow[sl.pos] += sl.hitNow * chance * unit(sl) * c.units;
      else if (every) {
        let count = sl.counterCount || 0;
        count += sl.hitNow || 0;
        for (const p of sl.cfg.linkSlots || []) count += side.slots[p]?.hitNow || 0;
        while (count >= every) {
          count -= every;
          side.gainNow[sl.pos] += unit(sl) * c.units;
          logSkill(side, sl, f, c.every.skill, 'counter', [], { fx: ['gauge'] });
        }
        sl.counterCount = count;
      }
    }
    /* 아군이 소비한 탄 N발마다 */
    for (const p of sl.procs) {
      if (p.on !== 'teamAmmo') continue;
      p.seen += side.spentNow;
      const every = Math.max(1, atSkill(p.every, sl.cfg.skills, p.skill));
      while (p.seen >= every) {
        p.seen -= every;
        fireProc(sl, p, side, side.foe, f, side.opts || {});
      }
    }
    const a = sl.rule.ammoBurst;
    if (a) {
      const every = lvOf(a.n, sl.cfg.skills);
      const pct = lvOf(a.gain, sl.cfg.skills);
      sl.spent += side.spentNow;
      while (every && sl.spent >= every) {
        sl.spent -= every;
        side.gainNow[sl.pos] += pct;
        logSkill(side, sl, f, a.n.skill, 'ammo', [], { fx: ['gauge'] });
      }
    }
  }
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
  for (const side of sides) {
    const can = canDie(side, f, mode);
    for (const sl of side.slots) {
      if (!sl?.alive || sl.hp > 0) continue;
      const trigger = !sl.downCounted && (can || mode === 'hold');
      if (can) {
        sl.alive = false;
        sl.hp = 0;
        sl.deathFrame = f;
        side.deaths.push({ f, pos: sl.pos, rid: sl.rid, by: sl.lastHit });
        /* 생존 한정 효과는 시전자가 쓰러지면 끝난다 (게이지 충전 속도 aura 포함 - 아니스 : 스타 S1) */
        for (const s2 of sides) for (const t of s2.slots) if (t) t.buffs = t.buffs.filter(b => b.owner !== sl);
        if (sl.rule.aura) side.aura -= sl.d.rate * lvOf(sl.rule.aura, sl.cfg.skills) / 100;
      }
      if (trigger) {
        sl.downCounted = true;
        died.push(sl);
        /* 미하라 : 본딩 체인 S2 - 전투 불능 시 사슬 감기 상태인 적 전부 중첩 20 */
        if (sl.d.chain) {
          for (const t of side.foe.slots) {
            if (t?.alive && t.chainStack) t.chainStack = 20;
          }
        }
      }
    }
  }
  if (!died.length) return;
  /* 전투불능 시 발동: anyDeath(니케 누군가), enemyDeath(적), allyDeath(아군), selfDeath(자신 - 쓰러져도 발동) */
  for (const side of sides) {
    for (const sl of side.slots) {
      if (!sl) continue;
      for (const p of sl.procs) {
        for (const d of died) {
          const mine = side.slots.includes(d);
          const go = (p.on === 'anyDeath' && sl.alive) || (p.on === 'enemyDeath' && sl.alive && !mine)
            || (p.on === 'kill' && sl.alive && !mine && d.lastHit?.rid === sl.rid)
            || (p.on === 'allyDeath' && sl.alive && mine && d !== sl) || (p.on === 'selfDeath' && d === sl);
          if (go && p.deadChained && !d.chainStack) continue;
          /* deadState: 쓰러진 니케가 그 상태였을 때만 (마르차나 : 마린 스터디 '대상이 경계 대상 상태라면') */
          if (go && p.deadState && !(d.state[p.deadState]?.stacks > 0)) continue;
          if (go) fireProc(sl, p, side, side.foe, f, side.opts || {});
        }
      }
    }
  }
  for (const side of sides) {
    for (const sl of side.slots) {
      const r = sl?.alive && sl.rule.onDeath;
      if (!r) continue;
      side.gainNow[sl.pos] += lvOf(r.gauge, sl.cfg.skills) * died.length;
      for (let i = 0; i < died.length; i++) {
        sl.buffs.push({ kind: 'atk', value: lvOf(r.atk, sl.cfg.skills), until: f + 30 * FPS });
      }
      logSkill(side, sl, f, r.gauge?.skill, 'death', [], { fx: ['gauge', ...(r.atk ? ['buff'] : [])], until: r.atk ? f + 30 * FPS : null });
    }
  }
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
      sl.hitNow = 0;
    }
  }
  side.spentNow = 0;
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
  A.data = data; B.data = data;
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
  for (let f = 0; f <= horizon; f++) {
    stepBursts(A, B, f, opts, data);
    stepBursts(B, A, f, opts, data);
    runTimers(A, B, f, opts);
    runTimers(B, A, f, opts);
    runTicks(A, f, opts);
    runTicks(B, f, opts);
    pullShots(A, f);
    pullShots(B, f);
    runShots(A, B, f, opts);
    runShots(B, A, f, opts);
    runReactions(A, f);
    runReactions(B, f);
    runDeaths([A, B], f, opts.deaths ?? 'hold', opts.forcedDeaths);
    settle(A, f, horizon);
    settle(B, f, horizon);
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
