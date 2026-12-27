/* 전투력(CP) 계산 - DOM 을 모르는 순수 모듈. 공식과 검증은 COMBAT_POWER.md.
     스탯 = round((기본×돌파계수 + 호감도 + 콘솔 + 고정보정×돌파수) × 코강계수 + 장비4부위 + 큐브 + 소장품)
     CP   = round((floor((HP + DEF×100)×0.7) + floor(ATK×19.35)) × ((3)+(4)) / 100) */

export const K = {
  HP: 0.7, ATK: 19.35, DEF_TO_HP: 100,   // 스탯 -> CP 환산 계수 (ATK 19.35 = 18 × (1 + 치명 15% × 치피 50%))
  ELEM_DMG: 0.00828, OTHER_OPT: 0.0069,  // 오버로드 옵션 레벨 계수
  CUBE: 0.0092, COLLECTION: 0.0069,      // 큐브 / 소장품 계수
  PER_BREAK: 0.02, PER_CORE: 0.02,       // 돌파·코강 1단계당
  /* 돌파 1단계당 고정 증가량.
     roledata 의 stat_enhance_detail(grade_hp·grade_attack·grade_defence) 값으로, 등급만 같으면 니케·클래스와 무관하다. */
  FIXED: {
    SSR: { hp: 3000, atk: 20, def: 100 },
    SR: { hp: 2300, atk: 18, def: 90 },
    R: { hp: 2300, atk: 16, def: 80 },
  },
  SKILL_BASE: 130,                       // 스킬계수의 기본값 (÷100)
  R_BONUS: 6.33, SR_BONUS: 10.66,        // 소장품 등급별 가산
  CUBE_LOW: 1, CUBE_HIGH: 4,             // 큐브 Lv<5 / Lv>=5 가산
};

/* Increase Elemental Damage(우월코드 대미지 증가) 만 계수가 다르다. */
export const ELEM_DAMAGE = '우코';
export const SLOTS = ['머리', '몸', '팔', '다리'];

/* 오버로드 옵션은 부위당 세 칸이고 가운데가 빌 수 있다.
   목록은 빈 칸을 건너뛰고 오므로 칸 번호(pos)로 제자리에 되돌린다 - 안 그러면 상단·하단이 상단·중단으로 보인다.
   번호가 없는 옛 자료는 앞에서부터 채운다. */
export function olRows(options) {
  const rows = [null, null, null];
  const rest = [];
  for (const o of options || []) {
    if (!o) continue;
    const i = Math.round(Number(o.pos)) - 1;
    if (i >= 0 && i < 3 && !rows[i]) rows[i] = o; else rest.push(o);
  }
  for (const o of rest) {
    const i = rows.indexOf(null);
    if (i < 0) break;
    rows[i] = o;
  }
  return rows;
}

/* 장비 등급 (낮은 등급부터). 기업 보너스는 T9 에만 있고, '9티어_기업' 은 장비 기업이 니케 기업과 맞을 때만 쓴다. */
const LOW_TIERS = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8'];
export const TIERS = [...LOW_TIERS, '9티어_일반', '9티어_기업', '오버로드'];
const TIER_SEED = {
  ...Object.fromEntries(LOW_TIERS.map(t => [t, [t, false]])),
  '9티어_일반': ['T9', false],
  '9티어_기업': ['T9', true],
  오버로드: ['T10', false],
};

/* 계수는 곱이 아니라 괄호 하나 안의 합이다 - 5강 기업 장비는 기본의 1.8 배. */
export const ENHANCE_MAX = 5;
const GEAR_CORP_BONUS = 0.3;      // 장비 기업 == 니케 기업일 때
const GEAR_ENHANCE_BONUS = 0.1;   // 강화 1 단계당

/* 오버로드 옵션 이름의 다른 언어 표기. */
const OPTION_SHORT = {
  en: {
    우코: 'Elem.DMG', 공증: 'ATK', 장탄: 'Ammo', 크댐: 'Crit.DMG', 크확: 'Crit.Rate',
    차속: 'Chg.Speed', 명중: 'Hit', 방어: 'DEF', 차댐: 'Chg.DMG',
  },
  /* 일본어는 커뮤니티 툴(nikke-tools 등)이 쓰는 표기를 따른다 (有利コード·最大装弾数·クリダメ·クリ率 …). */
  ja: {
    우코: '有利コード', 공증: '攻撃力', 장탄: '装弾数', 크댐: 'クリダメ', 크확: 'クリ率',
    차속: 'チャージ速度', 명중: '命中率', 방어: '防御力', 차댐: 'チャージダメ',
  },
};
export const optionLabel = (name, lang) => (OPTION_SHORT[lang] || {})[name] || name;

