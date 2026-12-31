/* 값 바꿔 보기 - 니케 한 명의 육성 값을 바꿔 전투력이 얼마나 달라지는지 보여 준다 (calc.js 상세 카드가 쓴다).
   바꾼 값은 계산기 입력에만 두고, 불러온 계정 자료는 건드리지 않는다. */

import { SLOTS, ENHANCE_MAX, OL_ORDER, olRows, optionLabel, gradeLabel, tierLabel } from './cp.js';
import { fold } from './ui.js';

const OL = '오버로드', NONE = '미착용';
const SKILLS = ['s1', 's2', 'burst'];
const CONSOLES = ['공용', '클래스', '기업'];
const CONSOLE_MAX = 999;
const OPT_MAX = 15, OPT_START = 11;      // 새로 고른 옵션의 첫 단계 - 오버로드 개조로 붙는 단계와 같다

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const pieceOf = (v, slot) => (v.gear || []).find(g => g.slot === slot) || { slot, tier: '', enhance: 0, options: [] };

/* ── 값 읽기와 바꾸기 ──────────────────────────────────────────
   항목 이름: grade, bond, s1, s2, burst, coll, cube, con:종류, ol:부위, enh:부위, opt:부위:줄 */
export function valueOf(v, key) {
  const [kind, a, b] = key.split(':');
  if (SKILLS.includes(kind)) return v.skills[kind];
  switch (kind) {
    case 'coll': return v.collection.kind === 'none' ? 'none' : `${v.collection.kind}|${v.collection.level}`;
    case 'cube': return v.cube === NONE ? null : { tid: v.cubeTid || null, lv: Number(v.cube) };
    case 'con': return v.console[a] || 0;
    case 'ol': return pieceOf(v, a).tier === OL;
    case 'enh': return pieceOf(v, a).enhance || 0;
    case 'opt': { const o = olRows(pieceOf(v, a).options)[b]; return o ? { name: o.name, level: o.level } : null; }
    default: return v[kind];
  }
}
/* own: 실제 값 - 오버로드 전환을 끌 때 원래 장비로 되돌린다 */
export function withValue(v, key, val, own) {
  const out = JSON.parse(JSON.stringify(v)), [kind, a, b] = key.split(':');
  const editPiece = fn => { out.gear = SLOTS.map(s => (s === a ? fn(pieceOf(out, s)) : pieceOf(out, s))); };
  if (SKILLS.includes(kind)) out.skills[kind] = val;
  else if (kind === 'coll') { const [k, level] = val.split('|'); out.collection = { kind: k, level: level || '0' }; }
  else if (kind === 'cube') { out.cube = val ? String(val.lv) : NONE; out.cubeTid = val ? val.tid : null; }
  else if (kind === 'con') out.console[a] = val;
  else if (kind === 'ol') editPiece(g => (val ? { ...g, tier: OL, options: [] } : JSON.parse(JSON.stringify(pieceOf(own, a)))));
  else if (kind === 'enh') editPiece(g => ({ ...g, enhance: val }));
  else if (kind === 'opt') {
    editPiece(g => {
      const rows = olRows(g.options);
      rows[b] = val;
      return { ...g, options: rows.map((o, i) => o && { name: o.name, level: o.level, pos: i + 1 }).filter(Boolean) };
    });
  } else out[kind] = val;
  return out;
}
const KEYS = ['grade', 'bond', ...SKILLS, 'coll', 'cube', ...CONSOLES.map(c => 'con:' + c),
  ...SLOTS.flatMap(s => ['ol:' + s, 'enh:' + s, ...[0, 1, 2].map(i => `opt:${s}:${i}`)])];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const changedKeys = (v, own) => KEYS.filter(k => !same(valueOf(v, k), valueOf(own, k)));

/* from 에서 to 까지 올리는 데 드는 칩 [Ⅰ, Ⅱ, Ⅲ]. 내리면 null - 돌려받는 칩은 없다 */
export function chipCost(rows, key, from, to) {
  if (!rows || to <= from) return null;
  const at = key === 'burst' ? 10 : 7;            // 누적량 열: 스킬 7-9, 버스트 10-12
  return [0, 1, 2].map(i => rows[to - 1][at + i] - rows[from - 1][at + i]);
}

/* ── 화면 ─────────────────────────────────────────────────── */
export const signed = (d, fmt) => (Math.round(d) === 0 ? '±0' : (d > 0 ? '+' : '−') + fmt(Math.abs(d)));

