/* 내 계정 - 수집 스크립트(userscript/mechashifty.user.js)가 Blablalink 에서 뽑은 payload 를 검증해 계산기 입력으로 바꾸고, 계정 카드와 보유 니케 목록을 그린다.
   받는 경로는 JSON 열기, 붙여넣기, 수집 스크립트가 연 탭의 postMessage 셋이고 전부 사용자가 시작한다.
   postMessage 는 출처(origin)를 확인하고, 준비 신호도 blablalink origin 으로만 보낸다. */

import { optionLabel, gradeLabel, tierLabel, TIERS as ALL_TIERS } from './cp.js';
import { showToast, hideToast, tipButton, rove, rowKeys } from './ui.js';
import { readText, writeText, diskText, onExternal } from './store.js';

const STORE = 'cp.roster';
const SCHEMA = 'mechashifty.roster/2';
/* 수집 스크립트가 도는 곳. */
const SENDERS = ['https://www.blablalink.com', 'https://blablalink.com'];
const MAX_NIKKES = 600;
const MAX_BYTES = 5 * 1024 * 1024;      // 전체 니케 자료도 1MB 를 넘지 않는다

const SLOTS = ['머리', '몸', '팔', '다리'];
const GRADE = /^(?:[0-3]돌|[1-7]코강)$/;
/* 낮은 등급부터 - 정렬 등수(gearRank)가 이 순서를 쓴다. */
const TIERS = ['', ...ALL_TIERS];
const CORPS = ['ELYSION', 'MISSILIS', 'TETRA', 'PILGRIM', 'ABNORMAL'];
const OPTIONS = ['우코', '공증', '장탄', '크댐', '크확', '차속', '명중', '방어', '차댐'];
/* 옛 약어 → 지금 약어. */
export const OPTION_ALIAS = { 크피: '크댐', 차뎀: '차댐' };
/* 목록에 아이콘으로 찍는 축 - 니케 표 열 순서(기업, 버스트, 속성, …)를 따른다. */
const AXES = ['burst', 'element'];

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

/* ── 정렬 등수 ────────────────────────────────────────────────
   배지로 찍는 칸들은 화면 값이 글자('3돌'·'SR15')라 그대로는 못 센다. */

/* 돌파와 코어강화는 한 줄로 이어진 단계다 - 코강은 3돌 다음이라 0돌(0) … 3돌(3) … 1코강(4) … 7코강(10) 순으로 커진다. */
function gradeRank(g) {
  const core = /^([1-7])코강$/.exec(g);
  if (core) return 3 + Number(core[1]);
  const brk = /^([0-3])돌$/.exec(g);
  return brk ? Number(brk[1]) : -1;
}
/* 소장품은 종류가 먼저(R < SR < 애장품), 같은 종류 안에서 단계. */
const COLL_RANK = { R: 1, SR: 2, 애장품: 3 };
function collRank(c) {
  if (!c || c.kind === 'none') return 0;
  return (COLL_RANK[c.kind] || 0) * 100 + (parseInt(c.level, 10) || 0);
}
/* 장비는 네 부위를 합쳐 한 수로. */
const gearRank = gear => gear.reduce(
  (s, g) => s + Math.max(0, TIERS.indexOf(g.tier)) * 20 + (g.enhance || 0), 0);
const int = (v, lo, hi, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= lo && n <= hi ? n : dflt;
};
const fmt = v => (v == null ? '-' : Math.round(v).toLocaleString());
/* 전투력 세 열은 자릿수가 여섯이라 표를 밀어낸다. */
function kfmt(v) {
  if (v == null) return '-';
  const n = Math.round(v);
  if (n < 1000) return String(n);
  const k = n / 1000;
  return (k < 100 ? k.toFixed(1) : String(Math.round(k))) + 'k';
}

/* ── 한 칸짜리 배지 ────────────────────────────────────────────
   모양·색으로 종류를, 가운데 숫자로 단계를 나타낸다. */
export function badge(cls, text, title) {
  const b = el('span', 'cp-badge ' + cls);
  // 두 자리(소장품 15 · 호감도 20…)는 도형 폭을 넘겨서 한 단계 작게 쓴다
  b.appendChild(el('b', text.length > 1 ? 'is-2' : null, text));
  b.title = title;
  return b;
}

/* 코강은 최대 돌파 다음 단계라 돌파와 겹치지 않으므로 배지 하나로 충분하다. */
export function gradeBadge(grade, t) {
  const core = /^([1-7])코강$/.exec(grade);
  const brk = /^([0-3])돌$/.exec(grade);
  const label = gradeLabel(grade, t);        // 데이터 키('3돌')를 화면 언어로
  if (core) return badge('is-star is-core', core[1], label);
  if (brk) return badge('is-star ' + (brk[1] === '0' ? 'is-none' : 'is-break'), brk[1], label);
  return null;                               // 모르는 표기 - 부르는 쪽이 글자로 쓴다
}

/* 소장품 - R 파랑 · SR 보라 · 애장품 주황. */
const COLL_CLS = { R: 'is-r', SR: 'is-sr', 애장품: 'is-fav' };
export function collBadge(c, t) {
  if (!c || c.kind === 'none') return null;
  const lv = parseInt(c.level, 10) || 0;
  const title = c.kind === '애장품'
    ? `${t('cp.favorite')} ${lv}${t('im.step')}` : `${c.kind}${lv}`;
  return badge('is-round ' + COLL_CLS[c.kind], String(lv), title);
}

/* 호감도는 종류가 없으니 빨간 하트 하나에 단계만. */
export const bondBadge = (bond, t) =>
  badge('is-heart is-bond', String(bond), t('cp.bond') + ' ' + bond);

/* 하모니 큐브 - 아이콘 + 레벨. */
export function cubeBadge(cube, info, iconEl) {
  if (!cube || !cube.level) return null;
  const box = el('span', 'cp-cubeBadge');
  const ic = cube.tid && iconEl('cube', cube.tid);
  if (ic) box.appendChild(ic);
  else if (info) box.appendChild(el('span', 'cp-cubeName', info.short));
  box.appendChild(el('span', 'cp-cubeLv', String(cube.level)));
  box.title = info ? `${info.short} · ${info.name} - ${info.effect}`
    : (cube.tid ? '#' + cube.tid : '');
  return box;
}