/* 게임 정식 명칭 - 종합처럼 자리가 넉넉한 곳은 인게임 표기 그대로 써야 대조하기 좋다. */
const OPTION_FULL = {
  ko: {
    우코: '우월코드 대미지 증가', 공증: '공격력 증가', 장탄: '최대 장탄 수 증가',
    크댐: '크리티컬 대미지 증가', 크확: '크리티컬 확률 증가', 차속: '차지 속도 증가',
    명중: '명중률 증가', 방어: '방어력 증가', 차댐: '차지 대미지 증가',
  },
  en: {
    우코: 'Increase Elemental Damage', 공증: 'Increase ATK', 장탄: 'Increase Ammo',
    크댐: 'Increase Critical Damage', 크확: 'Increase Critical Rate',
    차속: 'Increase Charge Speed', 명중: 'Increase Hit Rate', 방어: 'Increase DEF',
    차댐: 'Increase Charge Damage',
  },
  ja: {
    우코: '有利コードダメージ増加', 공증: '攻撃力増加', 장탄: '最大装弾数増加',
    크댐: 'クリティカルダメージ増加', 크확: 'クリティカル確率増加',
    차속: 'チャージ速度増加', 명중: '命中率増加', 방어: '防御力増加',
    차댐: 'チャージダメージ増加',
  },
};
export const optionFullLabel = (name, lang) =>
  (OPTION_FULL[lang] || OPTION_FULL.ko)[name] || optionLabel(name, lang);

/* ── 오버로드 옵션 종합 ─────────────────────────────────────────
   계산기 탭과 옵션작 탭이 같은 규칙으로 합친다. 장탄만 같은 단계끼리 먼저 더해 정수 % 로 반올림한 뒤 더하고, 나머지는 소수점까지 더한다.
   차속은 % 가 아니라 줄어드는 차지 시간을 묶음마다 0.01초로 반올림하므로(실측 2026-12-11) 여기서는 % 를 그대로 둔다. */
export const OL_ROUNDED = ['장탄'];
/* 종합을 늘어놓는 순서 - 계산기·옵션작 탭 공통. 장비 한 부위 안의 상/중/하단 순서와는 별개다. */
export const OL_ORDER = ['우코', '공증', '장탄', '크확', '크댐', '차속', '명중', '방어', '차댐'];
export const olRank = name => { const i = OL_ORDER.indexOf(name); return i < 0 ? OL_ORDER.length : i; };

/* 옵션 단계를 인게임과 같은 색으로 - 12~14 파랑, 15 검정. */
export const olLevelCls = lv => (lv >= 15 ? ' is-lv15' : lv >= 12 ? ' is-lv12' : '');

/* lines: [{name, level}], valueOf(name, level) -> 분수(0.0485 = 4.85%).
   반올림 경계가 이진 소수 오차로 흔들리지 않게 basis point(1/100 %) 정수로 더한다. */
export function olTotals(lines, valueOf) {
  const byName = new Map();                       // 이름 -> Map(단계 -> 개수)
  for (const o of lines || []) {
    if (!o || !o.name || !o.level) continue;
    if (!byName.has(o.name)) byName.set(o.name, new Map());
    const lv = byName.get(o.name);
    lv.set(o.level, (lv.get(o.level) || 0) + 1);
  }
  const out = [];
  for (const [name, levels] of byName) {
    const rounded = OL_ROUNDED.includes(name);
    let bp = 0, exactBp = 0, steps = 0, top = 0, count = 0;
    const parts = [];
    for (const [level, n] of [...levels].sort((a, b) => b[0] - a[0])) {
      const raw = Math.round((valueOf(name, level) || 0) * 10000) * n;
      exactBp += raw;
      bp += rounded ? Math.floor((2 * raw + 100) / 200) * 100 : raw;   // 묶음마다 정수 % 로
      steps += level * n;
      top = Math.max(top, level);
      count += n;
      parts.push(n > 1 ? `Lv.${level}×${n}` : `Lv.${level}`);
    }
    out.push({ name, total: bp / 10000, exact: exactBp / 10000, steps, top, count, rounded,
      parts: parts.join(' + ') });
  }
  return out.sort((a, b) => olRank(a.name) - olRank(b.name) || b.steps - a.steps);
}

