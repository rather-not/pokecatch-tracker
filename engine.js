// Pure read-only analysis engine for Poke'Catch Completion Tracker v2.
// Replicates game daytime, deterministic FNV-1a weather + 72h forecast,
// DAILY_SPOTS (Feebas + Honey Trees), SAFARI_DAYS, encounter matching,
// evolution hints, missing alternate forms, and Europe/Paris daily resets.

const REGION_RANGES = [
  { key: 'kanto',  name: 'Kanto',  from: 0,  to: 13,  dex: [1, 151] },
  { key: 'johto',  name: 'Johto',  from: 14, to: 30,  dex: [152, 251] },
  { key: 'hoenn',  name: 'Hoenn',  from: 31, to: 47,  dex: [252, 386] },
  { key: 'sinnoh', name: 'Sinnoh', from: 48, to: 65,  dex: [387, 493] },
  { key: 'unova',  name: 'Unova',  from: 66, to: 83,  dex: [494, 649] },
  { key: 'kalos',  name: 'Kalos',  from: 84, to: 101, dex: [650, 721] }
];

const ALL_ARCEUS_PLATES = [
  'fire', 'water', 'electric', 'grass', 'ice', 'fighting', 'poison',
  'ground', 'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon',
  'dark', 'steel', 'fairy'
];

const UNOWN_LETTERS = [
  'A','B','C','D','E','F','G','H','I','J','K','L','M',
  'N','O','P','Q','R','S','T','U','V','W','X','Y','Z','!','?'
];

const WEATHER_ICONS = {
  clear: '🌤️', rain: '🌧️', storm: '⛈️', sun: '🔆', snow: '❄️',
  sand: '🌪️', ash: '🌋', fog: '🌫️', blizzard: '🌨️', breeze: '🍃', gale: '💨',
  night: '🌙'
};

function regionOfChapter(ch) {
  return REGION_RANGES.find(r => ch >= r.from && ch <= r.to) || REGION_RANGES[0];
}

function regionOfDex(id) {
  return REGION_RANGES.find(r => id >= r.dex[0] && id <= r.dex[1]) || null;
}

function parisDateParts(ms) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
  const parts = Object.fromEntries(fmt.formatToParts(new Date(ms)).map(p => [p.type, p.value]));
  const year = Number(parts.year), month = Number(parts.month), day = Number(parts.day);
  return {
    ymd: `${parts.year}-${parts.month}-${parts.day}`,
    year, month, day,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    dayNum: Date.UTC(year, month - 1, day) / 86400000
  };
}

function getDaytimeIndex(ms) {
  const h = new Date(ms).getHours();
  if (h >= 20 || h < 8) return 2; // night
  if (h >= 10) return 1;          // day
  return 0;                       // morning
}

function getDaytimeInfo(ms) {
  const idx = getDaytimeIndex(ms);
  const labels = [
    { key: 'morning', name: 'Morning', icon: '🌅' },
    { key: 'day',     name: 'Day',     icon: '☀️' },
    { key: 'night',   name: 'Night',   icon: '🌙' }
  ];
  return { index: idx, ...labels[idx] };
}