/* 수집 시각 - ISO(UTC)를 보는 사람의 지역 시간으로 바꿔 분까지 보여준다. */
export function stampText(s) {
  if (!s) return '-';
  const d = new Date(s);
  if (isNaN(d)) return String(s).slice(0, 16).replace('T', ' ');
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
    + ` ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/* ── 예시 계정 ────────────────────────────────────────────────
   자료를 불러오기 전에 화면을 살펴보는 용도다. 실제 계정 값이 아니고 저장하지도 않는다. */
const SAMPLE_ROWS = [
  ['7코강', 412, 'SR', '15', 12, ['오버로드', 5, ['우코', 12, '공증', 11, '장탄', 9]]],
  ['3돌', 412, 'SR', '15', 10, ['오버로드', 5, ['우코', 11, '공증', 8]]],
  ['1코강', 412, 'SR', '10', 10, ['오버로드', 3, ['공증', 10, '크댐', 7]]],
  ['2돌', 412, 'R', '5', 7, ['9티어_기업', 5, []]],
  ['3돌', 340, 'SR', '5', 7, ['오버로드', 0, ['장탄', 8]]],
  ['0돌', 340, 'none', '0', 5, ['9티어_기업', 3, []]],
  ['1돌', 200, 'none', '0', 0, ['9티어_일반', 5, []]],
  ['0돌', 200, 'R', '3', 0, ['9티어_일반', 0, []]],
];
function sampleRoster(nikkes) {
  const pool = nikkes.filter(n => n.rarity === 'SSR' && n.name_code).slice(0, SAMPLE_ROWS.length);
  return parseRoster({
    schema: SCHEMA, generated_at: '', account: { synchro_level: 412 },
    research: { common: 180, class: { Attacker: 130, Defender: 110, Supporter: 120 },
      corporation: { ELYSION: 90, MISSILIS: 90, TETRA: 90, PILGRIM: 70, ABNORMAL: 60 } },
    nikkes: pool.map((n, i) => {
      const [grade, level, kind, step, cube, [tier, enhance, opts]] = SAMPLE_ROWS[i];
      const options = [];
      for (let k = 0; k < opts.length; k += 2) options.push({ name: opts[k], level: opts[k + 1], pos: k / 2 + 1 });
      return { name_code: n.name_code, level, grade, bond: 30 - i * 3, skills: { s1: 10 - i, s2: 10 - i, burst: 10 - i },
        cube: { tid: cube ? 1000303 : null, level: cube }, collection: { kind, level: step },
        gear: SLOTS.map(slot => ({ slot, tier, enhance, corp: n.corporation, options })) };
    }),
  });
}

/* ── 검증 ─────────────────────────────────────────────────────
   바깥에서 들어온 JSON 이라 형태를 믿지 않는다. */
export function parseRoster(raw) {
  let data = raw;
  if (typeof raw === 'string' && raw.length > MAX_BYTES) throw new Error('big');
  if (typeof raw === 'string') { try { data = JSON.parse(raw); } catch { throw new Error('json'); } }
  if (!data || data.schema !== SCHEMA) throw new Error('schema');
  if (!Array.isArray(data.nikkes) || !data.nikkes.length) throw new Error('empty');
  if (data.nikkes.length > MAX_NIKKES) throw new Error('size');

  const acc = data.account || {};
  const res = data.research || {};
  const nikkes = data.nikkes.map(cleanEntry).filter(Boolean);
  if (!nikkes.length) throw new Error('empty');
  return {
    schema: SCHEMA,
    generated_at: String(data.generated_at || '').slice(0, 40),
    account: {
      synchro_level: int(acc.synchro_level, 1, 1400, null),
      // Unix 초 - 니케 서비스 개시 이전이거나 미래면 버린다
      created_at: int(acc.created_at, 1667000000, Math.floor(Date.now() / 1000) + 86400, null),
      /* 캠페인 진행도 - [모드1][지역3][순번3] 7자리 정수. */
      progress_normal_campaign: int(acc.progress_normal_campaign, 1, 9999999, null),
      progress_hard_campaign: int(acc.progress_hard_campaign, 1, 9999999, null),
      outpost_battle_level: int(acc.outpost_battle_level, 1, 9999, null),
      /* 타워별 클리어 층 - 1.5.0 이전 유저스크립트가 만든 파일에는 없다. */
      ...Object.fromEntries(['elysion', 'missilis', 'tetra', 'pilgrim', 'tribe'].map(k =>
        [`progress_${k}_tower`, int(acc[`progress_${k}_tower`], 1, 99999, null)])),
    },
    research: {
      common: int(res.common, 0, 999, 0),
      class: pickLevels(res.class),
      corporation: pickLevels(res.corporation),
    },
    nikkes,
  };
}

/* 받은 자료에 적힌 니케 수 - 형식이 맞지 않아 제외한 수를 알릴 때 쓴다 */
const sentCount = raw => {
  try { return (typeof raw === 'string' ? JSON.parse(raw) : raw).nikkes.length; } catch { return 0; }
};

function pickLevels(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (/^[A-Za-z]{1,12}$/.test(k)) out[k] = int(v, 0, 999, 0);
  }
  return out;
}

function cleanEntry(e) {
  const code = e && int(e.name_code, 1, 999999, null);
  if (!code) return null;
  const s = e.skills || {};
  const c = e.collection || {};
  const cube = e.cube || {};
  const arena = e.arena_cube || {};
  return {
    name_code: code,
    level: int(e.level, 1, 1400, 1),
    grade: GRADE.test(e.grade) ? e.grade : '0돌',
    bond: int(e.bond, 1, 999, 1),
    skills: { s1: int(s.s1, 1, 10, 1), s2: int(s.s2, 1, 10, 1), burst: int(s.burst, 1, 10, 1) },
    cube: { tid: int(cube.tid, 1, 99999999, null), level: int(cube.level, 0, 15, 0) },
    arena_cube: { tid: int(arena.tid, 1, 99999999, null), level: int(arena.level, 0, 15, 0) },
    collection: {
      kind: ['none', 'R', 'SR', '애장품'].includes(c.kind) ? c.kind : 'none',
      level: /^(\d{1,2}|[0-2]\.0)$/.test(c.level) ? c.level : '0',
    },
    gear: cleanGear(e.gear),
  };
}

function cleanGear(gear) {
  const by = new Map((Array.isArray(gear) ? gear : []).map(g => [g && g.slot, g]));
  return SLOTS.map(slot => {
    const g = by.get(slot) || {};
    const tier = TIERS.includes(g.tier) ? g.tier : '';
    const out = {
      slot,
      tier,
      enhance: int(g.enhance, 0, 5, 0),
      options: tier === '오버로드' ? cleanOptions(g.options) : [],
    };
    /* T9 기업 장비의 장비 쪽 기업. 모르는 코드는 'C<숫자>' 로 와서 어느 니케와도 맞지 않는다. */
    if (tier === '9티어_기업' && typeof g.corp === 'string'
      && (CORPS.includes(g.corp) || /^C\d{1,3}$/.test(g.corp))) out.corp = g.corp;
    return out;
  });
}

/* pos 는 부위 안의 옵션 칸 번호(1~3)다.
   빈 칸을 건너뛰면 상단·하단이 상단·중단으로 보이므로 걸러 내는 동안에도 번호를 지킨다. */
function cleanOptions(options) {
  return (Array.isArray(options) ? options : [])
    .map((o, i) => (o ? { ...o, name: OPTION_ALIAS[o.name] || o.name, pos: int(o.pos, 1, 3, i + 1) } : o))
    .filter(o => o && OPTIONS.includes(o.name) && int(o.level, 1, 15, 0))
    .slice(0, 3)
    .map(o => ({ name: o.name, level: int(o.level, 1, 15, 1), pos: o.pos }));
}

/* ── 계산기 입력으로 ──────────────────────────────────────────
   콘솔(리사이클 룸)은 계정 단위 표로 받아 두고, 니케의 클래스·기업에 맞는 줄만 여기서 골라 넣는다. */
/* 장비 기업이 니케 기업과 다른 T9 기업 장비를 일반 T9 로 바꾼다. 장비 기업이 없는 옛 자료는 그대로 둔다. */
export function gearFor(gear, nikke) {
  return (gear || []).map(g => (g.tier === '9티어_기업' && g.corp && nikke
    && g.corp !== nikke.corporation ? { ...g, tier: '9티어_일반' } : g));
}

export function toInput(entry, nikke, research, bondMax) {
  return {
    rid: nikke.rid,
    level: entry.level,
    grade: entry.grade,
    bond: Math.min(entry.bond, bondMax || entry.bond),
    skills: { ...entry.skills },
    cube: entry.cube.level ? String(entry.cube.level) : '미착용',
    /* 큐브 종류는 전투력에 안 들어가지만(계수는 레벨만 본다) 상세 카드가 이름을 보여줘야 해서 같이 넘긴다. */
    cubeTid: entry.cube.level ? entry.cube.tid : null,
    collection: { ...entry.collection },
    console: {
      공용: research.common || 0,
      클래스: research.class[nikke.class] || 0,
      기업: research.corporation[nikke.corporation] || 0,
    },
    gear: gearFor(entry.gear, nikke).map(g => ({ ...g, options: g.options.map(o => ({ ...o })) })),
  };
}

/* ── 저장 ─────────────────────────────────────────────────────
   내 계정 데이터라 서버로 보내지 않는다. */
let seen = diskText(STORE);          // 이 탭이 마지막으로 읽거나 쓴 저장값 - 다르면 다른 탭이 바꾼 것이다
const store = text => { writeText(STORE, text); seen = diskText(STORE); };
function restore() {
  try {
    const s = readText(STORE);
    return s ? parseRoster(s) : null;
  } catch { return null; }
}

/* 옵션작 탭이 '현재 장비'로 쓴다 - 불러온 계정에서 그 니케의 네 부위를 찾는다. 없으면 null.
   계정 자료는 크지 않지만 탭을 그릴 때마다 읽지 않게, 저장된 문자열이 같으면 지난번 결과를 쓴다. */
let rosterCache = { raw: null, data: null };
function cachedRoster() {
  const raw = readText(STORE);
  if (!raw) return null;
  if (rosterCache.raw !== raw) {
    let data = null;
    try { data = parseRoster(raw); } catch { data = null; }
    rosterCache = { raw, data };
  }
  return rosterCache.data;
}
/* 아레나 탭이 내 니케 전체를 읽는다. 저장된 자료가 없으면 null. */
export const currentRoster = () => cachedRoster();

export function rosterGearFor(nikke) {
  if (!nikke || !nikke.name_code) return null;
  const data = cachedRoster();
  const e = data && data.nikkes.find(x => x.name_code === nikke.name_code);
  return e ? e.gear.map(g => ({ ...g, options: g.options.map(o => ({ ...o })) })) : null;
}

/* 계산기 큐브 교체 목록 - 게임 API 는 큐브 보관함을 주지 않아서, 니케들이 낀 큐브(전투·아레나 세팅)를 모은다.
   아무도 안 낀 큐브는 알 수 없다. 큐브 레벨은 큐브마다 하나라 같은 큐브면 값이 같다 - 어긋나면 큰 쪽을 쓴다.
   { list: [{ tid, level }] (tid 순), equipped: 이 니케가 전투 세팅에 낀 큐브 tid | null }. 계정 자료가 없으면 null. */
export function rosterCubes(nikke) {
  const data = cachedRoster();
  if (!data) return null;
  const lv = new Map();
  for (const e of data.nikkes) {
    for (const c of [e.cube, e.arena_cube]) {
      if (c && c.tid && c.level) lv.set(c.tid, Math.max(lv.get(c.tid) || 0, c.level));
    }
  }
  const me = nikke && nikke.name_code ? data.nikkes.find(x => x.name_code === nikke.name_code) : null;
  return {
    list: [...lv].sort((a, b) => a[0] - b[0]).map(([tid, level]) => ({ tid, level })),
    equipped: me && me.cube.level ? me.cube.tid : null,
  };
}

/* ── 탭 간 수신 ───────────────────────────────────────────────
   수집 스크립트가 이 페이지를 열면, 우리가 준비됐다고 알린 뒤 답신을 받는다. */
let listening = false;
let active = null;                   // 지금 화면에 있는 패널 { receive, reload, isSample }
function listen() {
  if (listening) return;
  listening = true;
  window.addEventListener('message', e => {
    if (!SENDERS.includes(e.origin)) return;
    const d = e.data;
    if (!d || d.type !== 'MECHASHIFTY_ROSTER') return;
    let fresh = null, error = null;
    try { fresh = parseRoster(d.payload); } catch (err) { error = err; }
    active.receive(fresh, sentCount(d.payload), error);
  });
  /* 다른 탭에서 계정 자료를 바꾸거나 지웠을 때 */
  onExternal(STORE, () => {
    const now = diskText(STORE);
    if (now === seen) return;
    seen = now;
    if (active.isSample() || readText(STORE) !== now) return;      // 예시를 보는 중이거나, 이 탭에 저장하지 못한 자료가 있다
    hideToast('roster');
    active.reload(true);
  });

  const opener = window.opener;
  if (!opener) return;
  const ping = () => {
    for (const origin of SENDERS) {
      try { opener.postMessage({ type: 'MECHASHIFTY_READY' }, origin); } catch { /* 닫힌 창 */ }
    }
  };
  ping();
  setTimeout(ping, 1500);
}

/* ── 화면 ─────────────────────────────────────────────────── */
/* 아이콘 칩으로 거를 축. */
export const CHIP_AXES = {
  corporation: ['ELYSION', 'MISSILIS', 'TETRA', 'PILGRIM', 'ABNORMAL'],
  burst: ['Step1', 'Step2', 'Step3', 'AllStep'],
  element: ['Fire', 'Water', 'Wind', 'Electronic', 'Iron'],
  class: ['Attacker', 'Defender', 'Supporter'],
};

export function renderImport(root, ctx) {
  const t = ctx.t;
  seen = diskText(STORE);
  let data = restore();
  let filter = '';
  let sample = false;         // 예시 계정을 보고 있다
  let current = null;         // 계산기에 올려 둔 니케 rid
  const narrow = matchMedia('(max-width: 1125px)');
  let chipsOpen = false;
  let cubePick = '';          // '' 전체 · '0' 미착용 · 그 외 tid
  let status = null;          // {text, bad}
  let redrawRows = null;      // 목록 본문만 다시 그리는 함수
  let sort = { key: 'cp', dir: -1 };   // 처음 모습은 전투력 내림차순
  const sel = Object.fromEntries(Object.keys(CHIP_AXES).map(a => [a, new Set()]));

  const paint = () => {
    root.textContent = '';
    root.appendChild(account());
    root.appendChild(data ? table() : guide());
    markCurrent();
  };
  if (narrow.addEventListener) narrow.addEventListener('change', () => { if (root.isConnected && data) paint(); });

  /* 실패는 상태 줄만 고친다 - 붙여넣은 내용과 입력칸을 그대로 두어야 다시 고쳐 넣을 수 있다 */
  const fail = err => {
    const why = ['json', 'schema', 'empty', 'size', 'big'].includes(err?.message) ? err.message : 'read';
    status = { text: t('im.bad_' + why), bad: true };
    drawStatus();
  };
  /* 불러오기 줄에서 누른 단추는 다시 그리면서 사라진다 - 화면에 보이는 다음 단추로 포커스를 옮긴다 */
  const refocus = had => {
    if (!had || document.activeElement !== document.body) return;
    [...document.querySelectorAll('.cp-arrive button, .cp-importBtns .btn-reset')].find(n => n.getClientRects().length)?.focus({ preventScroll: true });
  };
  const holds = () => root.contains(document.activeElement);
  const accept = (fresh, from, sent) => {
    const had = holds();
    const text = JSON.stringify(fresh), was = restore(), wasText = readText(STORE);
    const undo = was && JSON.stringify(was) !== text ? ctx.snapshot() : null;
    const skipped = sent - fresh.nikkes.length;
    data = fresh;
    sample = false;
    store(text);
    status = { text: t('im.received', fresh.nikkes.length, from) + (skipped > 0 ? ' ' + t('im.skipped', skipped) : ''), bad: false };
    /* 콘솔은 계정 값이라, 불러오자마자 지금 고른 니케 기준으로 채워 준다. */
    ctx.applyResearch(fresh.research);
    paint();
    ctx.onAccount();          // 지휘관 줄(싱크로·콘솔)도 새 계정 값으로
    refocus(had);
    if (!undo) return;
    const older = Date.parse(fresh.generated_at) < Date.parse(was.generated_at);
    offerUndo(t(older ? 'im.replacedOld' : 'im.replaced', stampText(was.generated_at), stampText(fresh.generated_at)), wasText, undo);
  };
  /* 되돌리기는 그때 화면에 있는 패널에 적용한다 - 언어를 바꾸면 패널이 새로 만들어진다 */
  const offerUndo = (text, wasText, undo) => showToast(text, { key: 'roster', action: t('np.undoDo'), close: t('ui.close'), onAction: () => {
    store(wasText);
    undo();
    active.reload();
  } });
  /* 저장된 자료를 다시 읽어 그린다. 붙여 넣던 내용은 지킨다 */
  const reload = other => {
    const had = holds();
    const draft = root.querySelector('.cp-importPaste textarea')?.value;
    data = restore();
    sample = false;
    status = other ? { text: t(data ? 'im.synced' : 'im.syncedGone'), bad: false } : null;
    if (data) ctx.applyResearch(data.research); else ctx.onGone();
    paint();
    if (draft != null) openPaste(draft);
    ctx.onAccount();
    refocus(had);
  };
  const showSample = () => {
    const had = holds();
    data = sampleRoster(ctx.nikkes);
    sample = true;
    status = null;
    ctx.applyResearch(data.research, true);
    paint();
    ctx.onAccount();
    refocus(had);
  };
  const clearAll = () => {
    if (sample) { reload(); return; }
    const wasText = readText(STORE), undo = ctx.onClear();
    store(null);
    reload();
    offerUndo(t('im.cleared'), wasText, undo);
  };

  active = { receive: (fresh, sent, err) => (fresh ? accept(fresh, t('im.fromScript'), sent) : fail(err)), reload, isSample: () => sample };
  listen();
  if (data) ctx.applyResearch(data.research);

  /* ── 계정 줄 ────────────────────────────────────────────────
     불러오기 버튼과 수집 시각 한 줄. */
  function account() {
    const box = el('section', 'cp-account');

    const top = el('div', 'cp-acctLine');
    const facts = el('div', 'cp-acctFacts');
    const add = (label, value) => {
      const f = el('span', 'cp-fact');
      f.appendChild(el('span', 'cp-factLbl', label));
      f.appendChild(el('span', 'cp-factVal', value));
      facts.appendChild(f);
    };
    if (data) {
      /* 계정 생성 시각은 전초기지 탭 타워 카드만 쓰므로 여기서는 보여주지 않는다. */
      if (sample) facts.appendChild(el('span', 'cp-sampleTag', t('im.sampleOn')));
      else add(t('im.collected'), stampText(data.generated_at));
    } else {
      facts.appendChild(el('span', 'cp-acctEmpty', t('im.desc')));
    }
    top.appendChild(facts);
    top.appendChild(buttons());
    box.appendChild(top);

    const line = el('p', 'cp-importStatus');
    line.setAttribute('role', 'status');
    box.appendChild(line);
    drawStatus(line);
    return box;
  }
  function drawStatus(line = root.querySelector('.cp-importStatus')) {
    line.hidden = !status;
    line.textContent = status ? status.text : '';
    line.classList.toggle('cp-warn', !!status?.bad);
  }

  /* 자료가 없을 때 목록 자리에 두는 안내 - 불러오는 순서 세 단계와 예시 보기 */
  function guide() {
    const box = el('section', 'cp-guide');
    box.appendChild(el('h3', null, t('im.stepsTitle')));
    const ol = el('ol');
    for (const k of ['im.step1', 'im.step2', 'im.step3']) ol.appendChild(el('li', null, t(k)));
    box.appendChild(ol);
    const row = el('div', 'cp-guideBtns');
    const link = el('a', 'cp-guideMain', t('im.guide'));
    link.href = guideUrl(); link.target = '_blank'; link.rel = 'noopener noreferrer';
    const b = el('button', 'btn-reset', t('im.sample'));
    b.type = 'button';
    b.onclick = showSample;
    row.append(link, b);
    box.appendChild(row);
    return box;
  }
  /* 안내서는 언어별로 파일이 갈려 있다 (한국어가 USER_GUIDE.md, 나머지는 접미사). */
  function guideUrl() {
    return `https://github.com/RADM90/MechaShifty/blob/main/userscript/${ctx.lang === 'ko' ? 'USER_GUIDE.md' : `USER_GUIDE.${ctx.lang}.md`}`;
  }

  function openPaste(text = '') {
    const opened = root.querySelector('.cp-importPaste textarea');
    if (opened) { opened.focus(); return; }
    const wrap = el('div', 'cp-importPaste');
    const ta = el('textarea');
    ta.rows = 3;
    ta.value = text;
    ta.placeholder = t('im.pasteHint');
    ta.setAttribute('aria-label', t('im.pasteHint'));
    const ok = el('button', 'btn-reset', t('im.pasteOk'));
    ok.type = 'button';
    ok.onclick = () => {
      let fresh;
      try { fresh = parseRoster(ta.value.trim()); } catch (err) { fail(err); ta.focus(); return; }
      accept(fresh, t('im.fromPaste'), sentCount(ta.value));
    };
    wrap.append(ta, ok);
    root.querySelector('.cp-account').appendChild(wrap);
    ta.focus();
  }

  function buttons() {
    const btns = el('div', 'cp-importBtns');

    const file = el('input');
    file.type = 'file';
    file.accept = 'application/json,.json';
    file.hidden = true;
    file.onchange = () => {
      const f = file.files && file.files[0];
      if (!f) return;
      file.value = '';
      if (f.size > MAX_BYTES) { fail(new Error('big')); return; }
      f.text().then(text => accept(parseRoster(text), f.name, sentCount(text))).catch(fail);
    };
    const open = el('button', 'btn-reset', t('im.file'));
    open.type = 'button';
    open.onclick = () => file.click();
    btns.append(open, file);

    const paste = el('button', 'btn-reset', t('im.paste'));
    paste.type = 'button';
    paste.onclick = () => openPaste();
    btns.appendChild(paste);

    /* 자료가 없을 때의 설치 안내는 아래 단계 안내에 있다 */
    if (data && !sample) {
      const help = el('a', 'cp-importLink', t('im.guideShort'));
      help.href = guideUrl();
      help.target = '_blank';
      help.rel = 'noopener noreferrer';
      help.title = `${t('im.guide')}\n${t('im.local')}`;
      btns.appendChild(help);
    }

    if (data) {
      const clear = el('button', 'btn-reset', t(sample ? 'im.sampleOff' : 'im.clear'));
      clear.type = 'button';
      if (!sample) clear.title = t('im.clearTitle');
      clear.onclick = clearAll;
      btns.appendChild(clear);
    }
    return btns;
  }

  /* ── 니케 목록 ────────────────────────────────────────────── */

  /* 전체 니케를 한 줄씩. */
  function rows() {
    const owned = new Map();
    let unknown = 0;
    for (const e of data ? data.nikkes : []) {
      const n = ctx.byCode.get(e.name_code);
      if (n) owned.set(n.rid, e); else unknown++;
    }

    const out = [];
    for (const n of ctx.nikkes) {
      const e = owned.get(n.rid);
      const row = { nikke: n, entry: e || null, name: ctx.nameOf(n), cp: null, adj: [], ol: null, step: null };
      if (e) {
        row.input = toInput(e, n, data.research, ctx.bondMax);
        /* 우공합은 칸에도 정렬에도 쓰인다. */
        row.ol = (ctx.olTotals ? ctx.olTotals(e.gear) : []).filter(o => OL_ATK.includes(o.name));
        const cur = ctx.cpOf(row.input);
        if (cur) {
          row.cp = cur.cp;
          row.adj = ctx.levels.map(lv => ctx.cpOf(row.input, lv));
          row.step = ctx.bestStep(row.input);
        }
      }
      out.push(row);
    }
    out.sort((a, b) => a.name.localeCompare(b.name, ctx.lang));
    return { out, owned: owned.size, unknown };
  }

  /* 검색은 니케 리스트 탭과 같은 함수를 쓴다 - 이름은 초성('ㄹㅍ')·띄어쓰기 무시, 별명·스쿼드는 부분 일치. */
  let hits = null, hitsFor = null;
  function matcher() {
    if (hitsFor !== filter) {
      hitsFor = filter;
      const q = filter.trim().toLowerCase();
      hits = !q ? null
        : (ctx.nikkeMatcher && ctx.nikkeMatcher(filter))
          || (n => [n.name.ko, n.name.en, n.name.ja].some(v => v && v.toLowerCase().includes(q)));
    }
    return hits;
  }

  /* 검색어 + 아이콘 칩. */
  function keep(r) {
    const m = matcher();
    if (m && !m(r.nikke)) return false;
    for (const [axis, picked] of Object.entries(sel)) {
      if (picked.size && !picked.has(r.nikke[axis])) return false;
    }
    if (cubePick) {
      const cube = r.entry && r.entry.cube;
      const tid = cube && cube.level ? String(cube.tid || 0) : '0';
      if (tid !== cubePick) return false;
    }
    return true;
  }

  /* 니케 리스트 탭의 칩을 그대로 쓰되 라벨을 빼고 아이콘만 남긴다. */
  function chips() {
    const bar = el('div', 'cp-chipBar');
    for (const [axis, codes] of Object.entries(CHIP_AXES)) {
      const group = el('div', 'cp-chipGroup');
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', t('ax.' + axis));
      for (const code of codes) {
        const b = el('button', 'chip chip-ic');
        b.type = 'button';
        b.setAttribute('aria-pressed', sel[axis].has(code));
        b.title = ctx.L(axis, code);
        b.setAttribute('aria-label', ctx.L(axis, code));
        const ic = ctx.iconEl(axis, code);
        if (ic) b.appendChild(ic); else b.appendChild(el('span', null, code));
        b.onclick = () => {
          sel[axis].has(code) ? sel[axis].delete(code) : sel[axis].add(code);
          b.setAttribute('aria-pressed', sel[axis].has(code));
          redrawRows();
        };
        group.appendChild(b);
      }
      rove(group, '.chip');
      bar.appendChild(group);
    }
    return bar;
  }

  /* data/cubes.json 의 약칭·효과는 우리가 붙인 문구다. 언어에 없는 항목은 en, 그다음 ko 로 떨어진다. */
  function cubeInfo(tid) {
    const c = tid && ctx.cubes ? ctx.cubes[tid] : null;
    return c ? { ...c.ko, ...c.en, ...c[ctx.lang] } : null;
  }

  /* 큐브는 아이콘이 없어서 셀렉트. */
  function cubeSelect() {
    const seen = new Map();
    let none = false;
    for (const e of data ? data.nikkes : []) {
      if (!e.cube.level) { none = true; continue; }
      const tid = String(e.cube.tid || 0);
      if (!seen.has(tid)) seen.set(tid, cubeInfo(tid)?.short || '#' + tid);
    }
    const s = el('select', 'cp-cubeSel');
    s.setAttribute('aria-label', t('im.colCube'));
    const opt = (value, label) => {
      const o = el('option', null, label);
      o.value = value;
      s.appendChild(o);
    };
    opt('', t('im.colCube') + ' · ' + t('f.all'));
    if (none) opt('0', t('cp.none'));
    for (const [tid, name] of [...seen].sort((a, b) => a[1].localeCompare(b[1], ctx.lang))) {
      opt(tid, name);
    }
    s.value = cubePick;
    s.onchange = () => { cubePick = s.value; redrawRows(); };
    return s;
  }

  /* 버스트·속성을 아이콘만으로. */
  function icons(n) {
    const box = el('div', 'cp-rIcons');
    for (const axis of AXES) {
      const ic = ctx.iconEl(axis, n[axis]);
      if (ic) box.appendChild(ic);
    }
    return box;
  }

  /* 장비 4부위를 2×2 로. */
  const TIER_CLS = { 오버로드: ' is-ol', '9티어_기업': ' is-t9', '9티어_일반': ' is-t9p' };
  function gearGrid(gear) {
    const box = el('div', 'cp-gearGrid');
    for (const slot of SLOTS) {
      const g = gear.find(x => x.slot === slot) || {};
      const cell = el('span', 'cp-gearCell' + (TIER_CLS[g.tier] || ''),
        g.tier ? String(g.enhance) : '·');
      // 부위·옵션 이름은 데이터 키가 한국어라, 보여줄 때는 화면 언어로 옮긴다
      cell.title = `${t('cp.slot_' + slot)} - ${g.tier ? tierLabel(g.tier, t) : t('cp.none')}`
        + (g.options && g.options.length
          ? ' · ' + g.options.map(o => `${optionLabel(o.name, ctx.lang)} Lv.${o.level}`).join(', ') : '');
      box.appendChild(cell);
    }
    return box;
  }

  /* 배지 자체는 모듈 위쪽에 있다 (계산기 상세 카드와 같은 도형을 쓴다). */
  const badgeCell = node => {
    const td = el('td', 'cp-rBadge');
    if (node) td.appendChild(node); else td.textContent = '-';
    return td;
  };
  const gradeCell = grade => badgeCell(gradeBadge(grade, t) || el('span', null, grade));
  const collCell = c => badgeCell(collBadge(c, t));
  const bondCell = bond => badgeCell(bondBadge(bond, t));

  /* 우공합 - 오버로드 옵션 종합 중 우월코드 대미지 + 공격력. 소수점까지 그대로 더하고(cp.js olTotals)
     칸에는 정수 % 로 반올림해 보인다. 정렬과 hover 는 소수점 값 그대로라 반올림해 같아진 줄도 순서가 갈린다. */
  const OL_ATK = ['우코', '공증'];
  const pc = o => o.total * 100;
  const olSum = ol => (ol && ol.length ? ol.reduce((a, o) => a + pc(o), 0) : null);
  function olAtkCell(ol) {
    const td = el('td', 'num cp-rOlAtk');
    const v = olSum(ol);
    if (v == null) { td.textContent = '-'; return td; }
    td.textContent = Math.round(v) + '%';
    td.title = ol.map(o => `${optionLabel(o.name, ctx.lang)} ${pc(o).toFixed(2)}%`).join(' + ') + ` = ${v.toFixed(2)}%`;
    return td;
  }

  /* 다음 한 단계에 전투력이 가장 많이 오르는 항목과 그 양. 더 올릴 것이 없으면 '최대' */
  function stepCell(s) {
    const td = el('td', 'num cp-rStep');
    if (!s) { td.textContent = '-'; return td; }
    if (!s.kind) { td.textContent = t('cp.marginMax'); return td; }
    td.append(el('small', null, t('im.next_' + s.kind)), ' ', '+' + kfmt(s.gain));
    td.title = '+' + fmt(s.gain);
    return td;
  }

  const cpCell = (v, cls) => {
    const td = el('td', cls, kfmt(v));
    if (v != null) td.title = fmt(v);          // 줄인 표기라 정확한 값은 hover 로
    return td;
  };

  /* 하모니 큐브 - 도형은 위쪽 cubeBadge 가 만든다 (계산기 상세 카드와 같은 모양). */
  function cubeCell(cube) {
    const box = cubeBadge(cube, cubeInfo(cube.tid), ctx.iconEl);
    const td = el('td', 'cp-rCube');
    if (!box) { td.textContent = '-'; return td; }
    td.appendChild(box);
    td.title = box.title;
    return td;
  }

  function table() {
    const box = el('div', 'cp-roster');
    const { out, owned, unknown } = rows();

    const bar = el('div', 'cp-rosterBar');
    const q = el('input');
    q.type = 'search';
    q.placeholder = t('im.filter');
    q.title = t('ui.search');        // 칸이 좁아 초성·별명이 된다는 안내는 hover 로
    q.value = filter;
    q.oninput = () => { filter = q.value; redrawRows(); };
    q.setAttribute('aria-label', t('im.filter'));
    /* 폰에서는 칩과 큐브 선택을 접어 둔다 */
    const more = el('button', 'btn-reset cp-chipToggle');
    more.type = 'button';
    const drawMore = () => {
      const n = Object.values(sel).reduce((s, v) => s + v.size, 0) + (cubePick ? 1 : 0);
      more.textContent = t('im.chips', n);
      more.setAttribute('aria-expanded', String(chipsOpen));
      bar.classList.toggle('is-open', chipsOpen);
    };
    more.onclick = () => { chipsOpen = !chipsOpen; drawMore(); };
    drawMore();
    bar.append(q, more, chips(), cubeSelect());
    box.appendChild(bar);

    /* 왼쪽은 키운 정도(돌파·소장품·호감도·스킬·장비·큐브·우공합), 오른쪽은 전투력(레벨·현재·Lv.40·Lv.400). */
    const rank = (axis, v) => CHIP_AXES[axis].indexOf(v);
    let cols = [
      { key: 'name', label: t('im.colNikke'), dir0: 1, val: r => r.name },
      { key: 'basic', label: t('im.colBasic'), dir0: 1,
        val: r => rank('burst', r.nikke.burst) * 10 + rank('element', r.nikke.element) },
      { key: 'grade', label: t('im.colGrade'), title: t('im.colGradeNote'),
        val: r => r.entry && gradeRank(r.entry.grade) },
      { key: 'coll', label: t('im.colColl'), title: t('cp.collection'),
        val: r => r.entry && collRank(r.entry.collection) },
      { key: 'bond', label: t('im.colBond'), val: r => r.entry && r.entry.bond },
      { key: 'skills', label: t('im.colSkills'),
        val: r => r.entry && (r.entry.skills.s1 + r.entry.skills.s2 + r.entry.skills.burst) },
      // 2×2 장비 칸 읽는 법은 상시 노출할 내용이 아니라 열 머리 hover 로만
      { key: 'gear', label: t('im.colGear'), title: t('im.gearNote'),
        val: r => r.entry && gearRank(gearFor(r.entry.gear, r.nikke)) },
      { key: 'cube', label: t('im.colCube'),
        val: r => r.entry && r.entry.cube.level },
      /* 우코·공증이 하나도 없으면 칸은 '-' 지만 정렬로는 0 이다 - 가장 약한 쪽이라 오름차순 맨 앞이 맞다. */
      { key: 'olatk', label: t('im.colOlAtk'), cls: 'num', title: t('im.colOlAtkNote'),
        val: r => r.entry && (olSum(r.ol) || 0) },
      { key: 'step', label: t('im.colStep'), cls: 'num', title: t('im.colStepNote', ctx.stepLevel),
        val: r => r.step && r.step.gain },
      { key: 'level', label: t('im.colLevel'), cls: 'num', val: r => r.entry && r.entry.level },
      { key: 'cp', label: t('cp.cp'), cls: 'num', val: r => r.cp },
      ...ctx.levels.map((lv, i) => ({
        key: 'adj' + lv, label: t('cp.lv', lv), cls: 'num',
        val: r => (r.adj[i] ? r.adj[i].cp : null),
      })),
    ];
    /* 좁은 화면은 앞쪽 몇 열만 보이므로 판단에 먼저 쓰는 열을 앞에 둔다 */
    if (narrow.matches) {
      const front = ['name', 'cp', 'step', 'grade'];
      cols = [...front.map(k => cols.find(c => c.key === k)), ...cols.filter(c => !front.includes(c.key))];
    }
    bar.appendChild(tipButton(t('im.colHelp'), cols.filter(c => c.title && c.key !== 'coll').map(c => [c.label + ':', c.title]), t('ui.close')));
    const tbl = el('table', 'grid cp-rosterTable');
    const thead = el('thead'), hr = el('tr');
    thead.appendChild(hr);
    tbl.appendChild(thead);

    /* 머리글은 정렬 화살표를 달고 있어 정렬이 바뀌면 다시 그린다. */
    const drawHead = () => {
      const at = [...hr.children].findIndex(x => x.contains(document.activeElement));
      hr.textContent = '';
      for (const c of cols) {
        const th = el('th', c.cls);
        th.scope = 'col';
        const sortBtn = el('button', 'thbtn', c.label);
        sortBtn.type = 'button';
        th.appendChild(sortBtn);
        if (c.title) th.title = c.title;
        const on = sort.key === c.key;
        th.setAttribute('aria-sort', on ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none');
        if (on) sortBtn.appendChild(el('span', 'arrow', sort.dir > 0 ? ' ▲' : ' ▼'));
        th.onclick = () => {
          sort = on ? { key: c.key, dir: -sort.dir } : { key: c.key, dir: c.dir0 || -1 };
          drawHead();
          redrawRows();
        };
        hr.appendChild(th);
      }
      if (at >= 0) hr.children[at]?.firstChild.focus({ preventScroll: true });
    };
    drawHead();
    const tb = el('tbody');
    rowKeys(tb);
    tbl.appendChild(tb);

    const foot = el('p', 'cp-rosterFoot');
    foot.setAttribute('role', 'status');
    redrawRows = () => {
      drawMore();
      tb.textContent = '';
      const col = cols.find(c => c.key === sort.key) || cols[0];
      /* 미보유는 어느 열로 정렬하든 맨 아래에 둔다 - 값이 하나도 없는 줄이 위로 올라오면 목록을 읽을 수 없다. */
      const shown = out.filter(keep).sort((a, b) => {
        if (!a.entry !== !b.entry) return a.entry ? -1 : 1;
        const x = col.val(a), y = col.val(b);
        if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
        const c = typeof x === 'number' ? x - y : String(x).localeCompare(String(y), ctx.lang);
        return c * sort.dir;
      });
      for (const r of shown) {
        const has = !!r.entry;
        const tr = el('tr', 'cp-rosterRow' + (has ? '' : ' is-unowned'));
        tr.dataset.rid = r.nikke.rid;
        // 고른 니케에 맞는 콘솔 줄은 계산기가 다시 그리면서 같이 갈린다
        if (has) tr.onclick = () => ctx.onPick(JSON.parse(JSON.stringify(r.input)));

        /* 이름은 열 폭에서 잘리므로(hover 로 전체) 오버스펙 도장은 그 바깥에 둔다. */
        const name = el('td', 'cp-rName');
        name.title = r.name;
        const nameBox = el('span', 'cp-rNameBox');
        /* 키보드는 이름 단추로, 마우스는 줄 어디든 누른다 (단추를 누른 것도 줄이 받는다) */
        const nameEl = el(has ? 'button' : 'span', 'cp-rNameTxt' + (has ? ' rowbtn' : ''), r.name);
        if (has) nameEl.type = 'button';
        nameBox.appendChild(nameEl);
        const mark = ctx.overspecMark && ctx.overspecMark(r.nikke.corporation_sub_type);
        if (mark) nameBox.appendChild(mark);
        name.appendChild(nameBox);
        const td = (cls, node) => { const x = el('td', cls); x.appendChild(node); return x; };
        /* 미보유 - 계정에서 온 값이 하나도 없으므로 자리만 비워 둔다 */
        const sk = has && r.entry.skills;
        const cell = {
          name: () => name,
          basic: () => td(null, icons(r.nikke)),
          grade: () => gradeCell(r.entry.grade),
          coll: () => collCell(r.entry.collection),
          bond: () => bondCell(r.entry.bond),
          skills: () => el('td', 'cp-rSkill', `${sk.s1}/${sk.s2}/${sk.burst}`),
          gear: () => td(null, gearGrid(gearFor(r.entry.gear, r.nikke))),
          cube: () => cubeCell(r.entry.cube),
          olatk: () => olAtkCell(r.ol),
          step: () => stepCell(r.step),
          level: () => el('td', 'num', String(r.entry.level)),
          cp: () => cpCell(r.cp, 'num cp-rCp'),
          ...Object.fromEntries(ctx.levels.map((lv, i) => ['adj' + lv, () => cpCell(r.adj[i] ? r.adj[i].cp : null, 'num')])),
        };
        for (const c of cols) tr.appendChild(has || c.key === 'name' || c.key === 'basic' ? cell[c.key]() : el('td', c.cls || null, '-'));
        tb.appendChild(tr);
      }
      if (!shown.length) {
        const tr = el('tr');
        const td = el('td', 'empty');
        const on = [filter.trim() && `"${filter.trim()}"`, ...Object.entries(sel).flatMap(([axis, set]) => [...set].map(c => ctx.L(axis, c))),
          cubePick && box.querySelector('.cp-cubeSel').selectedOptions[0].textContent].filter(Boolean);
        const clear = el('button', 'btn-reset', t('im.noMatchReset'));
        clear.type = 'button';
        clear.onclick = () => {
          filter = ''; cubePick = '';
          for (const set of Object.values(sel)) set.clear();
          paint();
          root.querySelector('.cp-rosterBar input').focus({ preventScroll: true });
        };
        td.append(el('p', null, t('im.noMatch')), el('p', null, t('im.active', on.join(' · '))), clear);
        td.colSpan = cols.length;
        tr.appendChild(td);
        tb.appendChild(tr);
      }
      foot.textContent = t('im.shown', shown.length, owned, out.length)
        + (unknown ? ' · ' + t('im.unknown', unknown) : '');
      markCurrent();
    };
    redrawRows();

    const scroll = el('div', 'cp-scroll');
    scroll.appendChild(tbl);
    box.appendChild(scroll);
    box.appendChild(foot);
    return box;
  }

  /* 계산기에 올려 둔 니케의 줄을 표시한다 */
  function markCurrent() {
    for (const tr of root.querySelectorAll('.cp-rosterRow')) {
      const on = !!data && tr.dataset.rid === current;
      tr.classList.toggle('is-picked', on);
      if (on) tr.setAttribute('aria-current', 'true'); else tr.removeAttribute('aria-current');
    }
  }

  paint();
  return {
    isSample: () => sample,
    status: () => status,
    mark: rid => { current = rid; markCurrent(); },
    /* 처음 정렬(전투력 내림차순)의 첫 줄 */
    firstInput: () => {
      const top = rows().out.filter(r => r.entry && r.cp != null).sort((a, b) => b.cp - a.cp)[0];
      return top ? JSON.parse(JSON.stringify(top.input)) : null;
    },
    /* 목록으로 돌아가 고른 줄에 포커스를 둔다 (한 단 배치의 '목록으로' 단추) */
    focusCurrent: () => {
      const tr = root.querySelector('.cp-rosterRow.is-picked');
      const box = root.querySelector('.cp-roster');
      box.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      const scroll = box.querySelector('.cp-scroll');
      if (tr) { scroll.scrollTop = tr.offsetTop - scroll.clientHeight / 2; tr.querySelector('.rowbtn')?.focus({ preventScroll: true }); }
    },

    account: () => (data ? data.account : null),
    /* 불러온 계정에서 이 니케의 계산기 입력. 없으면 null */
    inputFor: nikke => {
      const e = data && nikke && data.nikkes.find(x => x.name_code === nikke.name_code);
      return e ? toInput(e, nikke, data.research, ctx.bondMax) : null;
    },
  };
}