/* 장탄은 정수 %, 나머지는 소수 2자리. */
export const olPct = o => (o.rounded ? Math.round(o.total * 100) + '%' : (o.total * 100).toFixed(2) + '%');

/* 돌파·코강 등급과 장비 등급도 데이터 키가 한국어 문자열이다('3돌'·'오버로드'). */
export function gradeLabel(key, t) {
  const core = /^([1-7])코강$/.exec(key);
  if (core) return t('cp.core', core[1]);
  const brk = /^([0-3])돌$/.exec(key);
  return brk ? t('cp.break', brk[1]) : key;
}
export const tierLabel = (key, t) => {
  if (!key) return '';
  const low = /^T([1-8])$/.exec(key);
  return low ? t('cp.tierN', Number(low[1])) : t('cp.tier_' + key);
};

/* ── 원본 표 -> 조회용 인덱스 ────────────────────────────────
   data/raw/*.json 은 {columns, rows} 배열 형태라 그대로 쓰면 매번 컬럼을 찾아야 한다. */
export function buildTables(raw) {
  const ix = d => Object.fromEntries(d.columns.map((c, i) => [c.key, i]));
  const T = {};

  const s = raw.syncro_stat, si = ix(s);
  T.syncro = new Map();
  for (const r of s.rows) {
    T.syncro.set(`${r[si.rarity]}|${r[si.class]}|${r[si.level]}`, {
      hp: r[si.hp], atk: r[si.atk],
      def: Object.fromEntries(['smg', 'sg', 'ar', 'mg', 'sr', 'rl']
        .map(w => [w, r[si['def_' + w]]])),
    });
  }
  T.levels = [...new Set(s.rows.map(r => r[si.level]))].sort((a, b) => a - b);

  const a = raw.attraction_stat, ai = ix(a);
  T.bond = new Map(a.rows.map(r => [`${r[ai.class]}|${r[ai.level]}`,
    { hp: r[ai.hp], atk: r[ai.atk], def: r[ai.def] }]));
  T.bondMax = Math.max(...a.rows.map(r => r[ai.level]));

  const g = raw.attraction_grade, gi = ix(g);
  T.grades = g.rows.map(r => ({ key: r[gi.grade], breaks: r[gi.limit_break], cores: r[gi.core] }));

  /* 장비는 티어별 기본값만 들고, 강화·기업 보너스는 gearStat() 이 먹인다. */
  const e = raw.equip_stat, ei = ix(e);
  T.gearSeed = new Map(e.rows.map(r => [`${r[ei.class]}|${r[ei.slot]}|${r[ei.tier]}`,
    { hp: r[ei.hp], atk: r[ei.atk], def: r[ei.def] }]));

  const o = raw.equip_option, oi = ix(o);
  T.optionNames = o.columns.filter(c => c.key.startsWith('opt')).map(c => c.label.ko);
  T.optionLevels = o.rows.map(r => r[oi.level]);
  T.optionValue = new Map();               // '우코|10' -> 0.2215
  for (const r of o.rows) {
    T.optionNames.forEach((name, i) => T.optionValue.set(`${name}|${r[oi.level]}`, r[oi['opt' + i]]));
  }

  const c = raw.cube_stat, cci = ix(c);
  T.cube = new Map(c.rows.map(r => [r[cci.level],
    { hp: r[cci.hp], atk: r[cci.atk], def: r[cci.def], s1: r[cci.skill1], s2: r[cci.skill2] }]));
  T.cubeLevels = c.rows.map(r => r[cci.level]);

  const col = raw.collection_stat, li = ix(col);
  T.collection = new Map(col.rows.map(r => [`${r[li.kind]}|${r[li.grade]}`,
    { hp: r[li.hp], atk: r[li.atk], def: r[li.def], s1: r[li.skill1], s2: r[li.skill2] }]));
  T.collectionGrades = col.rows.filter(r => r[li.kind] === '소장품').map(r => r[li.grade]);
  T.favoriteLevels = col.rows.filter(r => r[li.kind] === '애장품').map(r => r[li.grade]);

  const b = raw.collection_bonus, bi = ix(b);
  T.console = new Map(b.rows.map(r => [r[bi.kind],
    { hp: r[bi.hp], atk: r[bi.atk], def: r[bi.def] }]));

  if (raw.cp_penalty) {
    const p = raw.cp_penalty, pi = ix(p);
    // 부족률 오름차순 - 조회는 '주어진 값 이하 중 가장 큰 항목'
    T.penalty = p.rows.map(r => [r[pi.deficit], r[pi.penalty]]).sort((x, y) => x[0] - y[0]);
  }
  return T;
}