function fnvHash(str) {
  let h = 2166136261;
  for (const ch of str) {
    h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function dailyRand(d) {
  d = Math.imul(d ^ (d >>> 16), 2146121005);
  d = Math.imul(d ^ (d >>> 15), 2221713035);
  return ((d ^ (d >>> 16)) >>> 0) / 4294967296;
}

function pickDailySpot(spot, dayNum) {
  const fromDay = spot.rare && Math.floor(Date.parse(spot.from) / 86400000);
  if (!spot.rare || dayNum < fromDay) {
    return spot.zones[(Math.imul(dayNum, 2654435761) >>> 0) % spot.zones.length];
  }
  const [lo, hi] = spot.gap;
  const common = spot.zones.filter(z => !spot.rare.some(r => r.includes(z)));
  const st = {
    days: [], lo, hi, common, round: [], seen: 0,
    at: spot.rare.map(() => 0),
    next: spot.rare.map((_, idx) => fromDay + 2 + idx * 3)
  };
  while (st.days.length <= dayNum - fromDay) {
    const curDay = fromDay + st.days.length;
    const rareIdx = st.next.indexOf(curDay);
    if (rareIdx >= 0) {
      const rarePool = spot.rare[rareIdx];
      const occ = st.at[rareIdx]++;
      st.days.push(rarePool[occ % rarePool.length]);
      let nxt = curDay + st.lo + Math.floor(dailyRand(rareIdx * 7919 + occ * 104729 + 1) * (st.hi - st.lo + 1));
      if (st.next.includes(nxt)) nxt += nxt - curDay < st.hi ? 1 : -1;
      st.next[rareIdx] = nxt;
    } else {
      if (!st.round.length) {
        const roundIdx = Math.floor(st.seen / st.common.length);
        const arr = [...st.common];
        for (let i = arr.length - 1; i > 0; i--) {
          const j = Math.floor(dailyRand(roundIdx * 31337 + i * 7 + 2) * (i + 1));
          [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        if (arr[0] === st.days[st.days.length - 1]) [arr[0], arr[1]] = [arr[1], arr[0]];
        st.round = arr;
      }
      st.seen++;
      st.days.push(st.round.shift());
    }
  }
  return st.days[dayNum - fromDay];
}

function isIndoorStep(step) {
  if (step.indoor !== null && step.indoor !== undefined) return !!step.indoor;
  return /cave|gym|indoor|tower|building|lab|house|tunnel|ruin/i.test(step.bg || '');
}

function createWeatherResolver(gd, save) {
  const cfg = gd.weather;
  const slotMs = cfg.SLOT_MS || 3600000;
  const roamWeatherByCh = {};
  for (const [idStr, info] of Object.entries(save.roam?.at || {})) {
    const w = gd.roaming?.WEATHER?.[idStr];
    if (w && info && info.ch != null) roamWeatherByCh[info.ch] = w;
  }

  function stepClimate(step, ch) {
    const base = (typeof step.climate === 'string' ? cfg.CLIMATES[step.climate] : step.climate) || cfg.CLIMATES[step.bg];
    if (!base) return null;
    const regKey = regionOfChapter(ch).key;
    const off = cfg.REGION_OFF?.[regKey];
    const rw = cfg.REGION_WEIGHTS?.[regKey];
    if (!off && !rw) return base;
    const out = { ...base };
    for (const k of off || []) delete out[k];
    for (const map of [rw?.all, rw?.[step.bg]]) {
      for (const [k, mult] of Object.entries(map || {})) {
        if (out[k]) out[k] *= mult;
      }
    }
    return Object.keys(out).length ? out : null;
  }

  const chClimateCache = {};
  function chapterClimate(ch) {
    if (ch in chClimateCache) return chClimateCache[ch];
    const chapter = gd.chapters[ch];
    if (!chapter) return (chClimateCache[ch] = null);
    const agg = {};
    for (const st of chapter.steps || []) {
      if (st.kind !== 'route' || isIndoorStep(st)) continue;
      for (const [k, v] of Object.entries(stepClimate(st, ch) || {})) {
        agg[k] = (agg[k] || 0) + v;
      }
    }
    return (chClimateCache[ch] = Object.keys(agg).length ? agg : null);
  }

  function weatherAt(step, ch, ms, ignoreRoamer = false) {
    if (isIndoorStep(step)) return null;
    const chapter = gd.chapters[ch];
    const slot = Math.floor(ms / slotMs);
    if (chapter?.weather) {
      return Array.isArray(chapter.weather) ? chapter.weather[slot % chapter.weather.length] : chapter.weather;
    }
    if (!ignoreRoamer && roamWeatherByCh[ch]) return roamWeatherByCh[ch];

    const sc = stepClimate(step, ch);
    if (!sc) return null;
    const key = 'ch' + ch;
    const pool = chapterClimate(ch) || sc;
    let streak = 0;
    while (streak < 64 && fnvHash(key + '|' + (slot - streak)) < cfg.CHANCE) streak++;
    if (streak % 2 === 0) return null;

    const isNight = getDaytimeIndex(slot * slotMs) === 2;
    const entries = Object.entries(pool).filter(([w]) => !(isNight && cfg.TYPES[w]?.daylight));
    if (!entries.length) return null;
    const total = entries.reduce((acc, [, v]) => acc + v, 0);
    let r = fnvHash(slot + '|' + key) * total;
    let picked = entries[0][0];
    for (const [w, weight] of entries) {
      if ((r -= weight) <= 0) { picked = w; break; }
    }
    const valid = w => sc[w] && !(isNight && cfg.TYPES[w]?.daylight);
    if (valid(picked)) return picked;
    return (cfg.TRANSLATE?.[picked] || []).find(valid) || null;
  }

  // Forecast next matching condition (night or weather, or BOTH if requireNight=true) up to maxHours ahead
  function nextConditionWindow(step, ch, conditions, now, maxHours = 72, requireNight = false) {
    const condSet = new Set(conditions);
    const curSlot = Math.floor(now / slotMs);
    for (let h = 1; h <= maxHours; h++) {
      const t = (curSlot + h) * slotMs;
      const night = getDaytimeIndex(t) === 2;
      if (requireNight && !night) continue;
      if (!requireNight && condSet.has('night') && night) {
        return { condition: 'night', at: t, msUntil: Math.max(0, t - now) };
      }
      const w = weatherAt(step, ch, t, true);
      if (w && condSet.has(w)) {
        return { condition: requireNight ? `${w} + night` : w, at: t, msUntil: Math.max(0, t - now) };
      }
    }
    return null;
  }

  return { weatherAt, nextConditionWindow };
}

function nextSafariTypeDay(monTypes, dayNum, safariTypes) {
  if (!monTypes?.length || !safariTypes?.length) return null;
  const n = safariTypes.length;
  for (let d = 1; d <= n; d++) {
    const t = safariTypes[(((dayNum + d) % n) + n) % n];
    if (monTypes.includes(t)) return { type: t, daysUntil: d };
  }
  return null;
}

const SPIRITOMB_GHOSTS = [92,93,94,200,429,302,353,354,355,356,477,292,425,426,478,479];

function computeQuestUnlocks(gd, save, weatherRes, now, tr, monName) {
  const gifts = save.adv?.gifts || {};
  const items = save.items || {};
  const dex = save.dex || {};
  const ownedSet = new Set([
    ...(save.mons || []).map(m => m.id),
    ...(save.pension?.mons || []).map(p => p?.mon?.id).filter(Boolean)
  ]);

  function findRoute(routeNameFr) {
    for (const c of gd.chapters || []) {
      const st = (c.steps || []).find(s => s.kind === 'route' && s.name === routeNameFr);
      if (st) return { ch: c.ch, chapterName: tr(c.name), step: st };
    }
    return null;
  }

  const quests = [];

  // 1. Spiritomb (#442)
  if (!gifts['spiritomb']) {
    const souls = items['soul'] || 0;
    const missingGhosts = SPIRITOMB_GHOSTS.filter(id => !dex[String(id)]);
    quests.push({
      key: 'spiritomb',
      id: 442,
      title: 'Spiritomb (#442)',
      progress: `Souls: ${souls} / 108 · Sinnoh Ghosts: ${SPIRITOMB_GHOSTS.length - missingGhosts.length} / ${SPIRITOMB_GHOSTS.length}`,
      ready: souls >= 108 && missingGhosts.length === 0,
      where: 'Farm Souls (20% drop) from Ghost-type wilds in Sinnoh (e.g. Lost Tower, Old Chateau, or Sinnoh routes at Night). Then visit Hallowed Tower at Night.',
      missingDetail: missingGhosts.length ? `Missing Ghosts: ${missingGhosts.map(monName).join(', ')}` : null,
      forecast: null
    });
  }

  // 2. Axew (#610) / Fraxure (#611)
  if (!gifts['axew-nest']) {
    const fangs = items['axew-fang'] || 0;
    quests.push({
      key: 'axew-nest',
      id: 610,
      title: 'Axew (#610) & Fraxure (#611)',
      progress: `Broken Fangs: ${fangs} / 10`,
      ready: fangs >= 10,
      where: 'Search Mistralton Cave (Unova · Ch. 72 Jet Badge) — 10% find chance per visit. Unlocks Axew nest & wild spawns.',
      missingDetail: null,
      forecast: null
    });
  }

  // 3. Zygarde (#718)
  if (!dex['718']) {
    const cells = items['zygarde-cell'] || 0;
    const hasXerneas = ownedSet.has(716);
    const hasYveltal = ownedSet.has(717);
    const needsMon = [!hasXerneas && 'Xerneas (#716)', !hasYveltal && 'Yveltal (#717)'].filter(Boolean);
    quests.push({
      key: 'zygarde-cells',
      id: 718,
      title: 'Zygarde (#718)',
      progress: `Zygarde Cells: ${cells} / 100${needsMon.length ? ` · Need ${needsMon.join(' & ')}` : ''}`,
      ready: cells >= 100 && hasXerneas && hasYveltal,
      where: 'Defeat wild Pokémon on any Kalos route (5% drop chance). Cells only drop once you own both Xerneas and Yveltal.',
      missingDetail: null,
      forecast: null
    });
  }

  // 4. Rotom Forms (Wash, Fan, Frost, Heat)
  const rotomSpecs = [
    { key: 'rotom-wash',  id: 47902, title: 'Rotom Wash',  routeFr: 'Route 213',     skies: ['rain', 'storm'], night: false, climateOverride: null },
    { key: 'rotom-fan',   id: 47904, title: 'Rotom Fan',   routeFr: 'Les Éoliennes', skies: ['storm'],         night: false, climateOverride: { storm: 2, rain: 2, sun: 0.5 } },
    { key: 'rotom-frost', id: 47903, title: 'Rotom Frost', routeFr: 'Route 217',     skies: ['blizzard'],      night: true,  climateOverride: { blizzard: 6, snow: 1 } },
    { key: 'rotom-heat',  id: 47901, title: 'Rotom Heat',  routeFr: 'Route 227',     skies: ['ash', 'sun'],    night: false, climateOverride: { ash: 3, sun: 1 } }
  ];
  for (const rs of rotomSpecs) {
    if (gifts[rs.key]) continue;
    const loc = findRoute(rs.routeFr);
    const stepForWeather = loc ? { ...loc.step, ...(rs.climateOverride ? { climate: rs.climateOverride } : {}) } : null;
    const curW = stepForWeather ? weatherRes.weatherAt(stepForWeather, loc.ch, now) : null;
    const isNightNow = getDaytimeIndex(now) === 2;
    const activeNow = !!(curW && rs.skies.includes(curW) && (!rs.night || isNightNow));
    const fc = (!activeNow && stepForWeather)
      ? weatherRes.nextConditionWindow(stepForWeather, loc.ch, rs.skies, now, 72, rs.night)
      : null;
    quests.push({
      key: rs.key,
      id: rs.id,
      title: rs.title,
      progress: activeNow ? 'Weather active now! (25% static)' : `Needs ${rs.skies.join('/')}${rs.night ? ' + Night' : ''} (25% static)`,
      ready: activeNow,
      where: `Sinnoh · ${loc ? `Ch. ${loc.ch} (${loc.chapterName}) → ${tr(rs.routeFr)}` : tr(rs.routeFr)} (requires owning Rotom #479).`,
      missingDetail: null,
      forecast: fc
    });
  }

  return quests;
}

function isMegaChapterActive(key, slot) {
  let streak = 0;
  while (streak < 16 && fnvHash('mraid:' + key + '|' + (slot - streak)) < 0.075) streak++;
  return streak % 2 === 1;
}

function nextMegaChapterSlot(key, curSlot, slotMs, now, maxHours = 96) {
  for (let h = 1; h <= maxHours; h++) {
    const sl = curSlot + h;
    if (isMegaChapterActive(key, sl)) {
      const at = sl * slotMs;
      return { at, msUntil: Math.max(0, at - now) };
    }
  }
  return null;
}

function computeMegaTracker(gd, save, weatherRes, now, tr, monName) {
  const mega = save.mega || {};
  const gMap = mega.g || {};
  const sMap = mega.s || {};
  const rMap = mega.r || {};
  const nMap = mega.n || {};
  const qMap = mega.q || {};
  const waitMap = mega.wait || {};
  const slotMs = gd.weather?.SLOT_MS || 3600000;
  const curSlot = Math.floor(now / slotMs);
  const dtIdx = getDaytimeIndex(now);
  const isNight = dtIdx === 2;
  const isDay = dtIdx !== 2;

  const statusOf = key => {
    const g = Array.isArray(gMap[key]) ? gMap[key] : [0, 0];
    const s = Array.isArray(sMap[key]) ? sMap[key] : [0, 0];
    return {
      owned: (g[0] + g[1]) > 0,
      ownedShiny: (s[0] + s[1]) > 0,
      unused: g[0] || 0,
      unusedShiny: s[0] || 0
    };
  };

  const prettyKey = k => k.split('-').map(p => p[0].toUpperCase() + p.slice(1)).join(' ');
  const regLabel = rk => REGION_RANGES.find(r => r.key === rk)?.name || rk;

  function findStepByRegAndName(regKey, routeFr) {
    for (const c of gd.chapters || []) {
      if (regKey && regionOfChapter(c.ch).key !== regKey) continue;
      const st = (c.steps || []).find(s => s.name === routeFr);
      if (st) return { ch: c.ch, chapterName: tr(c.name), step: st };
    }
    return null;
  }

  const src = gd.megaSources || { chapters: [], wild: [], team: [], geodes: [] };

  // 1. Mega Chapter Raids
  const chapters = src.chapters.map(mc => {
    const st = statusOf(mc.key);
    const chObj = (gd.chapters || []).find(c => regionOfChapter(c.ch).key === mc.reg && c.name === mc.chapter);
    const activeNow = mc.when ? isMegaChapterActive(mc.key, curSlot) : true;
    const forecast = (!activeNow && mc.when) ? nextMegaChapterSlot(mc.key, curSlot, slotMs, now, 96) : null;
    const endAt = activeNow && mc.when ? (curSlot + 1) * slotMs : null;
    return {
      key: mc.key,
      name: prettyKey(mc.key),
      region: regLabel(mc.reg),
      ch: chObj?.ch ?? null,
      chapterName: tr(mc.chapter),
      routes: mc.at.map(tr),
      when: mc.when,
      trainer: mc.trainer || null,
      activeNow,
      endAt,
      forecast,
      attempts: rMap[mc.key] || 0,
      ...st
    };
  });

  // 2. Wild Grind Drops
  const wild = src.wild.map(w => {
    const st = statusOf(w.key);
    const attempts = nMap[w.tag || w.key] || 0;
    const locs = (w.at || []).map(spec => {
      const [rk, rFr] = spec.includes(':') ? spec.split(':') : [null, spec];
      const found = findStepByRegAndName(rk, rFr);
      return { regKey: rk, routeFr: rFr, routeEn: tr(rFr), ch: found?.ch ?? null, step: found?.step || null };
    });
    let activeNow = true;
    let forecast = null;
    if (w.when === 'day') {
      activeNow = isDay;
      if (!activeNow) {
        const d = new Date(now);
        const nxt = new Date(d);
        if (d.getHours() >= 8) nxt.setDate(nxt.getDate() + 1);
        nxt.setHours(8, 0, 0, 0);
        forecast = { condition: 'day', at: nxt.getTime(), msUntil: Math.max(0, nxt.getTime() - now) };
      }
    } else if (w.when === 'night') {
      activeNow = isNight;
      if (!activeNow) {
        const nxt = new Date(now);
        nxt.setHours(20, 0, 0, 0);
        forecast = { condition: 'night', at: nxt.getTime(), msUntil: Math.max(0, nxt.getTime() - now) };
      }
    } else if (w.when) {
      // Weather condition (e.g. rain)
      activeNow = false;
      for (const l of locs) {
        if (!l.step) continue;
        const cw = weatherRes.weatherAt(l.step, l.ch, now);
        if (cw === w.when) { activeNow = true; break; }
        const fc = weatherRes.nextConditionWindow(l.step, l.ch, [w.when], now, 72);
        if (fc && (!forecast || fc.at < forecast.at)) forecast = fc;
      }
    }
    return {
      key: w.key,
      name: prettyKey(w.key),
      famNames: w.fam.map(monName),
      ratePct: +(w.rate * 100).toFixed(1),
      when: w.when,
      locations: locs.length ? locs.map(l => (l.regKey ? `${regLabel(l.regKey)} · ${l.routeEn}` : l.routeEn)) : ['Any route with family'],
      activeNow,
      forecast: activeNow ? null : forecast,
      attempts,
      ...st
    };
  });

  // 3. Team-in-Location Drops
  const team = src.team.map(t => {
    const st = statusOf(t.key);
    const [rk, rFr] = t.at.split(':');
    const found = findStepByRegAndName(rk, rFr);
    let activeNow = true;
    let forecast = null;
    if (t.when === 'night') {
      activeNow = isNight;
      if (!activeNow) {
        const nxt = new Date(now);
        nxt.setHours(20, 0, 0, 0);
        forecast = { condition: 'night', at: nxt.getTime(), msUntil: Math.max(0, nxt.getTime() - now) };
      }
    } else if (t.when && found?.step) {
      const cw = weatherRes.weatherAt(found.step, found.ch, now);
      activeNow = cw === t.when;
      if (!activeNow) forecast = weatherRes.nextConditionWindow(found.step, found.ch, [t.when], now, 72);
    }
    return {
      key: t.key,
      name: prettyKey(t.key),
      location: `${regLabel(rk)} · ${tr(rFr)}`,
      ch: found?.ch ?? null,
      when: t.when,
      teamNames: t.team.map(monName),
      waitingPickup: t.key in waitMap,
      activeNow,
      forecast: activeNow ? null : forecast,
      attempts: qMap[t.key] || 0,
      ...st
    };
  });

  // 4. Underground Geodes
  const totalOpenedGeodes = (save.under?.opened || []).reduce((a, b) => a + b, 0);
  const unopenedGeodes = (save.under?.geodes || []).reduce((a, b) => a + b, 0);
  const geodes = src.geodes.map(k => ({
    key: k,
    name: prettyKey(k),
    ...statusOf(k)
  }));

  // 5. Milestones & Activities
  const allMons = [...(save.mons || []), ...(save.pension?.mons || []).map(p => p?.mon).filter(Boolean)];
  const maxRankOf = (id, shinyOnly = false) =>
    allMons.filter(m => m.id === id && (!shinyOnly || m.shiny)).reduce((mx, m) => Math.max(mx, m.rank || 0), 0);
  const au = Array.isArray(mega.au) ? mega.au : [0, 0];
  const milestones = [
    { key: 'gardevoirite',  name: 'Gardevoirite',  where: 'Underground: Raise Gardevoir to Rank 5 (Shiny Gardevoir for ✨)', progress: `Rank ${maxRankOf(282)}/5 · ✨R${maxRankOf(282, true)}/5`, ...statusOf('gardevoirite') },
    { key: 'salamencite',   name: 'Salamencite',   where: 'Underground: Raise Salamence to Rank 5 (Shiny Salamence for ✨)', progress: `Rank ${maxRankOf(373)}/5 · ✨R${maxRankOf(373, true)}/5`, ...statusOf('salamencite') },
    { key: 'garchompite',   name: 'Garchompite',   where: 'Underground: Raise Garchomp to Rank 5 (Shiny Garchomp for ✨)',   progress: `Rank ${maxRankOf(445)}/5 · ✨R${maxRankOf(445, true)}/5`, ...statusOf('garchompite') },
    { key: 'metagrossite',  name: 'Metagrossite',  where: 'Battle Tower: Floor 165 (Normal) · Floor 200 (✨ Shiny)',         progress: `Best F${save.tower?.best?.floor || 0} / 165 (✨200)`, ...statusOf('metagrossite') },
    { key: 'kangaskhanite', name: 'Kangaskhanite', where: 'Daycare: Hatch Kangaskhan egg (Shiny egg for ✨)',               progress: statusOf('kangaskhanite').owned ? (statusOf('kangaskhanite').ownedShiny ? 'Normal + ✨' : 'Normal ✓ · ✨—') : 'Hatch Kangaskhan', ...statusOf('kangaskhanite') },
    { key: 'audinite',      name: 'Audinite',      where: 'Daycare: 25 eggs with Audino (25 with Shiny Audino for ✨)',     progress: `${au[0] || 0}/25 · ✨${au[1] || 0}/25`, ...statusOf('audinite') },
    { key: 'alakazite',     name: 'Alakazite',     where: 'Casino: Coin Pusher top prize',                                  progress: `${save.casino?.n?.push?.coins || 0} coins pushed`, ...statusOf('alakazite') }
  ];

  const all42 = [...chapters, ...wild, ...team, ...geodes, ...milestones];
  const ownedTotal = all42.filter(x => x.owned).length;
  const ownedShinyTotal = all42.filter(x => x.ownedShiny).length;
  const liveRaidCount = chapters.filter(c => c.activeNow && (!c.owned || !c.ownedShiny)).length;

  return {
    ownedTotal,
    ownedShinyTotal,
    totalCount: all42.length,
    liveRaidCount,
    chapters,
    wild,
    team,
    geodes: { stones: geodes, totalOpenedGeodes, unopenedGeodes },
    milestones
  };
}

function getHabitatKey(step) {
  if (!step || step.kind !== 'route') return null;
  if (step.areas && step.areas.length) return `${step.name}|${step.areas.join('+')}`;
  return `${step.name}|species`;
}

function computeActiveWeights(hab, isNight, weather) {
  if (!hab) return {};
  const w = { ...(hab.base || {}) };
  if (isNight && hab.night) {
    for (const [id, val] of Object.entries(hab.night)) w[id] = val;
  }
  if (weather && hab[weather]) {
    for (const [id, val] of Object.entries(hab[weather])) w[id] = val;
  }
  const active = {};
  for (const [id, val] of Object.entries(w)) {
    if (Number(val) > 0) active[id] = Number(val);
  }
  return active;
}

function computeDailySpots(gd, paris, tr) {
  const spots = gd.dailySpots || [];
  const results = [];
  for (const sp of spots) {
    const picked = pickDailySpot(sp, paris.dayNum);
    const routeName = tr(picked.split('|')[0]);
    if (sp.honey) {
      const isRare = (sp.rare || []).some(arr => arr.includes(picked));
      results.push({
        kind: 'honey',
        label: 'Sinnoh Honey Tree',
        route: routeName,
        isRare,
        poolIds: Object.keys(sp.pool || {}).map(Number)
      });
    } else if (sp.id === 349) {
      const isHoenn = picked.includes('hoenn') || picked.startsWith('Route 1');
      results.push({
        kind: 'feebas',
        label: isHoenn ? 'Hoenn Feebas (#349)' : 'Sinnoh Feebas (#349)',
        route: routeName,
        isRare: false,
        poolIds: [349]
      });
    }
  }
  const safTypes = gd.safariDays?.types || [];
  const safariType = safTypes.length
    ? safTypes[((paris.dayNum % safTypes.length) + safTypes.length) % safTypes.length]
    : null;
  return { spots: results, safariType };
}

function computeMissingForms(gd, save, weatherRes, now) {
  const dex = save.dex || {};

  // 1. Unown (28 letters: 201 = A, 20101..20127 = B..Z, !, ?)
  const ruinesHab = gd.habitats["Ruines d'Alpha|species"] || {};
  let ruinesStep = null, ruinesCh = null;
  for (const c of gd.chapters) {
    const st = (c.steps || []).find(s => s.name === "Ruines d'Alpha");
    if (st) { ruinesStep = st; ruinesCh = c.ch; break; }
  }
  const unownMissing = [];
  for (let i = 0; i < UNOWN_LETTERS.length; i++) {
    const id = i === 0 ? 201 : 20100 + i;
    if (dex[String(id)]) continue;
    const conds = [];
    for (const b of ['base', 'night', 'rain', 'storm']) {
      if ((ruinesHab[b]?.[String(id)] || 0) > 0) conds.push(b);
    }
    const forecast = (ruinesStep && !conds.includes('base') && conds.length)
      ? weatherRes.nextConditionWindow(ruinesStep, ruinesCh, conds, now, 72)
      : null;
    const curW = ruinesStep ? weatherRes.weatherAt(ruinesStep, ruinesCh, now) : null;
    const activeNow = conds.includes('base') || (conds.includes('night') && getDaytimeIndex(now) === 2) || (curW && conds.includes(curW));
    unownMissing.push({
      id,
      letter: UNOWN_LETTERS[i],
      conditions: conds.length ? conds : ['storm'],
      activeNow: !!activeNow,
      forecast
    });
  }

  // Helper to group forms by base species ID(s)
  const forms = gd.forms || [];
  function missingByBase(baseIds, includeBaseName = null) {
    const list = [];
    for (const bid of baseIds) {
      if (includeBaseName && !dex[String(bid)]) {
        list.push({ id: bid, base: bid, label: includeBaseName, cond: null });
      }
      for (const f of forms.filter(x => x.base === bid)) {
        if (!dex[String(f.id)]) {
          const clean = (f.slug || f.form || `#${f.id}`).replace(/^[a-z0-9]+-/, '');
          list.push({
            id: f.id,
            base: f.base,
            label: clean,
            formFr: f.form,
            cond: f.weather ? f.weather.join('/') : (f.season || null)
          });
        }
      }
    }
    const total = baseIds.reduce((acc, bid) => acc + (includeBaseName ? 1 : 0) + forms.filter(x => x.base === bid).length, 0);
    return { missing: list, owned: total - list.length, total };
  }

  return {
    unown: {
      owned: 28 - unownMissing.length,
      total: 28,
      missing: unownMissing
    },
    rotom: missingByBase([479], 'base'),
    deerlingSawsbuck: missingByBase([585, 586], 'spring'),
    vivillon: missingByBase([666], 'meadow'),
    castform: missingByBase([351], 'normal'),
    flabebeLine: missingByBase([669, 670, 671]),
    pumpkabooLine: missingByBase([710, 711]),
    furfrou: missingByBase([676])
  };
}

function buildTrackerReport(gd, save, now = Date.now()) {
  const names = gd.pokemon || {};
  const i18n = gd.i18n || {};
  const itemsEn = gd.itemsEn || {};
  const tr = s => (s && i18n[s]) || s;
  const itemName = slug => (slug && itemsEn[slug]) || slug;
  const monName = id => names[String(id)] || `#${id}`;
  const dex = save.dex || {};
  const seen = save.seen || {};
  const unlockedCh = save.adv?.unlocked ?? 0;
  const unlockedRegions = new Set(['kanto', ...(save.travel?.to || [])]);
  const daytime = getDaytimeInfo(now);
  const isNight = daytime.index === 2;
  const paris = parisDateParts(now);
  const weatherRes = createWeatherResolver(gd, save);
  const dailySpots = computeDailySpots(gd, paris, tr);

  // 1. ROAMERS
  const activeRoamers = [];
  const caughtRoamers = new Set((save.roam?.caught || []).map(Number));
  for (const [idStr, info] of Object.entries(save.roam?.at || {})) {
    const id = Number(idStr);
    const ch = info.ch;
    const chapter = gd.chapters[ch];
    const reg = regionOfChapter(ch);
    const routes = [...new Set((chapter?.steps || []).filter(s => s.kind === 'route' && !isIndoorStep(s)).map(s => tr(s.name)))];
    activeRoamers.push({
      id,
      name: monName(id),
      ch,
      chapterName: tr(chapter?.name) || `Chapter ${ch}`,
      region: reg.name,
      regKey: reg.key,
      routes: routes.slice(0, 4),
      weather: gd.roaming?.WEATHER?.[idStr] || null,
      until: info.until,
      msLeft: Math.max(0, info.until - now),
      tries: save.legTries?.[idStr] || 0,
      caught: caughtRoamers.has(id) || !!dex[idStr]
    });
  }
  const allRoamerIds = (gd.roaming?.GROUPS || []).flatMap(g => g.ids.map(id => ({
    id, name: monName(id), regions: g.regions, unlock: g.unlock,
    unlocked: typeof g.unlock === 'string' ? (save.adv?.badges || []).includes(g.unlock) : !!dex[String(g.unlock)],
    caught: caughtRoamers.has(id) || !!dex[String(id)],
    active: activeRoamers.some(r => r.id === id)
  })));

  // 2. MISSING POKEDEX (1..721) + WHERE TO CATCH NOW / EVOLVE NOW / FORECAST
  const missingIds = [];
  for (let id = 1; id <= 721; id++) {
    if (!dex[String(id)]) missingIds.push(id);
  }
  const missingSet = new Set(missingIds);

  const gifts = save.adv?.gifts || {};
  const safariZone = gd.safariDays?.zone || 'Safari des Amis';
  const safariTypes = gd.safariDays?.types || [];
  const pokemonTypes = gd.pokemonTypes || {};

  const speciesRoutes = new Map();
  for (const chapter of gd.chapters) {
    const reg = regionOfChapter(chapter.ch);
    const isUnlocked = chapter.ch <= unlockedCh && unlockedRegions.has(reg.key);
    if (!isUnlocked) continue;
    for (const step of chapter.steps || []) {
      if (step.kind !== 'route') continue;
      const habKey = getHabitatKey(step);
      const hab = gd.habitats[habKey];
      if (!hab) continue;

      // Determine quest-locked species in this habitat
      const questLocked = new Set();
      for (const [k, obj] of Object.entries(hab)) {
        if (k.startsWith('quest:') && !gifts[k.slice(6)] && obj && typeof obj === 'object') {
          for (const idStr of Object.keys(obj)) questLocked.add(Number(idStr));
        }
      }

      const isSafari = step.name === safariZone;
      const curWeather = weatherRes.weatherAt(step, chapter.ch, now);
      const activeWeights = computeActiveWeights(hab, isNight, curWeather);

      const buckets = ['base', 'night', 'rain', 'storm', 'sun', 'snow', 'sand', 'fog', 'ash', 'blizzard'];
      const possible = new Map();
      for (const b of buckets) {
        if (!hab[b]) continue;
        for (const [idStr, val] of Object.entries(hab[b])) {
          const id = Number(idStr);
          if (!missingSet.has(id) || questLocked.has(id)) continue;
          if (Number(val) <= 0) continue;
          if (!possible.has(id)) possible.set(id, new Set());
          possible.get(id).add(b);
        }
      }
      for (const [id, bSet] of possible.entries()) {
        const monTypes = pokemonTypes[String(id)] || [];
        const safariMatchesToday = !isSafari || !dailySpots.safariType || monTypes.includes(dailySpots.safariType);
        const wNow = safariMatchesToday ? (activeWeights[String(id)] || 0) : 0;
        const conds = [...bSet];
        if (!speciesRoutes.has(id)) speciesRoutes.set(id, []);
        speciesRoutes.get(id).push({
          ch: chapter.ch,
          chapterName: tr(chapter.name),
          regKey: reg.key,
          regName: reg.name,
          route: tr(step.name),
          stepObj: step,
          isSafari,
          safariMatchesToday,
          safariForecast: isSafari && !safariMatchesToday ? nextSafariTypeDay(monTypes, paris.dayNum, safariTypes) : null,
          conditions: conds,
          activeNow: wNow > 0,
          weightNow: wNow,
          weatherNow: curWeather || 'clear'
        });
      }
    }
  }

  const revEvo = new Map();
  for (const [fromStr, list] of Object.entries(gd.evolutions || {})) {
    const fromId = Number(fromStr);
    for (const ev of list || []) {
      if (!revEvo.has(ev.to)) revEvo.set(ev.to, []);
      revEvo.get(ev.to).push({ fromId, ...ev });
    }
  }
  const ownedSpeciesSet = new Set([
    ...(save.mons || []).map(m => m.id),
    ...(save.pension?.mons || []).map(p => p?.mon?.id).filter(Boolean)
  ]);

  const catchNow = [];
  const waitingWild = [];
  const evolveNow = [];
  const otherMissing = [];

  for (const id of missingIds) {
    const reg = regionOfDex(id);
    const routes = speciesRoutes.get(id) || [];
    const activeRoutes = routes.filter(r => r.activeNow).sort((a, b) => b.weightNow - a.weightNow);
    const baseEntry = {
      id,
      name: monName(id),
      regKey: reg?.key || 'other',
      regName: reg?.name || 'Other',
      seen: !!seen[String(id)]
    };

    const evoSources = (revEvo.get(id) || []).filter(e => ownedSpeciesSet.has(e.fromId));
    if (evoSources.length) {
      const ev = evoSources[0];
      const hasItem = ev.item ? (save.items?.[ev.item] || 0) > 0 : true;
      evolveNow.push({
        ...baseEntry,
        fromId: ev.fromId,
        fromName: monName(ev.fromId),
        level: ev.level || null,
        item: ev.item ? itemName(ev.item) : null,
        hasItem,
        trade: !!ev.trade,
        cond: ev.cond || ev.time || null
      });
    }

    if (activeRoutes.length) {
      const strip = r => ({ ch: r.ch, chapterName: r.chapterName, regKey: r.regKey, regName: r.regName, route: r.route, conditions: r.conditions, weightNow: r.weightNow, weatherNow: r.weatherNow });
      catchNow.push({
        ...baseEntry,
        bestRoute: strip(activeRoutes[0]),
        routeCount: activeRoutes.length,
        allRoutes: activeRoutes.slice(0, 4).map(strip)
      });
    } else if (routes.length) {
      // Compute earliest forecast across non-safari (or today-matching safari) routes, or Safari type day forecast
      let bestForecast = null;
      let bestSafariFc = null;
      let bestRoute = routes[0];
      for (const rt of routes) {
        if (rt.isSafari && !rt.safariMatchesToday) {
          if (rt.safariForecast && (!bestSafariFc || rt.safariForecast.daysUntil < bestSafariFc.daysUntil)) {
            bestSafariFc = rt.safariForecast;
            if (!bestForecast) bestRoute = rt;
          }
          continue;
        }
        const fc = weatherRes.nextConditionWindow(rt.stepObj, rt.ch, rt.conditions, now, 72);
        if (fc && (!bestForecast || fc.at < bestForecast.at)) {
          bestForecast = fc;
          bestRoute = rt;
        }
      }
      waitingWild.push({
        ...baseEntry,
        sampleRoute: { ch: bestRoute.ch, chapterName: bestRoute.chapterName, regName: bestRoute.regName, route: bestRoute.route },
        neededConditions: [...new Set(routes.flatMap(r => r.conditions))],
        forecast: bestForecast,
        safariForecast: bestForecast ? null : bestSafariFc
      });
    } else if (!evoSources.length) {
      let hint = 'Zone / Event / Trade / Fossil';
      if (allRoamerIds.some(r => r.id === id)) hint = 'Roaming Legendary';
      else if (id === 442) hint = 'Quest-locked: 108 Souls + 16 Sinnoh Ghosts (see Quest Unlocks)';
      else if (id === 610 || id === 611) hint = 'Quest-locked: 10 Broken Fangs in Mistralton Cave (see Quest Unlocks)';
      else if (id === 718) hint = 'Quest-locked: 100 Zygarde Cells in Kalos (see Quest Unlocks)';
      else if (revEvo.has(id)) {
        const pre = revEvo.get(id)[0];
        hint = `Evolves from ${monName(pre.fromId)} (#${pre.fromId})`;
      } else if (id === 490 || id === 489) hint = 'Manaphy Egg (Route 220 loot) / Breed Phione';
      otherMissing.push({ ...baseEntry, hint });
    }
  }
  // Sort waitingWild: soonest weather/night forecast first, then soonest Safari type day
  waitingWild.sort((a, b) => {
    const ta = a.forecast ? a.forecast.msUntil : (a.safariForecast ? a.safariForecast.daysUntil * 86400000 : Infinity);
    const tb = b.forecast ? b.forecast.msUntil : (b.safariForecast ? b.safariForecast.daysUntil * 86400000 : Infinity);
    return ta - tb;
  });

  // 3. EVENTS & DAILIES (Europe/Paris reset)
  const under = save.under || {};
  const underToday = under.day === paris.ymd;
  const underSent = underToday ? (under.sent || 0) : 0;
  const underSlotsUnlocked = 1 + (under.bay || 0);
  const underMaxDaily = 8 + (under.bay >= 1 ? 1 : 0) + (under.bay >= 2 ? 1 : 0);
  const activeExpeditions = (under.slots || []).map(sl => {
    const start = sl.start || 0;
    const end = sl.end || 0;
    const totalMs = Math.max(1, end - start);
    const pct = end > start ? Math.max(0, Math.min(100, Math.round(((now - start) / totalMs) * 100))) : 100;
    const floors = sl.res?.floors || 0;
    const curFloor = Math.round((pct / 100) * floors);
    let shards = 0, geodes = 0;
    for (const fl of (sl.res?.loot || [])) {
      for (const it of fl || []) {
        if (it?.k === 'shards') shards += it.n || 1;
        else if (it?.k === 'geode') geodes++;
      }
    }
    return {
      theme: sl.theme,
      floors,
      curFloor,
      pct,
      shards,
      geodes,
      end,
      msLeft: Math.max(0, end - now),
      done: end <= now
    };
  });
  const unopenedGeodes = (under.geodes || []).reduce((a, b) => a + b, 0);

  const raidsDone = save.raids?.done || {};
  const raidRegions = [...unlockedRegions].map(rk => ({
    regKey: rk,
    regName: REGION_RANGES.find(r => r.key === rk)?.name || rk,
    doneToday: !!raidsDone[`${rk}|${paris.ymd}`]
  }));

  const wb = save.wb || {};
  const wbAttacksUsed = wb.n || 0;
  const wbRemaining = wb.live ? Math.max(0, 3 - wbAttacksUsed) : 0;

  const candyAvailable = save.candy?.played !== paris.ymd;
  const candyRun = save.candy?.run ? {
    type: save.candy.run.type || null,
    floor: save.candy.run.floor || 1,
    ms: save.candy.run.ms || 0,
    secPerFloor: save.candy.run.floor > 0 ? Math.round((save.candy.run.ms || 0) / 1000 / save.candy.run.floor) : 0,
    aliveCount: (save.candy.run.mons || []).filter(m => m.hp == null || m.hp > 0).length,
    teamCount: (save.candy.run.mons || []).length,
    got: save.candy.run.got || {}
  } : null;

  const tower = save.tower || {};
  const towerRun = tower.run ? {
    floor: tower.run.floor || 1,
    ms: tower.run.ms || 0,
    secPerFloor: tower.run.floor > 0 ? Math.round((tower.run.ms || 0) / 1000 / tower.run.floor) : 0,
    aliveCount: (tower.run.mons || []).filter(m => m.hp == null || m.hp > 0).length,
    teamCount: (tower.run.mons || []).length
  } : null;

  const blocAvailable = save.bloc?.played !== paris.ymd;
  const blocLast = save.bloc?.last ? {
    day: save.bloc.last.day,
    bossName: monName(save.bloc.last.boss),
    taste: save.bloc.last.taste,
    step: save.bloc.last.step,
    dmg: save.bloc.last.dmg || 0
  } : null;

  const noelOn = !!gd.noel?.ON && paris.month === 12 && paris.day >= (gd.noel.FIRST || 6) && paris.day <= (gd.noel.LAST || 25);
  const noelClaimedToday = !!save.noel?.got?.[String(paris.day)];
  const noelTotalClaimed = Object.keys(save.noel?.got || {}).length;

  const aurora = save.aurora ? {
    week: save.aurora.week || null,
    species: save.aurora.id ? monName(save.aurora.id) : null
  } : null;

  const megaG = save.mega?.g || {};
  const megaOwnedCount = Object.keys(megaG).length;
  const megaReadyToUse = Object.entries(megaG)
    .filter(([, arr]) => Array.isArray(arr) && arr[0] > 0)
    .map(([key, arr]) => ({ key, count: arr[0] }));

  const buffs = Object.entries(save.buffs || {}).map(([slot, b]) => ({
    slot,
    key: b?.key || null,
    until: b?.until || 0,
    active: (b?.until || 0) > now,
    msLeft: Math.max(0, (b?.until || 0) - now)
  }));

  const pensionEggs = (save.pension?.eggs || []).length;
  const pensionMons = (save.pension?.mons || []).map(p => ({
    id: p?.mon?.id,
    name: monName(p?.mon?.id),
    shiny: !!p?.mon?.shiny,
    candy: p?.candy || 0
  }));

  // 4. COMPLETION CHECKLISTS & MISSING ALTERNATE FORMS
  const ownedPlates = Object.keys(under.plates || {});
  const missingPlates = ALL_ARCEUS_PLATES.filter(p => !under.plates?.[p]);

  const readyNpcTrades = (save.npcOffers || [])
    .filter(o => o.ready)
    .map(o => ({
      giveId: o.give, giveName: monName(o.give),
      getId: o.get, getName: monName(o.get),
      town: tr(o.town), reg: o.reg
    }));

  const badgesTotal = (save.adv?.badges || []).length;
  const badgesPolished = Object.keys(save.badgeShine || {}).length;
  const shinyDexCount = Object.values(dex).filter(v => v && (v.shiny || v.s)).length;

  const legTries = Object.entries(save.legTries || {}).map(([idStr, tries]) => ({
    id: Number(idStr),
    name: monName(Number(idStr)),
    tries
  })).sort((a, b) => b.tries - a.tries);

  const forms = computeMissingForms(gd, save, weatherRes, now);
  const questUnlocks = computeQuestUnlocks(gd, save, weatherRes, now, tr, monName);
  const megaTracker = computeMegaTracker(gd, save, weatherRes, now, tr, monName);

  return {
    meta: {
      trainer: save.trainer?.name || 'Trainer',
      now,
      parisDate: paris.ymd,
      daytime,
      dexCaught: 721 - missingIds.length,
      dexTotal: 721,
      missingCount: missingIds.length
    },
    roamers: {
      active: activeRoamers,
      all: allRoamerIds
    },
    missing: {
      catchNow,
      evolveNow,
      waitingWild,
      otherMissing
    },
    questUnlocks,
    megaTracker,
    events: {
      dailySpots,
      underground: {
        sentToday: underSent,
        maxDaily: underMaxDaily,
        remainingSends: Math.max(0, underMaxDaily - underSent),
        slotsUnlocked: underSlotsUnlocked,
        activeExpeditions,
        unopenedGeodes
      },
      raids: raidRegions,
      worldBoss: {
        live: !!wb.live,
        edition: wb.ed || 0,
        attacksUsed: wbAttacksUsed,
        remaining: wbRemaining,
        dmg: wb.dmg || 0
      },
      candy: { available: candyAvailable, best: save.candy?.best || 0, lastPlayed: save.candy?.played || null, run: candyRun, total: save.candy?.total || {} },
      tower: { best: tower.best || null, bp: tower.bp || 0, bpIn: tower.bpIn || 0, bpOut: tower.bpOut || 0, run: towerRun },
      bloc: { available: blocAvailable, best: save.bloc?.best || 0, lastPlayed: save.bloc?.played || null, last: blocLast },
      noel: { active: noelOn, day: paris.day, claimedToday: noelClaimedToday, totalClaimed: noelTotalClaimed },
      aurora,
      mega: { ownedCount: megaOwnedCount, totalCount: (gd.megaGems || []).length || 42, readyToUse: megaReadyToUse },
      pension: { eggs: pensionEggs, mons: pensionMons },
      buffs
    },
    completion: {
      plates: { owned: ownedPlates, missing: missingPlates, total: ALL_ARCEUS_PLATES.length },
      readyNpcTrades,
      badges: { total: badgesTotal, polished: badgesPolished },
      unown: { caught: forms.unown.owned, total: forms.unown.total },
      forms,
      shinyDex: { caught: shinyDexCount, seenShiny: Object.keys(save.seenShiny || {}).length },
      megaStones: { owned: megaOwnedCount, total: (gd.megaGems || []).length || 42 },
      zoneWinsCount: Object.keys(save.zoneWins || {}).length,
      legTries
    }
  };
}

if (typeof window !== 'undefined') {
  window.PokeCatchEngine = { buildTrackerReport, WEATHER_ICONS };
}