/* 바꾼 값과 실제 값의 차이 줄. 스크롤해도 카드 위쪽에 남는다 */
export function trialBar(c) {
  const { t, fmt, now, own, levels } = c;
  const n = changedKeys(now, own).length;
  const box = el('div', 'cp-trial');
  if (!n) { box.appendChild(el('span', 'cp-trialTxt', t('cp.trialIdle'))); return box; }
  const txt = el('span', 'cp-trialTxt');
  txt.append(el('b', 'cp-trialName', c.name), ' ');
  txt.appendChild(el('b', null, t('cp.trialOn', n)));
  for (const lv of levels) txt.append(' ', el('span', null, `${t('cp.lv', lv)} ${signed(c.cp(now, lv) - c.cp(own, lv), fmt)}`));
  const back = el('button', 'cp-simBtn', t('cp.trialReset'));
  back.type = 'button';
  back.onclick = c.reset;
  box.append(txt, back);
  return box;
}

export function trialPanel(c) {
  const { t, lang, fmt, now, own, level, slot } = c;
  const box = el('div', 'cp-detailRow cp-try');
  const label = key => {
    const [kind, a, b] = key.split(':');
    return { grade: t('cp.grade'), bond: t('cp.bond'), s1: t('cp.skill1'), s2: t('cp.skill2'), burst: t('cp.skillB'), coll: t('cp.collection'),
      cube: t('cp.cube'), con: t('cp.console_' + a), ol: t('cp.toOl'), enh: t('cp.enhance'), opt: t('np.lineN', Number(b) + 1) }[kind];
  };
  const full = key => (key.includes(':') && !key.startsWith('con:') ? `${t('cp.slot_' + key.split(':')[1])} ${label(key)}` : label(key));
  const cubeName = tid => (tid ? c.cubeInfo(tid)?.short || '#' + tid : t('cp.cube'));
  const collText = v => (v === 'none' ? t('cp.none') : v.startsWith('애장품') ? t('cp.favorite') : v.replace('|', ''));
  const text = (key, v) => {
    const kind = key.split(':')[0];
    if (kind === 'grade') return gradeLabel(v, t);
    if (kind === 'coll') return collText(v);
    if (kind === 'cube') return v ? `${cubeName(v.tid)} Lv.${v.lv}` : t('cp.none');
    if (kind === 'ol') return tierLabel(pieceOf(own, key.split(':')[1]).tier, t) || t('cp.none');
    if (kind === 'opt') return v ? `${optionLabel(v.name, lang)} ${v.level}` : t('cp.olNoEffect');
    return String(v);
  };

  /* 한 줄 - 이름, 조절 칸, 바꿨으면 실제 값과 이 항목만 바꿨을 때의 증감 */
  const row = (key, control, note) => {
    const r = el('div', 'cp-tryRow');
    r.dataset.k = key;
    r.setAttribute('role', 'group');
    r.setAttribute('aria-label', full(key));
    r.append(el('span', 'cp-tryLbl', label(key)), control);
    const was = valueOf(own, key), cur = valueOf(now, key);
    if (same(was, cur)) return r;
    r.classList.add('is-changed');
    const d = c.cp(withValue(own, key, cur, own), level) - c.cp(own, level);
    const info = el('span', 'cp-tryWas');
    info.append(`${t('cp.trialReal', text(key, was))} · ${t('cp.lv', level)} `, el('b', d < 0 ? 'is-down' : null, signed(d, fmt)));
    const undo = el('button', 'cp-tryUndo', t('np.undoDo'));
    undo.type = 'button';
    undo.setAttribute('aria-label', `${full(key)} ${t('np.undoDo')}`);
    undo.onclick = () => c.change(key, was);
    const more = el('div', 'cp-tryMore');
    more.append(info, undo);
    if (note) more.appendChild(el('span', 'cp-tryChips', note));
    r.appendChild(more);
    return r;
  };
  const steps = (key, prev, next, mid, set) => {
    const s = el('span', 'np-step');
    const b = (sign, name, v) => {
      const n = el('button', 'np-stepb', sign);
      n.type = 'button';
      n.dataset.r = sign;
      n.disabled = v == null;
      n.setAttribute('aria-label', `${full(key)} ${t(name)}`);
      n.onclick = () => set(v);
      return n;
    };
    mid.dataset.r = 'v';
    s.append(b('−', 'cp.stepDown', prev), mid, b('+', 'cp.stepUp', next));
    return s;
  };
  /* 숫자 - 가운데 칸에 바로 입력할 수도 있다 */
  const number = (key, v, min, max, set = x => c.change(key, x)) => {
    const inp = el('input', 'np-stepi');
    Object.assign(inp, { type: 'number', inputMode: 'numeric', min, max, step: 1, value: v });
    inp.setAttribute('aria-label', full(key));
    inp.onfocus = () => inp.select();
    inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); inp.dispatchEvent(new Event('change')); } };
    inp.onchange = () => {
      const x = inp.value.trim() === '' ? NaN : Math.round(Number(inp.value));
      const ok = Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : v;
      inp.value = ok;
      if (ok !== v) set(ok);
    };
    return steps(key, v > min ? v - 1 : null, v < max ? v + 1 : null, inp, set);
  };
  const select = (cls, name, value, items, onPick) => {
    const s = el('select', cls);
    s.setAttribute('aria-label', name);
    const groups = new Map();
    for (const { v, text: label_, group, off } of items) {
      const o = el('option', null, label_);
      o.value = v;
      o.disabled = !!off;
      if (group && !groups.has(group)) { const g = el('optgroup'); g.label = group; groups.set(group, g); s.appendChild(g); }
      (group ? groups.get(group) : s).appendChild(o);
    }
    s.value = value;
    s.onchange = () => onPick(s.value);
    return s;
  };
  /* 목록에서 고르는 값 - 앞뒤 단계는 같은 종류 안에서만 움직인다 */
  const list = (key, items) => {
    const v = valueOf(now, key), i = items.findIndex(x => x.v === v);
    const near = d => { const x = items[i + d]; return x && x.group === items[i].group && items[i].v !== 'none' ? x.v : null; };
    return steps(key, near(-1), near(1), select('np-stepi cp-trySel', full(key), v, items, x => c.change(key, x)), x => c.change(key, x));
  };
  const dirty = changedKeys(now, own);
  /* 묶음 - 접어 두어도 바꾼 값의 수는 제목 옆에 남는다 */
  const group = (id, open, mine, ...kids) => {
    const n = dirty.filter(k => mine.includes(k.split(':')[0])).length;
    const g = fold('try:' + id, el('h4', 'cp-tryHead', t('cp.try' + id)), open, [el('div', 'cp-tryGroup')], n ? t('cp.tryCount', n) : '');
    g.lastChild.append(...kids.filter(Boolean));
    return g;
  };

  /* 성장 */
  const coll = [{ v: 'none', text: t('cp.none') },
    ...['R', 'SR'].flatMap(k => Array.from({ length: 16 }, (_, i) => ({ v: `${k}|${i}`, text: k + i, group: k })))];
  const fav = [own, now].find(v => v.collection.kind === '애장품');
  if (fav) coll.push({ v: valueOf(fav, 'coll'), text: t('cp.favorite'), group: t('cp.favorite') });

  const cube = valueOf(now, 'cube'), owned = new Map(c.cubesOwned.map(x => [String(x.tid), x.level]));
  if (cube?.tid && !c.cubeIds.includes(String(cube.tid))) c.cubeIds.push(String(cube.tid));
  const cubeSel = select('np-sel', `${t('cp.cube')} ${t('cp.kind')}`, cube ? String(cube.tid || '') : 'none', [
    { v: 'none', text: t('cp.none') },
    ...(cube && !cube.tid ? [{ v: '', text: t('cp.cube') }] : []),
    ...c.cubeIds.filter(id => owned.has(id)).map(id => ({ v: id, text: `${cubeName(id)} Lv.${owned.get(id)}`, group: t('cp.cubeOwned') })),
    ...c.cubeIds.filter(id => !owned.has(id)).map(id => ({ v: id, text: cubeName(id), group: t('cp.cubeOther') })),
  ], v => c.change('cube', v === 'none' ? null : { tid: Number(v) || null, lv: owned.get(v) || cube?.lv || 1 }));
  cubeSel.dataset.r = 'kind';
  const cubeCtl = el('span', 'cp-tryPair');
  cubeCtl.appendChild(cubeSel);
  if (cube) cubeCtl.appendChild(number('cube', cube.lv, 1, 15, lv => c.change('cube', { ...cube, lv })));

  const grades = c.grades.map(g => ({ v: g.key, text: gradeLabel(g.key, t) }));
  box.appendChild(group('Growth', true, ['grade', 'bond', 'coll', 'cube'],
    grades.length > 1 ? row('grade', list('grade', grades)) : null,
    row('bond', number('bond', now.bond, 1, c.bondMax)),
    row('coll', list('coll', coll)),
    row('cube', cubeCtl)));

  /* 스킬 - 올린 만큼의 칩 */
  const chipText = (cost, burst) => (cost ? t(burst ? 'cp.chipsB' : 'cp.chipsS', cost.map((x, i) => [['Ⅰ', 'Ⅱ', 'Ⅲ'][i], x]).filter(x => x[1]).map(([r, x]) => `${r} ${fmt(x)}`).join(' · ')) : null);
  const costs = Object.fromEntries(SKILLS.map(k => [k, chipCost(c.chips, k, own.skills[k], now.skills[k])]));
  const sum = costs.s1 && costs.s2 ? costs.s1.map((x, i) => x + costs.s2[i]) : null;
  const raised = SKILLS.some(k => now.skills[k] > own.skills[k]);
  box.appendChild(group('Skills', true, SKILLS,
    ...SKILLS.map(k => row(k, number(k, now.skills[k], 1, 10), chipText(costs[k], k === 'burst'))),
    sum ? el('p', 'cp-tryNote', t('cp.chipsSum', chipText(sum))) : null,
    raised && !c.chips ? el('p', 'cp-tryNote', t('cp.chipsFail')) : null));

  /* 장비 - 한 부위씩 */
  const seg = el('div', 'np-seg np-seg-s cp-trySlots');
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', t('cp.tryGear'));
  for (const s of SLOTS) {
    const b = el('button', 'np-segb' + (s === slot ? ' on' : ''), t('cp.slot_' + s));
    b.type = 'button';
    b.dataset.k = 'slot:' + s; b.dataset.r = 'v';
    b.setAttribute('aria-pressed', String(s === slot));
    if (dirty.some(k => k.split(':')[1] === s)) {
      b.classList.add('is-changed');
      b.setAttribute('aria-label', `${t('cp.slot_' + s)}, ${t('cp.trialChanged')}`);
    }
    b.onclick = () => c.pickSlot(s);
    seg.appendChild(b);
  }
  const real = pieceOf(own, slot), g = pieceOf(now, slot), gearRows = [];
  if (real.tier !== OL) {
    const key = 'ol:' + slot, lab = el('label', 'cp-tryCheck'), chk = el('input');
    chk.type = 'checkbox';
    chk.checked = g.tier === OL;
    chk.dataset.r = 'v';
    chk.setAttribute('aria-label', full(key));
    chk.onchange = () => c.change(key, chk.checked);
    lab.append(chk, tierLabel(g.tier, t) || t('cp.none'));
    gearRows.push(row(key, lab));
  }
  /* 8티어 이하는 강화 상한을 확인하지 못해 강화 칸을 두지 않는다 */
  if (g.tier === OL || g.tier.startsWith('9티어')) gearRows.push(row('enh:' + slot, number('enh:' + slot, g.enhance || 0, 0, ENHANCE_MAX)));
  if (g.tier === OL) {
    const rows = olRows(g.options);
    rows.forEach((o, i) => {
      const key = `opt:${slot}:${i}`, pair = el('span', 'cp-tryPair');
      const sel = select('np-sel', full(key), o ? o.name : '', [{ v: '', text: t('cp.olNoEffect') },
        ...OL_ORDER.map(name => ({ v: name, text: optionLabel(name, lang), off: rows.some((x, j) => j !== i && x?.name === name) }))],
      name => c.change(key, name ? { name, level: o?.level || OPT_START } : null));
      sel.dataset.r = 'kind';
      pair.appendChild(sel);
      if (o) pair.appendChild(number(key, o.level, 1, OPT_MAX, level => c.change(key, { name: o.name, level })));
      gearRows.push(row(key, pair));
    });
  }
  box.appendChild(group('Gear', true, ['ol', 'enh', 'opt'], seg, ...gearRows));

  box.appendChild(group('Console', false, ['con'], ...CONSOLES.map(k => row('con:' + k, number('con:' + k, now.console[k] || 0, 0, CONSOLE_MAX)))));
  box.append(el('p', 'cp-note', t('cp.tryNote', level)), el('p', 'cp-note', t('cp.tryShared')));
  return box;
}