const ZERO = { hp: 0, atk: 0, def: 0 };
const add = (a, b, k = 1) => ({ hp: a.hp + b.hp * k, atk: a.atk + b.atk * k, def: a.def + b.def * k });

/* ── 구성요소별 스탯 ───────────────────────────────────────── */
function baseStat(T, n, level) {
  const row = T.syncro.get(`${n.rarity}|${n.class}|${level}`);
  if (!row) return null;
  const def = row.def[(n.defWeapon || n.weapon || '').toLowerCase()];
  return def == null ? null : { hp: row.hp, atk: row.atk, def };
}

function cubeOf(T, level) {
  const row = T.cube.get(String(level));
  if (!row || level === '미착용') return { stat: ZERO, coef: 0 };
  const lv = Number(level);
  const coef = lv < 5 ? row.s1 + K.CUBE_LOW : row.s1 + row.s2 + K.CUBE_HIGH;
  return { stat: row, coef };
}

/* 소장품 - kind 는 'none' | 'R' | 'SR' | '애장품'. */
function collectionOf(T, kind, level) {
  if (kind === 'none') return { stat: ZERO, coef: 0 };
  if (kind === '애장품') {
    const row = T.collection.get(`소장품|SR15`);
    return { stat: T.collection.get(`애장품|${level}`) || row,
      coef: row.s1 + row.s2 + K.SR_BONUS };
  }
  const row = T.collection.get(`소장품|${kind}${level}`);
  if (!row) return { stat: ZERO, coef: 0 };
  // R0 소장품도 계수가 있다. 계수 0 은 미착용뿐이다.
  return { stat: row, coef: kind === 'SR' ? row.s1 + row.s2 + K.SR_BONUS : row.s1 + K.R_BONUS };
}

function consoleOf(T, levels) {
  let out = ZERO;
  for (const [kind, lv] of Object.entries(levels)) {
    const unit = T.console.get(kind);
    if (unit && lv) out = add(out, unit, lv);
  }
  return out;
}

/* 장비 한 칸의 스탯 - 티어 기본값 × (1 + 기업일치 + 강화). */
export function gearStat(T, cls, slot, tier, enhance = 0) {
  const seed = TIER_SEED[tier];
  const base = seed && T.gearSeed.get(`${cls}|${slot}|${seed[0]}`);
  if (!base) return null;
  const k = 1 + (seed[1] ? GEAR_CORP_BONUS : 0)
    + Math.min(Math.max(enhance, 0), ENHANCE_MAX) * GEAR_ENHANCE_BONUS;
  return { hp: Math.round(base.hp * k), atk: Math.round(base.atk * k),
    def: Math.round(base.def * k) };
}

function gearOf(T, cls, gear) {
  let stat = ZERO, elemDmg = 0, other = 0, optCoef = 0;
  for (const g of gear || []) {
    if (!g || !g.tier) continue;
    const row = gearStat(T, cls, g.slot, g.tier, g.enhance || 0);
    if (row) stat = add(stat, row);
    for (const o of g.options || []) {
      if (!o || !o.name || !o.level) continue;
      const uco = o.name === ELEM_DAMAGE;
      if (uco) elemDmg += o.level; else other += o.level;
      // 옵션은 하나씩 소수 4자리로 끊는다 - 묶어서 끊으면 최대 12 CP 어긋난다
      optCoef += round(o.level * (uco ? K.ELEM_DMG : K.OTHER_OPT), 4);
    }
  }
  return { stat, elemDmg, other, optCoef };
}

/* ── 본 계산 ──────────────────────────────────────────────── */
export function compute(T, input, level = input.level) {
  const grade = T.grades.find(g => g.key === input.grade) || { breaks: 0, cores: 0 };
  const base = baseStat(T, input, level);
  if (!base) return null;

  const breakK = 1 + K.PER_BREAK * grade.breaks;
  const coreK = 1 + K.PER_CORE * grade.cores;
  const bond = T.bond.get(`${input.class}|${input.bond}`) || ZERO;
  const con = consoleOf(T, input.console || {});
  const { stat: gearStat, elemDmg, other, optCoef } = gearOf(T, input.class, input.gear);
  const cube = cubeOf(T, input.cube);
  const coll = collectionOf(T, input.collection?.kind || 'none', input.collection?.level);

  const fixed = K.FIXED[input.rarity] || K.FIXED.SSR;

  /* 반올림 자리가 결과를 가른다.
     기본×돌파계수는 내림 -> 코강계수 곱하고 반올림 -> 장비·큐브·소장품은 정수라 그대로 더한다.
     CP 환산은 생존(HP + DEF×100)과 공격(ATK) 두 항을 각각 내리고, 마지막에 반올림한다. */
  const stats = {};
  for (const k of ['hp', 'atk', 'def']) {
    const inner = Math.floor(base[k] * breakK + bond[k] + con[k] + fixed[k] * grade.breaks);
    stats[k] = Math.round(inner * coreK) + gearStat[k] + cube.stat[k] + coll.stat[k];
  }

  const s = input.skills || {};
  const skillCoef = (K.SKILL_BASE + (s.s1 || 0) + (s.s2 || 0) + (s.burst || 0) * 2) / 100;
  const c4 = skillCoef + optCoef;
  // 이 항도 소수 4자리로 끊는다 (안 끊으면 결과가 달라진다)
  const c5 = round(cube.coef * K.CUBE + coll.coef * K.COLLECTION, 4);

  /* HP 와 DEF 는 합친 뒤 한 번만 내린다. 부동소수 0.7 은 10의 배수에서 1 이 빠지므로 정수 분수로 계산한다. */
  const survive = Math.floor((stats.hp + stats.def * K.DEF_TO_HP) * 7 / 10);
  const attack = Math.floor(stats.atk * 387 / 20);
  const parts = { survive, atk: attack, total: survive + attack };
  const cp = Math.round(parts.total * (c4 + c5) / 100);

  return { level, stats, parts, skillCoef, elemDmg, other, c4, c5, cp,
    breaks: grade.breaks, cores: grade.cores };
}

const round = (v, d) => { const p = 10 ** d; return Math.round(v * p) / p; };

/* ── 컨텐츠별 보정 전투력 ──────────────────────────────────────
   cap: 내 레벨이 지정 레벨보다 높을 때만 깎는다(요격전) · fix: 내 레벨과 무관하게 지정 레벨로 고정(협전·솔레·챔레나) · none: 무보정 */
export function adjustedLevel(mode, level, at) {
  if (mode === 'cap') return Math.min(level, at);
  if (mode === 'fix') return at;
  return level;
}

export function byContent(T, input, contents) {
  return contents.map(c => {
    const lv = adjustedLevel(c.mode, input.level, c.level);
    const r = compute(T, input, lv);
    return { ...c, level: lv, cp: r ? r.cp : null, stats: r?.stats || null };
  });
}

/* ── 전투력 부족 페널티 ────────────────────────────────────────
   부족률 = round((대상 - 내CP) / 대상, 4) 이고, 표에서 그 값 이하의 가장 큰 항목을 고른다. */
export function penalty(T, targetCP, myCP) {
  if (!T.penalty || !targetCP || myCP >= targetCP) return { deficit: 0, penalty: 0 };
  const deficit = round((targetCP - myCP) / targetCP, 4);
  const probe = round(deficit, 3) + 0.0001;
  let hit = 0;
  for (const [d, p] of T.penalty) { if (d <= probe) hit = p; else break; }
  return { deficit, penalty: hit };
}

/* 루키·스페셜 아레나의 전투력 부족 페널티 (캠페인 아레나는 적용 안됨). 상대의 84.6% 미만이면 20% 부터, 부족률 1%p 마다 2.8%p 씩 최대 90% 까지 깎인다.
   실제 수치로도 확인된 nikke.gg의 CP Deficit 그래프이고, 스페셜 아레나 영상의 부족률 15-32% 실측과 맞는다. */
export function arenaPenalty(myCP, foeCP) {
  if (!myCP || !foeCP || myCP >= foeCP * 0.846) return 0;
  return Math.min(0.9, Math.max(0.2, 0.2 + 2.8 * (1 - myCP / foeCP - 0.155)));
}
