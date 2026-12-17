let GAME_DATA = null;
let BATTLE_DATA = null;
let LIVE_SAVE = null;
let REPORT = null;
let ACTIVE_TAB = 'roamers';
let REGION_FILTER = 'all';
let MEGA_FILTER = 'missing-normal'; // 'missing-normal' | 'missing-shiny' | 'all'
let BOSS_ID = 70181; // Default: Mega Pidgeot (auto-switches to live boss if fighting)
let BOSS_MANUALLY_PICKED = false;
let BOSS_MODE = 'balanced';
let BOSS_TIER = 0; // 0 = Normal, 1..5 = Elite Tier I..V
let CUSTOM_TEAM_UIDS = [];
let LAST_BOSS_RES = null;
let LIVE_FIGHT = null;
let MONITOR_STATUS = null;
let BATTLE_LOGS = [];
let LOGS_SHOW_ALL = false;
let LVL_TARGET_RANK = 1;
let LVL_MON_UID = '';
let LVL_START_MODE = 'rankup'; // 'rankup' (Lv. 5) | 'current' (mon's current level)
let LVL_USE_BP = true;
let LVL_USE_SHARDS = true;
let LVL_EXTRA_RARE = 0;
let NOTIFY_PREFS = {
  enabled: true,
  bossCaptured: true,
  bossDefeated: false,
  shinyBoss: true,
  underground: true,
  buffs: true,
  megaRaid: true,
  roamer: true,
  runs: true
};
const DETAILS_STATE = new Map();
let TICK_TIMER = null;

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}

function fmtDuration(ms) {
  if (ms <= 0) return 'Now';
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

function fmtClock(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

async function loadGameData() {
  if (GAME_DATA) return GAME_DATA;
  const res = await fetch(chrome.runtime.getURL('data/game-data.json'));
  GAME_DATA = await res.json();
  return GAME_DATA;
}

async function loadBattleData() {
  if (BATTLE_DATA) return BATTLE_DATA;
  const res = await fetch(chrome.runtime.getURL('data/battle-data.json'));
  BATTLE_DATA = await res.json();
  return BATTLE_DATA;
}

async function fetchLiveSave() {
  const tabs = await chrome.tabs.query({ url: 'https://pokecatch-online.app/*' });
  if (!tabs.length) {
    throw new Error('No open pokecatch-online.app tab found. Open the game tab and click refresh.');
  }
  const tab = tabs.find(t => t.active) || tabs[0];
  const ask = () => new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tab.id, { type: 'POKECATCH_GET_SAVE' }, resp => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(resp);
    });
  });

  let resp = null;
  try { resp = await ask(); } catch (_) {}
  if ((!resp?.ok || !resp.monitorStatus) && chrome.scripting?.executeScript) {
    // Auto-inject latest content.js into the open game tab without needing a page reload
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
      resp = await ask();
    } catch (_) {}
  }
  if (!resp?.ok || !resp.save) {
    throw new Error(resp?.error || 'Could not reach content script. Click Reload in chrome://extensions and refresh the pokecatch-online.app tab.');
  }
  return resp;
}

function renderRoamers(r) {
  const { active, all } = r.roamers;
  const wIcons = window.PokeCatchEngine.WEATHER_ICONS;
  let html = `<div class="section-title"><span>Active Roamers Right Now</span><span>${active.length} live</span></div>`;

  if (!active.length) {
    html += `<div class="empty">No active roamers currently tracked in save.</div>`;
  } else {
    for (const rm of active) {
      const wIcon = wIcons[rm.weather] || '🌤️';
      const left = Math.max(0, rm.until - Date.now());
      html += `
        <div class="card">
          <div class="card-row">
            <div class="card-title">#${rm.id} ${esc(rm.name)} ${rm.caught ? '<span class="pill pill-green">Caught</span>' : '<span class="pill pill-amber">Uncaught</span>'}</div>
            <span class="pill pill-accent mono" data-until="${rm.until}">${fmtDuration(left)}</span>
          </div>
          <div class="card-meta">
            <strong>${esc(rm.region)}</strong> · Ch. ${rm.ch} (${esc(rm.chapterName)}) · ${wIcon} ${esc(rm.weather || 'clear')}
          </div>
          <div class="card-meta">
            Routes: ${esc(rm.routes.join(', ') || 'Outdoor routes')} · Capture tries: <strong>${rm.tries}</strong>
          </div>
        </div>`;
    }
  }

  const caught = all.filter(x => x.caught);
  html += `<div class="section-title"><span>All Roamers Checklist</span><span>${caught.length}/${all.length} caught</span></div>`;
  html += `<div class="card"><div class="chips">`;
  for (const x of all) {
    const cls = x.caught ? 'pill-green' : (x.active ? 'pill-amber' : '');
    html += `<span class="pill ${cls}">#${x.id} ${esc(x.name)}${x.caught ? ' ✓' : x.active ? ' ★' : ''}</span>`;
  }
  html += `</div></div>`;
  html += `<div class="card-meta" style="padding:0 2px;">Roamers move every 15 minutes and require the region Champion badge.</div>`;
  return html;
}

function renderCatchNow(r) {
  const { catchNow, evolveNow, waitingWild, otherMissing } = r.missing;
  const wIcons = window.PokeCatchEngine.WEATHER_ICONS;

  const regions = ['all', 'kanto', 'johto', 'hoenn', 'sinnoh', 'unova', 'kalos'];
  let html = `<div class="filter-bar">`;
  for (const rk of regions) {
    const cnt = rk === 'all'
      ? catchNow.length + evolveNow.length
      : catchNow.filter(x => x.regKey === rk).length + evolveNow.filter(x => x.regKey === rk).length;
    if (rk !== 'all' && cnt === 0) continue;
    html += `<button class="filter-btn ${REGION_FILTER === rk ? 'active' : ''}" data-reg="${rk}">${rk === 'all' ? 'All' : rk[0].toUpperCase() + rk.slice(1)} (${cnt})</button>`;
  }
  html += `</div>`;

  const fCatch = REGION_FILTER === 'all' ? catchNow : catchNow.filter(x => x.regKey === REGION_FILTER);
  const fEvo = REGION_FILTER === 'all' ? evolveNow : evolveNow.filter(x => x.regKey === REGION_FILTER);
  const fWait = REGION_FILTER === 'all' ? waitingWild : waitingWild.filter(x => x.regKey === REGION_FILTER);
  const fOther = REGION_FILTER === 'all' ? otherMissing : otherMissing.filter(x => x.regKey === REGION_FILTER);

  html += `<div class="section-title"><span>Wild & Available Right Now</span><span>${fCatch.length} species</span></div>`;
  if (!fCatch.length) {
    html += `<div class="card"><div class="card-meta">No missing wild species match this filter right now.</div></div>`;
  } else {
    for (const m of fCatch) {
      const rt = m.bestRoute;
      const condPill = rt.conditions.includes('base')
        ? `<span class="pill pill-green">Always</span>`
        : `<span class="pill pill-purple">${esc(rt.conditions.join('/'))}</span>`;
      const wIcon = wIcons[rt.weatherNow] || '🌤️';
      html += `
        <div class="card">
          <div class="card-row">
            <div class="card-title">#${m.id} ${esc(m.name)} ${m.seen ? '<span class="pill">Seen</span>' : ''}</div>
            ${condPill}
          </div>
          <div class="card-meta">
            <strong>${esc(rt.regName)}</strong> · Ch. ${rt.ch} (${esc(rt.chapterName)}) → <strong>${esc(rt.route)}</strong>
            ${m.routeCount > 1 ? `(+${m.routeCount - 1} more)` : ''}
          </div>
          <div class="card-meta">Now: ${wIcon} ${esc(rt.weatherNow)} · Weight: ${rt.weightNow}</div>
        </div>`;
    }
  }

  html += `<div class="section-title"><span>Evolvable Now from Owned Box</span><span>${fEvo.length} species</span></div>`;
  if (!fEvo.length) {
    html += `<div class="card"><div class="card-meta">None evolvable from currently owned Pokémon.</div></div>`;
  } else {
    for (const e of fEvo) {
      const reqParts = [];
      if (e.level) reqParts.push(`Lv.${e.level}`);
      if (e.item) reqParts.push(`${e.item}${e.hasItem ? ' ✓' : ' (missing)'}`);
      if (e.trade) reqParts.push('Link Cable / Trade');
      if (e.cond) reqParts.push(String(e.cond));
      html += `
        <div class="card">
          <div class="card-row">
            <div class="card-title">#${e.id} ${esc(e.name)}</div>
            <span class="pill ${e.hasItem ? 'pill-green' : 'pill-amber'}">Evolve</span>
          </div>
          <div class="card-meta">From owned <strong>${esc(e.fromName)}</strong> (#${e.fromId}) · ${esc(reqParts.join(' · ') || 'Evolution')}</div>
        </div>`;
    }
  }

  if (fWait.length) {
    html += `<details open><summary>⏳ Weather / Night / Safari Forecast (${fWait.length})</summary>`;
    for (const w of fWait) {
      const fc = w.forecast;
      const sfc = w.safariForecast;
      let fcHtml = '';
      if (fc) {
        fcHtml = `<span class="pill pill-purple">${wIcons[fc.condition] || ''} ${esc(fc.condition)} in <span class="mono" data-until="${fc.at}">${fmtDuration(Math.max(0, fc.at - Date.now()))}</span> (${fmtClock(fc.at)})</span>`;
      } else if (sfc) {
        fcHtml = `<span class="pill pill-amber">🌿 ${esc(sfc.type.toUpperCase())} day in ${sfc.daysUntil}d</span>`;
      } else {
        fcHtml = `<span class="pill">None in 72h (${esc(w.neededConditions.join('/'))})</span>`;
      }
      html += `
        <div class="card">
          <div class="card-row">
            <div class="card-title">#${w.id} ${esc(w.name)}</div>
            ${fcHtml}
          </div>
          <div class="card-meta">${esc(w.sampleRoute.regName)} · Ch. ${w.sampleRoute.ch} (${esc(w.sampleRoute.chapterName)}) → <strong>${esc(w.sampleRoute.route)}</strong></div>
        </div>`;
    }
    html += `</details>`;
  }

  if (r.questUnlocks?.length) {
    html += `<details open><summary>📜 Quest Unlocks & Farming Locations (${r.questUnlocks.length})</summary>`;
    for (const q of r.questUnlocks) {
      let badgeHtml = q.ready
        ? `<span class="pill pill-green">Ready!</span>`
        : `<span class="pill pill-amber">Locked</span>`;
      if (q.forecast) {
        const wKey = q.forecast.condition.split(' ')[0];
        badgeHtml = `<span class="pill pill-purple">${wIcons[wKey] || ''} ${esc(q.forecast.condition)} in <span class="mono" data-until="${q.forecast.at}">${fmtDuration(Math.max(0, q.forecast.at - Date.now()))}</span> (${fmtClock(q.forecast.at)})</span>`;
      }
      html += `
        <div class="card">
          <div class="card-row">
            <div class="card-title">${esc(q.title)}</div>
            ${badgeHtml}
          </div>
          <div class="card-meta"><strong>${esc(q.progress)}</strong></div>
          ${q.missingDetail ? `<div class="card-meta" style="color:var(--amber);">${esc(q.missingDetail)}</div>` : ''}
          <div class="card-meta">📍 ${esc(q.where)}</div>
        </div>`;
    }
    html += `</details>`;
  }

  if (fOther.length) {
    html += `<details><summary>🎯 Zones / Roamers / Fossils / Events (${fOther.length})</summary>`;
    for (const o of fOther) {
      html += `
        <div class="card">
          <div class="card-row">
            <div class="card-title">#${o.id} ${esc(o.name)}</div>
            <span class="pill">${esc(o.regName)}</span>
          </div>
          <div class="card-meta">${esc(o.hint)}</div>
        </div>`;
    }
    html += `</details>`;
  }

  return html;
}

function renderMegas(r) {
  const mt = r.megaTracker;
  const wIcons = window.PokeCatchEngine.WEATHER_ICONS;
  const filterFn = x => {
    if (MEGA_FILTER === 'missing-normal') return !x.owned;
    if (MEGA_FILTER === 'missing-shiny') return !x.ownedShiny;
    return true;
  };
  const ownedBadge = x => {
    const nPill = x.owned ? `<span class="pill pill-green">N ✓</span>` : `<span class="pill">N —</span>`;
    const sPill = x.ownedShiny ? `<span class="pill pill-amber">✨ ✓</span>` : `<span class="pill">✨ —</span>`;
    return `${nPill} ${sPill}`;
  };
  const isDoneForFilter = x =>
    (MEGA_FILTER === 'missing-normal' && x.owned) ||
    (MEGA_FILTER === 'missing-shiny' && x.ownedShiny) ||
    (MEGA_FILTER === 'all' && x.owned && x.ownedShiny);

  let html = `<div class="grid-2" style="margin-bottom:8px;">
    <div class="stat-box"><div class="stat-val">${mt.ownedTotal} / ${mt.totalCount}</div><div class="stat-lbl">Normal Mega Stones</div></div>
    <div class="stat-box"><div class="stat-val">✨ ${mt.ownedShinyTotal} / ${mt.totalCount}</div><div class="stat-lbl">Shiny Mega Stones</div></div>
  </div>`;

  html += `<div class="filter-bar">
    <button class="filter-btn ${MEGA_FILTER === 'missing-normal' ? 'active' : ''}" data-mega-mode="missing-normal">Missing Normal (${mt.totalCount - mt.ownedTotal})</button>
    <button class="filter-btn ${MEGA_FILTER === 'missing-shiny' ? 'active' : ''}" data-mega-mode="missing-shiny">✨ Missing Shiny (${mt.totalCount - mt.ownedShinyTotal})</button>
    <button class="filter-btn ${MEGA_FILTER === 'all' ? 'active' : ''}" data-mega-mode="all">All (${mt.totalCount})</button>
  </div>`;

  // 1. Mega Chapter Raids
  const chList = mt.chapters.filter(filterFn).sort((a, b) => {
    if (a.activeNow !== b.activeNow) return a.activeNow ? -1 : 1;
    return (a.forecast?.at ?? Infinity) - (b.forecast?.at ?? Infinity);
  });
  html += `<div class="section-title"><span>⚔️ Mega Chapter Raids (3% drop · 10% ✨)</span><span>${chList.length}</span></div>`;
  for (const mc of chList) {
    let statusPill = '';
    if (isDoneForFilter(mc)) statusPill = `<span class="pill pill-green">Complete</span>`;
    else if (mc.activeNow && mc.endAt) statusPill = `<span class="pill pill-green">LIVE · <span class="mono" data-until="${mc.endAt}">${fmtDuration(Math.max(0, mc.endAt - Date.now()))}</span></span>`;
    else if (mc.activeNow) statusPill = `<span class="pill pill-green">Always Active</span>`;
    else if (mc.forecast) statusPill = `<span class="pill pill-purple">${wIcons[mc.when] || ''} in <span class="mono" data-until="${mc.forecast.at}">${fmtDuration(Math.max(0, mc.forecast.at - Date.now()))}</span> (${fmtClock(mc.forecast.at)})</span>`;
    else statusPill = `<span class="pill">None in 96h</span>`;

    html += `<div class="card">
      <div class="card-row">
        <div class="card-title">${esc(mc.name)} ${ownedBadge(mc)}</div>
        ${statusPill}
      </div>
      <div class="card-meta"><strong>${esc(mc.region)}</strong> · ${mc.ch != null ? `Ch. ${mc.ch} ` : ''}(${esc(mc.chapterName)}) → <strong>${esc(mc.routes.join(' / '))}</strong></div>
      <div class="card-meta">${mc.when ? `${wIcons[mc.when] || ''} ${esc(mc.when)}` : `Trainer: ${esc(mc.trainer || 'Special')}`} · Attempts: <strong>${mc.attempts}</strong></div>
    </div>`;
  }

  // 2. Wild Route Grinds
  const wList = mt.wild.filter(filterFn).sort((a, b) => {
    if (a.activeNow !== b.activeNow) return a.activeNow ? -1 : 1;
    return b.attempts - a.attempts;
  });
  html += `<div class="section-title"><span>🌿 Wild Route Grinds (10% ✨ once N owned)</span><span>${wList.length}</span></div>`;
  for (const w of wList) {
    let statusPill = '';
    if (isDoneForFilter(w)) statusPill = `<span class="pill pill-green">Complete</span>`;
    else if (w.activeNow) statusPill = `<span class="pill pill-green">${w.when ? `${wIcons[w.when] || ''} ${esc(w.when)} now` : 'Always'}</span>`;
    else if (w.forecast) statusPill = `<span class="pill pill-purple">${wIcons[w.forecast.condition] || ''} ${esc(w.forecast.condition)} in <span class="mono" data-until="${w.forecast.at}">${fmtDuration(Math.max(0, w.forecast.at - Date.now()))}</span></span>`;
    else statusPill = `<span class="pill">Needs ${esc(w.when)}</span>`;

    html += `<div class="card">
      <div class="card-row">
        <div class="card-title">${esc(w.name)} ${ownedBadge(w)}</div>
        ${statusPill}
      </div>
      <div class="card-meta">📍 ${esc(w.locations.join(' / '))}</div>
      <div class="card-meta">Family: ${esc(w.famNames.join(', '))} · ${w.ratePct}% drop · Attempts: <strong>${w.attempts}</strong></div>
    </div>`;
  }

  // 3. Team-in-Location Drops
  const tList = mt.team.filter(filterFn);
  if (tList.length) {
    html += `<div class="section-title"><span>👥 Team-in-Location (1% / 15 battles)</span><span>${tList.length}</span></div>`;
    for (const t of tList) {
      let statusPill = '';
      if (t.waitingPickup) statusPill = `<span class="pill pill-amber">Pick up now!</span>`;
      else if (isDoneForFilter(t)) statusPill = `<span class="pill pill-green">Complete</span>`;
      else if (t.activeNow) statusPill = `<span class="pill pill-green">${t.when ? `${wIcons[t.when] || ''} ${esc(t.when)} now` : 'Always'}</span>`;
      else if (t.forecast) statusPill = `<span class="pill pill-purple">${wIcons[t.forecast.condition] || ''} ${esc(t.forecast.condition)} in <span class="mono" data-until="${t.forecast.at}">${fmtDuration(Math.max(0, t.forecast.at - Date.now()))}</span></span>`;
      else statusPill = `<span class="pill">Needs ${esc(t.when)}</span>`;

      html += `<div class="card">
        <div class="card-row">
          <div class="card-title">${esc(t.name)} ${ownedBadge(t)}</div>
          ${statusPill}
        </div>
        <div class="card-meta">📍 ${esc(t.location)} · Team: <strong>${esc(t.teamNames.join(' + '))}</strong></div>
        <div class="card-meta">Rolls: <strong>${t.attempts}</strong></div>
      </div>`;
    }
  }

  // 4. Underground Geodes
  const gList = mt.geodes.stones.filter(filterFn);
  if (gList.length) {
    html += `<div class="section-title"><span>⛏️ Underground Geodes (10% / geode)</span><span>${mt.geodes.unopenedGeodes} unopened · ${mt.geodes.totalOpenedGeodes} opened</span></div>`;
    html += `<div class="card"><div class="chips">${gList.map(g => `<span class="pill ${g.owned && g.ownedShiny ? 'pill-green' : 'pill-amber'}">${esc(g.name)} ${g.owned ? 'N✓' : 'N—'} ${g.ownedShiny ? '✨✓' : '✨—'}</span>`).join('')}</div></div>`;
  }

  // 5. Milestones & Activities
  const mList = mt.milestones.filter(filterFn);
  if (mList.length) {
    html += `<div class="section-title"><span>🏅 Activity Milestones</span><span>${mList.length}</span></div>`;
    for (const m of mList) {
      html += `<div class="card">
        <div class="card-row">
          <div class="card-title">${esc(m.name)} ${ownedBadge(m)}</div>
          <span class="pill ${isDoneForFilter(m) ? 'pill-green' : 'pill-accent'}">${esc(m.progress)}</span>
        </div>
        <div class="card-meta">📍 ${esc(m.where)}</div>
      </div>`;
    }
  }

  return html;
}

function renderBossOptimizer() {
  if (!BATTLE_DATA || !LIVE_SAVE) {
    return `<div class="empty">Loading battle data…</div>`;
  }
  const presets = window.PokeCatchOptimizer.BOSS_PRESETS;
  const preset = presets.find(b => b.id === BOSS_ID) || presets[0];
  const res = window.PokeCatchOptimizer.optimizeForBoss(GAME_DATA, BATTLE_DATA, LIVE_SAVE, preset, BOSS_MODE, BOSS_TIER);
  LAST_BOSS_RES = res;
  if (res.error) return `<div class="empty">${esc(res.error)}</div>`;

  let html = `<select id="bossSelect" class="boss-select">`;
  for (const grp of ['Legendary Mega Raid', 'Mega Chapter', 'Roamers', 'Kanto', 'Johto', 'Hoenn', 'Sinnoh', 'Unova', 'Kalos']) {
    const items = presets.filter(x => x.group === grp);
    if (!items.length) continue;
    html += `<optgroup label="${esc(grp)}">`;
    for (const b of items) {
      html += `<option value="${b.id}" ${b.id === preset.id ? 'selected' : ''}>${esc(b.name)}${b.weather ? ` (${b.weather})` : ''}</option>`;
    }
    html += `</optgroup>`;
  }
  html += `</select>`;

  html += `<div class="filter-bar">
    <button class="filter-btn ${BOSS_MODE === 'balanced' ? 'active' : ''}" data-boss-mode="balanced">⚖️ Balanced</button>
    <button class="filter-btn ${BOSS_MODE === 'tanky' ? 'active' : ''}" data-boss-mode="tanky">🛡️ Tanky</button>
    <button class="filter-btn ${BOSS_MODE === 'dps' ? 'active' : ''}" data-boss-mode="dps">⚡ Max DPS</button>
  </div>`;

  const tierLabels = ['Normal', 'Tier I', 'Tier II', 'Tier III', 'Tier IV', 'Tier V'];
  html += `<div class="filter-bar">
    ${tierLabels.map((lbl, t) => `<button class="filter-btn ${BOSS_TIER === t ? 'active' : ''}" data-boss-tier="${t}">${lbl}</button>`).join('')}
  </div>`;

  // Boss info + status tip + comparison
  const cmp = res.comparison;
  html += `<div class="card">
    <div class="card-row">
      <div class="card-title">${esc(res.boss.name)}${BOSS_TIER > 0 ? ` <span class="pill pill-amber">${esc(res.boss.eliteLabel)}</span>` : ''}</div>
      <span class="pill pill-purple">${esc(res.boss.types.join(' / ').toUpperCase())}</span>
    </div>
    <div class="card-meta">Power ×${res.boss.power} · HP ×${res.boss.hp}${BOSS_TIER > 0 ? ` · Boss Stats ×${(1.15 ** BOSS_TIER).toFixed(2)}` : ''}${(BOSS_TIER > 0 || preset.group === 'Legendary Mega Raid') ? ' · Max 1 Legend · Unique Species' : ''}</div>
    <div class="card-meta" style="color:var(--accent);">💡 ${esc(res.boss.statusTip)}</div>
    ${cmp && BOSS_TIER === 0 ? `<div class="card-meta">vs Saved Team: <strong style="color:${cmp.dpsGainPct >= 0 ? 'var(--green)' : 'var(--amber)'}">${cmp.dpsGainPct >= 0 ? '+' : ''}${cmp.dpsGainPct}% DPS</strong> (${cmp.curDps} → ${cmp.optDps}/t) · Total Dmg: <strong>${cmp.totalGainPct >= 0 ? '+' : ''}${cmp.totalGainPct}%</strong></div>` : ''}
  </div>`;

  html += `<div class="section-title"><span>Recommended Top 6</span><span>dmg/t · takes dmg/t</span></div>`;
  res.recommended.forEach((m, idx) => {
    const effPill = m.bestMove.eff >= 2 ? `<span class="pill pill-green">${m.bestMove.eff}× SE</span>` : `<span class="pill">${m.bestMove.eff}×</span>`;
    html += `<div class="card">
      <div class="card-row">
        <div class="card-title">${idx + 1}. ${m.shiny ? '✨ ' : ''}${esc(m.name)} <span class="pill">Lv.${m.level}${m.rank ? ` R${m.rank}` : ''}</span></div>
        ${effPill}
      </div>
      <div class="card-meta">Best: <strong>${esc(m.bestMove.name)}</strong> · <strong>${m.dps}</strong> dmg/t · takes <strong style="color:var(--red);">${m.incomingDmg}</strong>/t (~${m.turns}t · ${m.defStatLabel} ${m.defStat}, ${m.bossEffOnMe}×) · Total ${m.totalDmg.toLocaleString()}</div>
    </div>`;
  });

  // Manual Team Sandbox Tester
  const customEval = res.evalCustomTeam(CUSTOM_TEAM_UIDS);
  html += `<details ${CUSTOM_TEAM_UIDS.length ? 'open' : ''}><summary>🛠️ Manual Team Tester (${customEval.team.length}/6)</summary>`;
  html += `<div class="filter-bar" style="margin-top:4px;">
    <button class="filter-btn" id="btnLoadRec">Load Recommended</button>
    ${res.currentTeam.length ? `<button class="filter-btn" id="btnLoadSaved">Load Saved</button>` : ''}
    <button class="filter-btn" id="btnClearCustom">Clear</button>
  </div>`;
  if (customEval.team.length < 6) {
    html += `<select id="customAddSelect" class="boss-select">
      <option value="">+ Add Pokémon from your box (sorted by score)…</option>
      ${res.boxOptions.filter(o => !CUSTOM_TEAM_UIDS.includes(o.uid)).slice(0, 120).map(o => `<option value="${esc(o.uid)}">${esc(o.label)}</option>`).join('')}
    </select>`;
  }
  if (customEval.team.length) {
    const ruleWarn = customEval.megas > 1
      ? `⚠️ ${customEval.megas} Megas (max 1!)`
      : (customEval.enforceEliteTeamRules && customEval.legends > 1)
        ? `⚠️ ${customEval.legends} Legends (max 1!)`
        : customEval.apartConflict
          ? `⚠️ Fusion conflict (Reshiram/Kyurem-W or Zekrom/Kyurem-B)`
          : customEval.beingConflict
            ? `⚠️ Duplicate form/species (not allowed)`
            : null;
    html += `<div class="card">
      <div class="card-row">
        <div class="card-title">Custom Team Summary</div>
        ${ruleWarn ? `<span class="pill pill-red">${ruleWarn}</span>` : `<span class="pill pill-accent">${customEval.team.length}/6 valid</span>`}
      </div>
      <div class="card-meta">Team DPS: <strong>${customEval.dps}</strong>/t (${customEval.dpsDiffPct >= 0 ? '+' : ''}${customEval.dpsDiffPct}% vs Rec) · Avg takes: <strong style="color:var(--red);">${customEval.avgIncoming}</strong>/t (~${customEval.avgTurns}t)</div>
      <div class="card-meta">Est. Total Damage: <strong>${customEval.totalDmg.toLocaleString()}</strong> (${customEval.totalDiffPct >= 0 ? '+' : ''}${customEval.totalDiffPct}% vs Rec)</div>
    </div>`;
    for (const m of customEval.team) {
      html += `<div class="card">
        <div class="card-row">
          <div class="card-title">${m.shiny ? '✨ ' : ''}${esc(m.name)} <span class="pill">Lv.${m.level}${m.rank ? ` R${m.rank}` : ''}</span></div>
          <button class="filter-btn" data-remove-uid="${esc(m.uid)}" title="Remove from custom team">✕</button>
        </div>
        <div class="card-meta">${esc(m.bestMove.name)} (${m.bestMove.eff}×) · <strong>${m.dps}</strong> dmg/t · takes <strong style="color:var(--red);">${m.incomingDmg}</strong>/t (~${m.turns}t) · Total ${m.totalDmg.toLocaleString()}</div>
      </div>`;
    }
  }
  html += `</details>`;

  if (res.levelUpSuggestions?.length || res.rankUpSuggestions?.length) {
    html += `<details open><summary>📈 Upgrade Impact (Level 100 & Rank-Up)</summary>`;
    if (res.levelUpSuggestions?.length) {
      html += `<div class="section-title" style="margin-top:4px;"><span>If Leveled to Lv. 100</span><span>Would improve Top 6</span></div>`;
      for (const u of res.levelUpSuggestions) {
        const tag = u.inTop6 ? `Already #${u.curSlot}` : 'Enters Top 6';
        html += `<div class="card">
          <div class="card-row">
            <div class="card-title">${u.shiny ? '✨ ' : ''}${esc(u.name)} <span class="pill">Lv.${u.curLevel} → 100</span></div>
            <span class="pill pill-green">${tag}</span>
          </div>
          <div class="card-meta">Best: <strong>${esc(u.bestMove.name)}</strong> (${u.bestMove.eff}×) · ${u.curDps} → <strong>${u.lv100Dps}</strong> dmg/t</div>
          <div class="card-meta">Team impact: <strong>${u.teamDpsGainPct >= 0 ? '+' : ''}${u.teamDpsGainPct}% DPS</strong> · <strong>${u.teamTotalGainPct >= 0 ? '+' : ''}${u.teamTotalGainPct}% Total Dmg</strong></div>
        </div>`;
      }
    }
    if (res.rankUpSuggestions?.length) {
      html += `<div class="section-title"><span>Best Underground +1 Rank ROI</span><span>Top 6 impact</span></div>`;
      for (const rk of res.rankUpSuggestions.slice(0, 4)) {
        const lp = window.PokeCatchEngine.computeLevelPlan(GAME_DATA, LIVE_SAVE, { targetRank: rk.toRank, startLevel: 5, startXp: 0, useBp: LVL_USE_BP, useShards: LVL_USE_SHARDS });
        const costTag = lp.bagAloneReady
          ? `<span class="pill pill-green">✅ Bag ready</span>`
          : lp.plan.totalAffordable
            ? `<span class="pill pill-accent">💰 ${(lp.plan.martBuy.cost / 1e6).toFixed(1)}M ₽${lp.plan.totalBpSpent ? ` + ${lp.plan.totalBpSpent} BP` : ''}</span>`
            : `<span class="pill pill-red">⚠️ Short ${(lp.plan.moneyShortBy / 1e6).toFixed(1)}M ₽</span>`;
        html += `<div class="card">
          <div class="card-row">
            <div class="card-title">${rk.shiny ? '✨ ' : ''}${esc(rk.name)} <span class="pill pill-purple">R${rk.fromRank} → R${rk.toRank}</span></div>
            <span class="pill pill-green">+${rk.teamTotalGainPct}% Total</span>
          </div>
          <div class="card-row" style="margin-top:3px;">
            <div class="card-meta" style="margin:0;">Team DPS: <strong>+${rk.teamDpsGainPct}%</strong> (+${rk.dpsDelta}/t) · Total: <strong>+${rk.teamTotalGainPct}%</strong></div>
            <button class="filter-btn" data-jump-rank-uid="${esc(rk.uid)}" data-jump-rank-to="${rk.toRank}" title="Open in Rank-Up Candy Planner">${costTag}</button>
          </div>
        </div>`;
      }
    }
    html += `</details>`;
  }

  if (res.currentTeam.length) {
    html += `<details><summary>📋 Your Current Saved Team (${res.currentTeam.length})</summary>`;
    for (const m of res.currentTeam) {
      html += `<div class="card">
        <div class="card-row">
          <div class="card-title">${m.shiny ? '✨ ' : ''}${esc(m.name)} <span class="pill">Lv.${m.level}${m.rank ? ` R${m.rank}` : ''}</span></div>
          <span class="pill">${m.dps} dmg/t · takes ${m.incomingDmg}/t</span>
        </div>
        <div class="card-meta">Best: ${esc(m.bestMove.name)} (${m.bestMove.eff}×) · ~${m.turns}t · Total ${m.totalDmg.toLocaleString()}</div>
      </div>`;
    }
    html += `</details>`;
  }

  // Battle Telemetry Panel (Live Fight + Recorded History)
  const monLabel = id => {
    const bp = presets.find(b => b.id === id);
    if (bp) return bp.name;
    if (GAME_DATA?.pokemon?.[String(id)]) return GAME_DATA.pokemon[String(id)];
    const d = BATTLE_DATA?.dex?.[String(id)];
    if (d?.base && GAME_DATA?.pokemon?.[String(d.base)]) {
      if (d.mega || /-mega(?:-|$)|-primal$/.test(d.slug || '')) return `Mega ${GAME_DATA.pokemon[String(d.base)]}`;
      const suffix = d.slug ? d.slug.split('-').slice(1).map(s => s[0].toUpperCase() + s.slice(1)).join(' ') : 'Alt';
      return `${GAME_DATA.pokemon[String(d.base)]} (${suffix})`;
    }
    return `#${id}`;
  };
  const filteredLogs = LOGS_SHOW_ALL ? BATTLE_LOGS : BATTLE_LOGS.filter(l => l.bossId === preset.id);
  const thisBossCount = BATTLE_LOGS.filter(l => l.bossId === preset.id).length;
  html += `<details ${LIVE_FIGHT || filteredLogs.length ? 'open' : ''}><summary>📊 Battle Telemetry (${filteredLogs.length} recorded${LIVE_FIGHT ? ' · LIVE' : ''})</summary>`;
  html += `<div class="filter-bar" style="margin-top:4px;">
    <button class="filter-btn ${!LOGS_SHOW_ALL ? 'active' : ''}" data-log-scope="boss">This Boss (${thisBossCount}/100)</button>
    <button class="filter-btn ${LOGS_SHOW_ALL ? 'active' : ''}" data-log-scope="all">All (${BATTLE_LOGS.length})</button>
    <button class="filter-btn" id="btnExportLogs">Export JSON</button>
    <button class="filter-btn" id="btnClearLogs">${LOGS_SHOW_ALL ? 'Clear All' : 'Clear Boss'}</button>
  </div>`;

  const fmtBossStatuses = (counts, denom = 1) => {
    const defs = [
      ['bossSleep',   '💤', 'sleep'],
      ['bossFreeze',  '❄️', 'freeze'],
      ['bossPoison',  '☠️', 'poison'],
      ['bossBurn',    '🔥', 'burn'],
      ['bossPara',    '⚡', 'para'],
      ['bossConfuse', '💫', 'conf']
    ];
    const parts = [];
    for (const [k, ico, lbl] of defs) {
      const val = counts[k] || 0;
      if (val > 0) parts.push(`${ico} ${denom > 1 ? (val / denom).toFixed(1) : val} ${lbl}`);
    }
    return parts.length ? parts.join(' · ') : 'none';
  };
  const liveStatusTags = lf => {
    const tags = [];
    const map = { sleep: '💤 Sleep', freeze: '❄️ Frozen', poison: '☠️ Poison', burn: '🔥 Burn', paralysis: '⚡ Para' };
    if (lf.bossStatus && map[lf.bossStatus]) tags.push(map[lf.bossStatus]);
    if (lf.bossConfused > 0) tags.push('💫 Confused');
    return tags.length ? ` · ${tags.join(' ')}` : '';
  };

  if (LIVE_FIGHT) {
    const lf = LIVE_FIGHT;
    const pct = lf.bossMaxHp > 0 ? Math.round((lf.bossHp / lf.bossMaxHp) * 100) : 0;
    const lr = lf.rng || {};
    html += `<div class="card" style="border-color:var(--green);">
      <div class="card-row">
        <div class="card-title">🔴 LIVE: ${lf.bossShiny ? '✨ ' : ''}${esc(monLabel(lf.bossId))}${esc(liveStatusTags(lf))}</div>
        <span class="pill pill-green">Turn ${lf.turns} · ${pct}% HP</span>
      </div>
      <div class="card-meta">RNG: ${lr.misses || 0} you-miss · ${lr.bossMisses || 0} boss-miss · ${lr.crits || 0} crits · ${lr.bossParaSkips || lr.paraSkips || 0} boss-para-skip · ${lr.rageBursts || 0} boss-rage</div>
      <div class="card-meta">Boss Statuses: ${fmtBossStatuses(lr, 1)}</div>
      <div class="card-meta">${lf.allies.slice().sort((a, b) => (b.dealt + b.dot) - (a.dealt + a.dot)).map(a => `${esc(monLabel(a.id))}: <strong>${a.dealt + a.dot}</strong> (took ${a.taken})`).join(' · ')}</div>
    </div>`;
  }

  if (!filteredLogs.length) {
    const diag = MONITOR_STATUS
      ? `Monitor: ${MONITOR_STATUS.polls} polls · ${MONITOR_STATUS.tracking} · ${MONITOR_STATUS.saved} saved${MONITOR_STATUS.err ? ` · err: ${MONITOR_STATUS.err}` : ''}`
      : 'Monitor not attached — reload pokecatch-online.app tab once.';
    html += `<div class="card"><div class="card-meta">No completed fights recorded yet for this filter. Fights auto-record when a boss fight finishes.</div><div class="card-meta mono" style="font-size:10px;">${esc(diag)}</div></div>`;
  } else {
    const n = filteredLogs.length;
    const wins = filteredLogs.filter(l => l.outcome === 'win').length;
    const shinyCount = filteredLogs.filter(l => l.bossShiny).length;
    const losses = filteredLogs.filter(l => l.outcome !== 'win');
    const avgTurns = (filteredLogs.reduce((a, b) => a + b.turns, 0) / n).toFixed(1);
    const avgHpLeftLoss = losses.length
      ? Math.round(losses.reduce((a, b) => a + (b.bossHpPctLeft || 0), 0) / losses.length)
      : 0;
    const sumRng = k => filteredLogs.reduce((a, b) => a + (b.rng?.[k] || 0), 0);
    const statusSums = {
      bossSleep: sumRng('bossSleep'),
      bossFreeze: sumRng('bossFreeze'),
      bossPoison: sumRng('bossPoison') || sumRng('poisonProcs'),
      bossBurn: sumRng('bossBurn') || sumRng('burnProcs'),
      bossPara: sumRng('bossPara') || sumRng('paraProcs'),
      bossConfuse: sumRng('bossConfuse')
    };
    html += `<div class="card">
      <div class="card-row">
        <div class="card-title">Aggregate (${n} fights${shinyCount ? ` · ✨${shinyCount} shiny` : ''})</div>
        <span class="pill ${wins > 0 ? 'pill-green' : 'pill-amber'}">${Math.round((wins / n) * 100)}% Win (${wins}/${n})</span>
      </div>
      <div class="card-meta">Avg Turns: <strong>${avgTurns}</strong>${losses.length ? ` · Avg Boss HP left on loss: <strong>${avgHpLeftLoss}%</strong>` : ''}</div>
      <div class="card-meta">Avg RNG/fight: ${(sumRng('misses') / n).toFixed(1)} you-miss · ${(sumRng('bossMisses') / n).toFixed(1)} boss-miss · ${(sumRng('crits') / n).toFixed(1)} crits · ${((sumRng('bossParaSkips') || sumRng('paraSkips')) / n).toFixed(1)} boss-para-skip · ${(sumRng('rageBursts') / n).toFixed(1)} boss-rage</div>
      <div class="card-meta">Avg Boss Status/fight: ${fmtBossStatuses(statusSums, n)}</div>
    </div>`;

    // Per-Pokemon real performance aggregation
    const byMon = new Map();
    for (const log of filteredLogs) {
      for (const m of log.team || []) {
        if (!m || !m.id) continue;
        const key = `${m.id}|${m.shiny ? 1 : 0}|${m.rank || 0}`;
        if (!byMon.has(key)) byMon.set(key, { id: m.id, shiny: m.shiny, rank: m.rank || 0, n: 0, dealtSum: 0, minD: Infinity, maxD: 0, dotSum: 0, takenSum: 0, surv: 0 });
        const st = byMon.get(key);
        const tot = (m.dealt || 0) + (m.dot || 0);
        st.n++;
        st.dealtSum += m.dealt || 0;
        st.dotSum += m.dot || 0;
        st.takenSum += m.taken || 0;
        if (tot < st.minD) st.minD = tot;
        if (tot > st.maxD) st.maxD = tot;
        if (m.survived) st.surv++;
      }
    }
    const perfRows = [...byMon.values()].sort((a, b) => ((b.dealtSum + b.dotSum) / b.n) - ((a.dealtSum + a.dotSum) / a.n));
    for (const p of perfRows.slice(0, 8)) {
      const avgD = Math.round((p.dealtSum + p.dotSum) / p.n);
      const avgT = Math.round(p.takenSum / p.n);
      const survPct = Math.round((p.surv / p.n) * 100);
      html += `<div class="card">
        <div class="card-row">
          <div class="card-title">${p.shiny ? '✨ ' : ''}${esc(monLabel(p.id))}${p.rank ? ` <span class="pill">R${p.rank}</span>` : ''}</div>
          <span class="pill">${p.n} fights · ${survPct}% lived</span>
        </div>
        <div class="card-meta">Avg Dealt: <strong>${avgD.toLocaleString()}</strong> (${p.minD.toLocaleString()}–${p.maxD.toLocaleString()})${p.dotSum ? ` · DoT ${Math.round(p.dotSum / p.n)}` : ''} · Avg Taken: <strong style="color:var(--red);">${avgT.toLocaleString()}</strong></div>
      </div>`;
    }
  }
  html += `</details>`;

  return html;
}

function fmtPokedollars(n) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M ₽`;
  if (n >= 1e4) return `${Math.round(n / 1e3).toLocaleString()}k ₽`;
  return `${Math.round(n).toLocaleString()} ₽`;
}

function fmtXp(n) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M XP`;
  if (n >= 1e3) return `${Math.round(n / 1e3).toLocaleString()}k XP`;
  return `${Math.round(n).toLocaleString()} XP`;
}

function fmtCandyCounts(c) {
  const parts = [];
  if (c.big) parts.push(`<strong>${c.big}</strong> Big`);
  if (c.xl) parts.push(`<strong>${c.xl}</strong> XL`);
  if (c.m) parts.push(`<strong>${c.m}</strong> M`);
  if (c.s) parts.push(`<strong>${c.s}</strong> S`);
  return parts.length ? parts.join(' · ') : 'None';
}

function renderLevelPlanner() {
  if (!LIVE_SAVE || !GAME_DATA) return `<div class="empty">Loading save…</div>`;
  const names = GAME_DATA.pokemon || {};
  const mons = (LIVE_SAVE.mons || []).slice().sort((a, b) => ((b.rank || 0) - (a.rank || 0)) || ((b.level || 0) - (a.level || 0)));
  const selectedMon = LVL_MON_UID ? mons.find(m => m.uid === LVL_MON_UID) : null;

  const startLevel = (selectedMon && LVL_START_MODE === 'current' && (selectedMon.level || 1) < 100)
    ? (selectedMon.level || 1)
    : 5;
  const startXp = (selectedMon && LVL_START_MODE === 'current' && (selectedMon.level || 1) < 100)
    ? (selectedMon.xp || 0)
    : 0;
  const targetRank = LVL_TARGET_RANK;

  const lp = window.PokeCatchEngine.computeLevelPlan(GAME_DATA, LIVE_SAVE, {
    targetRank,
    startLevel,
    startXp,
    useBp: LVL_USE_BP,
    useShards: LVL_USE_SHARDS,
    extraRareCandies: LVL_EXTRA_RARE
  });
  const p = lp.plan;

  const labelMon = m => {
    const baseName = names[String(m.id)] || `#${m.id}`;
    return `${m.shiny ? '✨ ' : ''}${baseName} (Lv.${m.level || 1}${m.rank ? ` R${m.rank}` : ''})`;
  };

  let html = `<div class="section-title"><span>Rank-Up → Lv. 100 Candy Planner</span><span>${esc(lp.regKey.toUpperCase())} (×${lp.regXp} XP)</span></div>`;

  // Target Rank buttons
  html += `<div class="filter-bar">
    ${[0, 1, 2, 3, 4, 5].map(r => `<button class="filter-btn ${targetRank === r ? 'active' : ''}" data-lvl-rank="${r}">${r === 0 ? 'R0' : `R${r} (${r - 1}→${r})`}</button>`).join('')}
  </div>`;

  // Optional Pokemon picker + Start Level toggle
  html += `<select id="lvlMonSelect" class="boss-select">
    <option value="">Any Pokémon · After Rank-Up (Lv. 5 → 100)</option>
    ${mons.slice(0, 120).map(m => `<option value="${esc(m.uid)}" ${m.uid === LVL_MON_UID ? 'selected' : ''}>${esc(labelMon(m))}</option>`).join('')}
  </select>`;

  if (selectedMon && (selectedMon.level || 1) < 100) {
    html += `<div class="filter-bar">
      <button class="filter-btn ${LVL_START_MODE === 'rankup' ? 'active' : ''}" data-lvl-mode="rankup">After Rank-Up (Lv. 5 → 100)</button>
      <button class="filter-btn ${LVL_START_MODE === 'current' ? 'active' : ''}" data-lvl-mode="current">Current (Lv. ${selectedMon.level} → 100)</button>
    </div>`;
  }

  // Options bar (BP, Shards, +Rare simulator)
  html += `<div class="card" style="padding:7px 9px;">
    <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;font-size:11.5px;">
      <label style="display:flex;align-items:center;gap:4px;cursor:pointer;">
        <input type="checkbox" id="lvlUseBp" ${LVL_USE_BP ? 'checked' : ''} />
        <span>Use Battle Tower BP (<strong>${lp.currencies.bp}</strong>)</span>
      </label>
      ${lp.currencies.shards >= 30 ? `<label style="display:flex;align-items:center;gap:4px;cursor:pointer;">
        <input type="checkbox" id="lvlUseShards" ${LVL_USE_SHARDS ? 'checked' : ''} />
        <span>Use Shards (<strong>${lp.currencies.shards}</strong>)</span>
      </label>` : ''}
      <div style="display:flex;align-items:center;gap:4px;margin-left:auto;">
        <span style="color:var(--muted);">+Rare:</span>
        <button class="filter-btn" data-lvl-rare-delta="-5">-5</button>
        <button class="filter-btn" data-lvl-rare-delta="-1">-1</button>
        <strong class="mono">${LVL_EXTRA_RARE}</strong>
        <button class="filter-btn" data-lvl-rare-delta="1">+1</button>
        <button class="filter-btn" data-lvl-rare-delta="5">+5</button>
      </div>
    </div>
  </div>`;

  // Verdict Card
  const verdictBorder = lp.bagAloneReady ? 'var(--green)' : (p.totalAffordable ? 'var(--accent)' : 'var(--red)');
  const verdictTitle = lp.bagAloneReady
    ? '✅ Ready from Bag Alone!'
    : p.totalAffordable
      ? `✅ Affordable Now · ${fmtPokedollars(p.martBuy.cost)}${p.totalBpSpent ? ` + ${p.totalBpSpent} BP` : ''}${p.shardsSpent ? ` + ${p.shardsSpent} Shards` : ''}`
      : `⚠️ Short by ${fmtPokedollars(p.moneyShortBy)}`;
  const verdictPill = lp.bagAloneReady
    ? `<span class="pill pill-green">0 ₽ spent</span>`
    : p.totalAffordable
      ? `<span class="pill pill-green">${fmtPokedollars(p.moneyLeftAfter)} left</span>`
      : `<span class="pill pill-red">Need more ₽ / Rare</span>`;

  html += `<div class="card" style="border-color:${verdictBorder};">
    <div class="card-row">
      <div class="card-title">${verdictTitle}</div>
      ${verdictPill}
    </div>
    <div class="card-meta">Lv. ${startLevel} → 100 at <strong>Rank ${targetRank}</strong> needs <strong>${fmtXp(lp.totalXpAll)}</strong>. Owned bag alone reaches <strong>Lv. ${lp.bagReachLevel}</strong>.</div>`;

  if (!lp.bagAloneReady) {
    html += `<div class="section-title" style="margin-top:6px;"><span>Optimal Shopping List</span><span>Cheapest mix</span></div>`;
    const buys = [];
    if (p.rareFromShards > 0) buys.push(`💎 Event Shop: buy <strong>${p.rareFromShards} Rare Candies</strong> (${p.shardsSpent} Shards)`);
    if (p.rareFromBp > 0) buys.push(`🗼 Battle Tower: buy <strong>${p.rareFromBp} Rare Candies</strong> (${p.bpSpentRare} BP · saves ~<strong>${fmtPokedollars(p.moneySavedByBpRare)}</strong>!)`);
    if (p.bigFromBp > 0) buys.push(`🗼 Battle Tower: buy <strong>${p.bigFromBp} Big Exp Candies</strong> (${p.bpSpentExp} BP)`);
    if (p.martBuy.cost > 0) buys.push(`🏪 Pokémart: buy ${fmtCandyCounts(p.martBuy)} = <strong>${fmtPokedollars(p.martBuy.cost)}</strong>`);
    for (const line of buys) html += `<div class="card-meta">• ${line}</div>`;
    if (p.cashSavedByBpShards > 0) {
      html += `<div class="card-meta" style="color:var(--green);">💡 Keeping BP/Shards would cost <strong>${fmtPokedollars(p.cashOnlyMart.cost)}</strong> (${fmtCandyCounts(p.cashOnlyMart)}) — BP/Shards save you <strong>${fmtPokedollars(p.cashSavedByBpShards)}</strong>!</div>`;
    }
  }
  html += `</div>`;

  // Step-by-step Feeding Order
  const totalExpFeed = {
    big: p.bagExpUsed.big + p.bigFromBp + p.martBuy.big,
    xl: p.bagExpUsed.xl + p.martBuy.xl,
    m: p.bagExpUsed.m + p.martBuy.m,
    s: p.bagExpUsed.s + p.martBuy.s
  };
  html += `<div class="card">
    <div class="card-row">
      <div class="card-title">📋 Exact Feeding Order (Don't Waste Rare Candies Early!)</div>
    </div>
    <div class="card-meta"><strong>1. Early levels (Lv. ${startLevel} → Lv. ${p.expTargetLevel}):</strong> Feed Exp Candies: ${fmtCandyCounts(totalExpFeed)}</div>
    <div class="card-meta"><strong>2. Final levels (Lv. ${p.expTargetLevel} → Lv. 100):</strong> Feed <strong>${p.totalRareUsed} Rare Candies</strong>${p.totalRareUsed ? ` (${[p.rareFromBag ? `${p.rareFromBag} bag` : '', p.rareFromBp ? `${p.rareFromBp} BP` : '', p.rareFromShards ? `${p.rareFromShards} shards` : '', p.rareFromExtra ? `${p.rareFromExtra} extra` : ''].filter(Boolean).join(' + ')})` : ' (none available — using Exp Candies all the way)'}</div>
  </div>`;

  // Bag & Currencies
  html += `<div class="card">
    <div class="card-row">
      <div class="card-title">🎒 Your Candy Bag & Currencies</div>
      <span class="pill pill-amber">${fmtPokedollars(lp.currencies.money)} · ${lp.currencies.bp} BP</span>
    </div>
    <div class="card-meta">Exp Candies: <strong>${lp.bag.big}</strong> Big (${fmtXp(lp.candies[3].xp)}) · <strong>${lp.bag.xl}</strong> XL (${fmtXp(lp.candies[2].xp)}) · <strong>${lp.bag.m}</strong> M (${fmtXp(lp.candies[1].xp)}) · <strong>${lp.bag.s}</strong> S (${fmtXp(lp.candies[0].xp)})</div>
    <div class="card-meta">Total Bag Exp: <strong>${fmtXp(lp.bag.totalExpXp)}</strong> · Rare Candies in bag: <strong>${lp.bag.rare}</strong>${lp.currencies.shards ? ` · Event Shards: <strong>${lp.currencies.shards}</strong>` : ''}</div>
  </div>`;

  // Rare Candy vs Exp Candy Crossover Guide
  html += `<details open><summary>⚖️ Rare Candy vs Exp Candy Value (Rank ${targetRank})</summary>
    <div class="card">
      <div class="card-meta" style="color:var(--accent);"><strong>Battle Tower BP Crossover:</strong> 1 Rare Candy (100 BP) beats 2× Big Exp Candy (100 BP = ${fmtXp(lp.candies[3].xp * 2)}) starting at <strong>Lv. ${lp.bpCrossoverLv}+</strong>!</div>
      <div class="card-meta" style="margin-top:4px;"><strong>Pokémart ₽ value saved by 1 Rare Candy:</strong></div>
      <div class="chips" style="margin-top:4px;">
        ${lp.rareValueMilestones.map(m => `<span class="pill ${m.beatsBpBig ? 'pill-green' : ''}">Lv.${m.lv}→${m.lv + 1}: ${fmtPokedollars(m.moneyValue)}</span>`).join('')}
      </div>
      <div class="card-meta" style="margin-top:6px;"><strong>Pokémart ₽/XP efficiency:</strong> Big (0.12 ₽/XP, best) &gt; XL (0.24) &gt; M (0.59) &gt; S (1.48). Buy Big in bulk, then XL/M/S only for the final remainder.</div>
    </div>
  </details>`;

  // All Ranks Reference Table
  html += `<details><summary>📊 All Ranks (R0–R5) Lv. 5 → 100 Cost Table</summary>
    <div class="card">
      ${lp.rankTable.map(row => `
        <div class="card-row" style="padding:3px 0;border-bottom:1px solid var(--border);${row.rank === targetRank ? 'color:var(--accent);font-weight:600;' : ''}">
          <span>R${row.rank} · ${fmtXp(row.totalXp)}</span>
          <span>${fmtPokedollars(row.allCashCost)} (${row.bigEquiv} Big) · RC≥Lv.${row.bpCrossoverLv}</span>
        </div>
      `).join('')}
    </div>
  </details>`;

  return html;
}

function renderEvents(r) {
  const ev = r.events;
  let html = `<div class="section-title"><span>Daily Spots & Friend Safari (${esc(r.meta.parisDate)} Paris)</span></div>`;

  // Daily Spots (Feebas + Honey Trees + Friend Safari)
  const ds = ev.dailySpots;
  html += `<div class="card">`;
  for (const sp of ds.spots) {
    const icon = sp.kind === 'honey' ? '🍯' : '🐟';
    const rarePill = sp.isRare ? '<span class="pill pill-amber">Rare Tree!</span>' : '<span class="pill pill-accent">Today</span>';
    html += `<div class="card-row" style="margin-bottom:4px;">
      <div>${icon} <strong>${esc(sp.label)}</strong>: ${esc(sp.route)}</div>
      ${rarePill}
    </div>`;
  }
  if (ds.safariType) {
    html += `<div class="card-row">
      <div>🌿 <strong>Friend Safari</strong> (Kalos Ch.101)</div>
      <span class="pill pill-purple">${esc(ds.safariType.toUpperCase())} type</span>
    </div>`;
  }
  html += `</div>`;

  html += `<div class="section-title"><span>Daily & Timed Activities</span></div>`;

  // Underground
  const ug = ev.underground;
  const expHtml = ug.activeExpeditions.map(ex => {
    const left = Math.max(0, ex.end - Date.now());
    return `<div class="card-meta">Active: <strong>${esc(ex.theme)}</strong> (~F${ex.curFloor}/${ex.floors}, ${ex.pct}%) — <span class="mono" data-until="${ex.end}">${left > 0 ? fmtDuration(left) : 'Ready to claim!'}</span> · Loot: ${ex.shards} shards, ${ex.geodes} geodes</div>`;
  }).join('');
  html += `
    <div class="card">
      <div class="card-row">
        <div class="card-title">⛏️ Underground</div>
        <span class="pill ${ug.remainingSends > 0 ? 'pill-green' : ''}">${ug.remainingSends} / ${ug.maxDaily} sends left</span>
      </div>
      ${expHtml || '<div class="card-meta">No active expedition running.</div>'}
      <div class="card-meta">Unopened Geodes: <strong>${ug.unopenedGeodes}</strong> · Slots unlocked: ${ug.slotsUnlocked}</div>
    </div>`;

  // Candy Factory (with live run stats!)
  const cr = ev.candy.run;
  const candyGotStr = cr ? Object.entries(cr.got).map(([k, v]) => `${v} ${k.replace('exp-candy-', '').replace('rare-candy', 'Rare').toUpperCase()}`).join(' · ') : '';
  html += `
    <div class="card" ${cr ? 'style="border-color:var(--green);"' : ''}>
      <div class="card-row">
        <div class="card-title">🍬 Candy Factory</div>
        <span class="pill ${cr ? 'pill-green' : (ev.candy.available ? 'pill-green' : '')}">${cr ? `LIVE · F${cr.floor} (${esc((cr.type || '').toUpperCase())})` : (ev.candy.available ? 'Ready' : 'Done today')}</span>
      </div>
      ${cr ? `<div class="card-meta">Time: <strong>${fmtDuration(cr.ms)}</strong> (~${cr.secPerFloor}s/F) · Alive: <strong>${cr.aliveCount}/${cr.teamCount}</strong></div>
      <div class="card-meta">Earned: <strong>${esc(candyGotStr || 'none yet')}</strong> · Best: F${ev.candy.best}</div>` : `<div class="card-meta">Best: F${ev.candy.best} · Last: ${esc(ev.candy.lastPlayed || '—')}</div>`}
    </div>`;

  // Battle Tower (with live run stats!)
  const tr = ev.tower?.run;
  html += `
    <div class="card" ${tr ? 'style="border-color:var(--green);"' : ''}>
      <div class="card-row">
        <div class="card-title">🗼 Battle Tower</div>
        <span class="pill ${tr ? 'pill-green' : 'pill-accent'}">${tr ? `LIVE · F${tr.floor}` : `${ev.tower?.bp || 0} BP`}</span>
      </div>
      ${tr ? `<div class="card-meta">Time: <strong>${fmtDuration(tr.ms)}</strong> (~${tr.secPerFloor}s/F) · Alive: <strong>${tr.aliveCount}/${tr.teamCount}</strong></div>` : ''}
      <div class="card-meta">Best: F${ev.tower?.best?.floor || 0}${ev.tower?.best?.ms ? ` (${fmtDuration(ev.tower.best.ms)})` : ''} · Lifetime BP: ${ev.tower?.bpIn || 0} in / ${ev.tower?.bpOut || 0} out</div>
    </div>`;

  // Raids
  const openRaids = ev.raids.filter(x => !x.doneToday);
  html += `
    <div class="card">
      <div class="card-row">
        <div class="card-title">⚔️ Daily Raids</div>
        <span class="pill ${openRaids.length ? 'pill-green' : ''}">${openRaids.length} / ${ev.raids.length} regions open</span>
      </div>
      <div class="chips">
        ${ev.raids.map(x => `<span class="pill ${x.doneToday ? '' : 'pill-green'}">${esc(x.regName)} ${x.doneToday ? '✓' : 'Open'}</span>`).join('')}
      </div>
    </div>`;

  // Bloc, World Boss, Christmas Calendar, Aurora
  html += `<div class="grid-2">
    <div class="card">
      <div class="card-row">
        <div class="card-title">🧱 Pokébloc</div>
        <span class="pill ${ev.bloc.available ? 'pill-green' : ''}">${ev.bloc.available ? 'Ready' : 'Done'}</span>
      </div>
      <div class="card-meta">Best: Step ${ev.bloc.best}${ev.bloc.last ? ` · Last: ${esc(ev.bloc.last.bossName)} (${ev.bloc.last.dmg.toLocaleString()} dmg)` : ''}</div>
    </div>
    <div class="card">
      <div class="card-row">
        <div class="card-title">🌍 World Boss</div>
        <span class="pill ${ev.worldBoss.remaining > 0 ? 'pill-green' : ''}">${ev.worldBoss.live ? `${ev.worldBoss.remaining}/3 left` : 'Offline'}</span>
      </div>
      <div class="card-meta">Ed. #${ev.worldBoss.edition} · ${ev.worldBoss.dmg.toLocaleString()} dmg</div>
    </div>
    <div class="card">
      <div class="card-row">
        <div class="card-title">🎄 Christmas Calendar</div>
        <span class="pill ${ev.noel.active && !ev.noel.claimedToday ? 'pill-amber' : ''}">${!ev.noel.active ? 'Off-season' : (ev.noel.claimedToday ? `Day ${ev.noel.day} ✓` : `Claim Day ${ev.noel.day}!`)}</span>
      </div>
      <div class="card-meta">${ev.noel.totalClaimed} gifts claimed (Dec 6–25)</div>
    </div>
    <div class="card">
      <div class="card-row">
        <div class="card-title">🌌 Aurora Ticket</div>
        <span class="pill pill-purple">${esc(ev.aurora?.species || 'Weekly')}</span>
      </div>
      <div class="card-meta">Week: ${esc(ev.aurora?.week || '—')}</div>
    </div>
  </div>`;

  // Mega Stones & Pension
  html += `
    <div class="card">
      <div class="card-row">
        <div class="card-title">💎 Mega Stones</div>
        <span class="pill pill-purple">${ev.mega.ownedCount} / ${ev.mega.totalCount} collected</span>
      </div>
      <div class="card-meta">${ev.mega.readyToUse.length ? 'Unused in bag: ' + ev.mega.readyToUse.map(m => `${m.key} (×${m.count})`).join(', ') : 'All owned stones socketed/used.'}</div>
    </div>
    <div class="card">
      <div class="card-row">
        <div class="card-title">🥚 Daycare / Pension</div>
        <span class="pill ${ev.pension.eggs > 0 ? 'pill-amber' : ''}">${ev.pension.eggs} eggs waiting</span>
      </div>
      <div class="card-meta">${ev.pension.mons.map(m => `${m.shiny ? '✨' : ''}${esc(m.name)} (${Math.floor(m.candy/1000)}k)`).join(' · ')}</div>
    </div>`;

  // Berry Buffs
  html += `<div class="section-title"><span>Berry Buff Timers</span></div><div class="card"><div class="chips">`;
  for (const b of ev.buffs) {
    const left = Math.max(0, b.until - Date.now());
    const cls = left > 0 ? 'pill-green' : 'pill-red';
    html += `<span class="pill ${cls}">${esc(b.slot)}: <span class="mono" data-until="${b.until}">${left > 0 ? fmtDuration(left) : 'Expired'}</span></span>`;
  }
  html += `</div></div>`;

  // Desktop Notification Settings
  const nItems = [
    ['bossCaptured', '🎯 Boss captured / Mega Stone obtained'],
    ['bossDefeated', '⚔️ Boss defeated (every win / retry)'],
    ['shinyBoss',    '✨ Shiny Boss spawned (once per encounter)'],
    ['underground',  '⛏️ Underground expedition finished'],
    ['buffs',        '🍓 Berry Buff expired'],
    ['megaRaid',     '💎 Missing Mega Chapter Raid went LIVE'],
    ['roamer',       '🧭 Uncaught Roamer moved'],
    ['runs',         '🍬 Candy Factory / 🗼 Battle Tower run ended']
  ];
  html += `<details><summary>🔔 Desktop Notifications (${NOTIFY_PREFS.enabled ? 'ON' : 'Muted'})</summary>
    <div class="card">
      <div class="card-row" style="margin-bottom:6px;">
        <div class="card-meta" style="margin:0;">Click any notification to jump to the game tab.</div>
        <button class="filter-btn" id="btnTestNotif">Test</button>
      </div>
      ${nItems.map(([k, lbl]) => `
        <label style="display:flex;align-items:center;gap:6px;padding:3px 0;cursor:pointer;font-size:11.5px;">
          <input type="checkbox" data-notif-key="${k}" ${NOTIFY_PREFS[k] !== false ? 'checked' : ''} />
          <span>${esc(lbl)}</span>
        </label>
      `).join('')}
    </div>
  </details>`;

  return html;
}

function renderCompletion(r) {
  const c = r.completion;
  const f = c.forms;
  const wIcons = window.PokeCatchEngine.WEATHER_ICONS;

  let html = `
    <div class="grid-2" style="margin-bottom:8px;">
      <div class="stat-box"><div class="stat-val">${r.meta.dexCaught} / ${r.meta.dexTotal}</div><div class="stat-lbl">Base Pokédex</div></div>
      <div class="stat-box"><div class="stat-val">${c.shinyDex.caught} <span style="font-size:11px;color:var(--muted)">(${c.shinyDex.seenShiny} seen)</span></div><div class="stat-lbl">Shiny Dex Caught</div></div>
      <div class="stat-box"><div class="stat-val">${c.unown.caught} / ${c.unown.total}</div><div class="stat-lbl">Unown Forms</div></div>
      <div class="stat-box"><div class="stat-val">${c.badges.polished} / ${c.badges.total}</div><div class="stat-lbl">Polished Badges</div></div>
      <div class="stat-box"><div class="stat-val">${r.megaTracker.ownedTotal} / ${r.megaTracker.totalCount} <span style="font-size:11px;color:var(--amber)">✨${r.megaTracker.ownedShinyTotal}</span></div><div class="stat-lbl">Mega Stones (N / ✨)</div></div>
      <div class="stat-box"><div class="stat-val">${c.zoneWinsCount}</div><div class="stat-lbl">Legendary Zones Cleared</div></div>
    </div>`;

  // Missing Alternate Forms Breakdown
  html += `<div class="section-title"><span>Missing Alternate Forms</span></div>`;

  // Unown with forecast
  html += `<div class="card">
    <div class="card-row">
      <div class="card-title">🔤 Unown (Ruins of Alph)</div>
      <span class="pill ${f.unown.missing.length ? 'pill-amber' : 'pill-green'}">${f.unown.owned}/${f.unown.total}</span>
    </div>`;
  if (!f.unown.missing.length) {
    html += `<div class="card-meta">All 28 Unown letters caught!</div>`;
  } else {
    for (const u of f.unown.missing) {
      const fcHtml = u.activeNow
        ? `<span class="pill pill-green">Active now!</span>`
        : (u.forecast
            ? `<span class="pill pill-purple">${wIcons[u.forecast.condition] || ''} ${esc(u.forecast.condition)} in <span class="mono" data-until="${u.forecast.at}">${fmtDuration(Math.max(0, u.forecast.at - Date.now()))}</span> (${fmtClock(u.forecast.at)})</span>`
            : `<span class="pill">Needs ${esc(u.conditions.join('/'))}</span>`);
      html += `<div class="card-row" style="margin-top:4px;">
        <div class="card-meta" style="margin:0;">Unown <strong>${esc(u.letter)}</strong> (#${u.id}) · ${esc(u.conditions.join('/'))}</div>
        ${fcHtml}
      </div>`;
    }
  }
  html += `</div>`;

  // Rotom, Deerling/Sawsbuck, Vivillon, Castform, Flabebe, Pumpkaboo, Furfrou
  const formGroups = [
    { icon: '⚡', title: 'Rotom Forms', data: f.rotom },
    { icon: '🍂', title: 'Deerling / Sawsbuck Seasons', data: f.deerlingSawsbuck },
    { icon: '🦋', title: 'Vivillon Patterns', data: f.vivillon },
    { icon: '☁️', title: 'Castform Weather Forms', data: f.castform },
    { icon: '🌸', title: 'Flabébé / Floette / Florges', data: f.flabebeLine },
    { icon: '🎃', title: 'Pumpkaboo / Gourgeist Sizes', data: f.pumpkabooLine },
    { icon: '🐩', title: 'Furfrou Trims', data: f.furfrou }
  ];
  for (const grp of formGroups) {
    const d = grp.data;
    html += `<div class="card">
      <div class="card-row">
        <div class="card-title">${grp.icon} ${esc(grp.title)}</div>
        <span class="pill ${d.missing.length ? 'pill-amber' : 'pill-green'}">${d.owned}/${d.total}</span>
      </div>`;
    if (!d.missing.length) {
      html += `<div class="card-meta">Complete!</div>`;
    } else {
      html += `<div class="chips">${d.missing.slice(0, 12).map(x => `<span class="pill">${esc(x.label)}${x.cond ? ` (${esc(x.cond)})` : ''}</span>`).join('')}${d.missing.length > 12 ? `<span class="pill">+${d.missing.length - 12} more</span>` : ''}</div>`;
    }
    html += `</div>`;
  }

  // Arceus Plates
  html += `<div class="section-title"><span>Missing Arceus Plates</span><span>${c.plates.owned.length}/${c.plates.total} owned</span></div>`;
  html += `<div class="card"><div class="chips">`;
  if (!c.plates.missing.length) {
    html += `<span class="pill pill-green">All 17 Plates collected!</span>`;
  } else {
    for (const p of c.plates.missing) html += `<span class="pill pill-amber">${esc(p)}</span>`;
  }
  html += `</div></div>`;

  // Legendary Capture Attempts
  if (c.legTries.length) {
    html += `<div class="section-title"><span>Legendary Capture Attempts</span></div><div class="card"><div class="chips">`;
    for (const lt of c.legTries) html += `<span class="pill pill-purple">#${lt.id} ${esc(lt.name)}: ${lt.tries} tries</span>`;
    html += `</div></div>`;
  }

  // Ready NPC Trades
  html += `<details><summary>🤝 Ready NPC Trades (${c.readyNpcTrades.length})</summary>`;
  for (const t of c.readyNpcTrades) {
    html += `
      <div class="card">
        <div class="card-row">
          <div class="card-title">${esc(t.giveName)} → ${esc(t.getName)}</div>
          <span class="pill pill-green">${esc(t.reg)}</span>
        </div>
        <div class="card-meta">${esc(t.town)}</div>
      </div>`;
  }
  html += `</details>`;

  return html;
}

function updateBadges(r) {
  document.getElementById('bRoam').textContent = r.roamers.active.length;
  document.getElementById('bCatch').textContent = r.missing.catchNow.length + r.missing.evolveNow.length;
  document.getElementById('bMegas').textContent = r.megaTracker.liveRaidCount > 0
    ? `${r.megaTracker.liveRaidCount}!`
    : `${r.megaTracker.ownedTotal}/${r.megaTracker.totalCount}`;

  let evReady = 0;
  if (r.events.underground.remainingSends > 0) evReady++;
  if (r.events.raids.some(x => !x.doneToday)) evReady++;
  if (r.events.worldBoss.remaining > 0) evReady++;
  if (r.events.candy.available) evReady++;
  if (r.events.bloc.available) evReady++;
  if (r.events.noel.active && !r.events.noel.claimedToday) evReady++;
  document.getElementById('bEvents').textContent = evReady;

  document.getElementById('dexPill').textContent = `${r.meta.dexCaught}/${r.meta.dexTotal}`;
  document.getElementById('metaSub').textContent =
    `${r.meta.trainer} · ${r.meta.daytime.icon} ${r.meta.daytime.name} · ${r.meta.missingCount} missing`;
}

function detailsKey(det) {
  const sum = det.querySelector('summary')?.textContent || '';
  // Strip dynamic counts like "(12)" or "(6/6)" so the key stays stable across refreshes
  return `${ACTIVE_TAB}|${sum.replace(/\([^)]*\)/g, '').trim()}`;
}

async function renderActiveTab() {
  if (!REPORT) return;
  const el = document.getElementById('content');
  const prevScroll = el.scrollTop;
  el.querySelectorAll('details').forEach(det => {
    DETAILS_STATE.set(detailsKey(det), det.open);
  });

  if (ACTIVE_TAB === 'roamers') el.innerHTML = renderRoamers(REPORT);
  else if (ACTIVE_TAB === 'catch') el.innerHTML = renderCatchNow(REPORT);
  else if (ACTIVE_TAB === 'megas') el.innerHTML = renderMegas(REPORT);
  else if (ACTIVE_TAB === 'boss') {
    if (!BATTLE_DATA) {
      el.innerHTML = `<div class="empty">Loading battle data…</div>`;
      await loadBattleData();
    }
    el.innerHTML = renderBossOptimizer();
  }
  else if (ACTIVE_TAB === 'level') el.innerHTML = renderLevelPlanner();
  else if (ACTIVE_TAB === 'events') el.innerHTML = renderEvents(REPORT);
  else el.innerHTML = renderCompletion(REPORT);

  // Restore user's open/closed <details> choices and scroll position
  el.querySelectorAll('details').forEach(det => {
    const k = detailsKey(det);
    if (DETAILS_STATE.has(k)) det.open = DETAILS_STATE.get(k);
    det.addEventListener('toggle', () => DETAILS_STATE.set(k, det.open));
  });
  el.scrollTop = prevScroll;

  el.querySelectorAll('.filter-btn[data-reg]').forEach(btn => {
    btn.addEventListener('click', () => {
      REGION_FILTER = btn.dataset.reg;
      renderActiveTab();
    });
  });
  el.querySelectorAll('.filter-btn[data-mega-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      MEGA_FILTER = btn.dataset.megaMode;
      renderActiveTab();
    });
  });
  el.querySelectorAll('.filter-btn[data-boss-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      BOSS_MODE = btn.dataset.bossMode;
      renderActiveTab();
    });
  });
  el.querySelectorAll('.filter-btn[data-boss-tier]').forEach(btn => {
    btn.addEventListener('click', () => {
      BOSS_TIER = Number(btn.dataset.bossTier);
      renderActiveTab();
    });
  });
  el.querySelectorAll('[data-jump-rank-uid]').forEach(btn => {
    btn.addEventListener('click', () => {
      LVL_MON_UID = btn.dataset.jumpRankUid;
      LVL_TARGET_RANK = Number(btn.dataset.jumpRankTo) || 1;
      LVL_START_MODE = 'rankup';
      ACTIVE_TAB = 'level';
      document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === 'level'));
      renderActiveTab();
    });
  });
  el.querySelectorAll('.filter-btn[data-lvl-rank]').forEach(btn => {
    btn.addEventListener('click', () => {
      LVL_TARGET_RANK = Number(btn.dataset.lvlRank);
      renderActiveTab();
    });
  });
  const lvlMonSel = document.getElementById('lvlMonSelect');
  if (lvlMonSel) {
    lvlMonSel.addEventListener('change', () => {
      LVL_MON_UID = lvlMonSel.value;
      const mon = (LIVE_SAVE?.mons || []).find(m => m.uid === LVL_MON_UID);
      if (mon) {
        LVL_TARGET_RANK = Math.min(5, (mon.rank || 0) + 1);
        LVL_START_MODE = 'rankup';
      }
      renderActiveTab();
    });
  }
  el.querySelectorAll('.filter-btn[data-lvl-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      LVL_START_MODE = btn.dataset.lvlMode;
      renderActiveTab();
    });
  });
  const lvlUseBpCb = document.getElementById('lvlUseBp');
  if (lvlUseBpCb) {
    lvlUseBpCb.addEventListener('change', () => {
      LVL_USE_BP = lvlUseBpCb.checked;
      renderActiveTab();
    });
  }
  const lvlUseShardsCb = document.getElementById('lvlUseShards');
  if (lvlUseShardsCb) {
    lvlUseShardsCb.addEventListener('change', () => {
      LVL_USE_SHARDS = lvlUseShardsCb.checked;
      renderActiveTab();
    });
  }
  el.querySelectorAll('[data-lvl-rare-delta]').forEach(btn => {
    btn.addEventListener('click', () => {
      LVL_EXTRA_RARE = Math.max(0, Math.min(95, LVL_EXTRA_RARE + Number(btn.dataset.lvlRareDelta)));
      renderActiveTab();
    });
  });
  const sel = document.getElementById('bossSelect');
  if (sel) {
    sel.addEventListener('change', () => {
      BOSS_ID = Number(sel.value);
      BOSS_MANUALLY_PICKED = true;
      CUSTOM_TEAM_UIDS = [];
      renderActiveTab();
    });
  }
  const btnLoadRec = document.getElementById('btnLoadRec');
  if (btnLoadRec && LAST_BOSS_RES) {
    btnLoadRec.addEventListener('click', () => {
      CUSTOM_TEAM_UIDS = LAST_BOSS_RES.recommended.map(m => m.uid);
      renderActiveTab();
    });
  }
  const btnLoadSaved = document.getElementById('btnLoadSaved');
  if (btnLoadSaved && LAST_BOSS_RES) {
    btnLoadSaved.addEventListener('click', () => {
      CUSTOM_TEAM_UIDS = LAST_BOSS_RES.currentTeam.map(m => m.uid);
      renderActiveTab();
    });
  }
  const btnClearCustom = document.getElementById('btnClearCustom');
  if (btnClearCustom) {
    btnClearCustom.addEventListener('click', () => {
      CUSTOM_TEAM_UIDS = [];
      renderActiveTab();
    });
  }
  const addSel = document.getElementById('customAddSelect');
  if (addSel) {
    addSel.addEventListener('change', () => {
      if (addSel.value && CUSTOM_TEAM_UIDS.length < 6 && !CUSTOM_TEAM_UIDS.includes(addSel.value)) {
        CUSTOM_TEAM_UIDS.push(addSel.value);
        renderActiveTab();
      }
    });
  }
  el.querySelectorAll('[data-remove-uid]').forEach(btn => {
    btn.addEventListener('click', () => {
      CUSTOM_TEAM_UIDS = CUSTOM_TEAM_UIDS.filter(u => u !== btn.dataset.removeUid);
      renderActiveTab();
    });
  });
  el.querySelectorAll('[data-log-scope]').forEach(btn => {
    btn.addEventListener('click', () => {
      LOGS_SHOW_ALL = btn.dataset.logScope === 'all';
      renderActiveTab();
    });
  });
  const btnExportLogs = document.getElementById('btnExportLogs');
  if (btnExportLogs) {
    btnExportLogs.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(BATTLE_LOGS, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `pokecatch-battle-logs-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }
  const btnClearLogs = document.getElementById('btnClearLogs');
  if (btnClearLogs) {
    btnClearLogs.addEventListener('click', async () => {
      BATTLE_LOGS = LOGS_SHOW_ALL ? [] : BATTLE_LOGS.filter(l => l.bossId !== BOSS_ID);
      await chrome.storage.local.set({ battleLogs: BATTLE_LOGS });
      renderActiveTab();
    });
  }
  el.querySelectorAll('input[data-notif-key]').forEach(cb => {
    cb.addEventListener('change', async () => {
      NOTIFY_PREFS = { ...NOTIFY_PREFS, [cb.dataset.notifKey]: cb.checked };
      await chrome.storage.local.set({ notifyPrefs: NOTIFY_PREFS });
    });
  });
  const btnTestNotif = document.getElementById('btnTestNotif');
  if (btnTestNotif) {
    btnTestNotif.addEventListener('click', () => {
      chrome.runtime.sendMessage({
        type: 'POKECATCH_NOTIFY',
        force: true,
        title: "Poke'Catch Tracker",
        message: 'Desktop notifications are working! Click to focus the game tab.'
      });
    });
  }
}

function startCountdownTick() {
  if (TICK_TIMER) clearInterval(TICK_TIMER);
  TICK_TIMER = setInterval(() => {
    const now = Date.now();
    document.querySelectorAll('[data-until]').forEach(el => {
      const until = Number(el.dataset.until);
      const left = Math.max(0, until - now);
      el.textContent = left > 0 ? fmtDuration(left) : 'Now';
    });
  }, 1000);
}

async function initAlertToggle() {
  const btn = document.getElementById('btnAlerts');
  const { badgeAlerts = true, notifyPrefs = {} } = await chrome.storage.local.get({ badgeAlerts: true, notifyPrefs: {} });
  NOTIFY_PREFS = { ...NOTIFY_PREFS, ...notifyPrefs, enabled: notifyPrefs.enabled ?? badgeAlerts };
  const renderBtn = on => {
    btn.textContent = on ? '🔔' : '🔕';
    btn.title = on ? 'Badge & Desktop alerts ON (click to mute)' : 'Badge & Desktop alerts OFF (click to enable)';
    btn.style.opacity = on ? '1' : '0.55';
  };
  renderBtn(NOTIFY_PREFS.enabled);
  btn.addEventListener('click', async () => {
    const next = !NOTIFY_PREFS.enabled;
    NOTIFY_PREFS = { ...NOTIFY_PREFS, enabled: next };
    await chrome.storage.local.set({ badgeAlerts: next, notifyPrefs: NOTIFY_PREFS });
    renderBtn(next);
    chrome.runtime.sendMessage({ type: 'POKECATCH_POLL_BADGE' });
    if (ACTIVE_TAB === 'events') renderActiveTab();
  });
}

async function refresh() {
  const el = document.getElementById('content');
  try {
    const [gd, resp, stored] = await Promise.all([
      loadGameData(),
      fetchLiveSave(),
      chrome.storage.local.get({ battleLogs: [] })
    ]);
    LIVE_SAVE = resp.save;
    LIVE_FIGHT = resp.liveFight || null;
    MONITOR_STATUS = resp.monitorStatus || null;
    // Fallback: if content.js just attached, still build liveFight directly from save.adv.battle (actual bosses only)
    const fbBattle = LIVE_SAVE?.adv?.battle;
    const fbFoe = fbBattle?.enemies?.[0];
    const fbIsBoss = !!(fbFoe && (
      fbBattle.boss || fbBattle.megaRaid || LIVE_SAVE.adv?.league ||
      (LIVE_SAVE.adv?.zone && (fbBattle.kind === 'static' || fbFoe.id === LIVE_SAVE.adv.zone.foe || fbFoe.id === LIVE_SAVE.adv.zone.id))
    ));
    if (!LIVE_FIGHT && fbIsBoss) {
      const b = LIVE_SAVE.adv.battle;
      const foe = b.enemies[0];
      const byUid = new Map((LIVE_SAVE.mons || []).map(m => [m.uid, m]));
      const allies = (b.allies || []).map(uid => {
        const m = byUid.get(uid);
        return { uid, id: m?.id || 0, dealt: Math.round(b.meter?.dealt?.[uid] || 0), dot: Math.round(b.meter?.dot?.[uid] || 0), taken: Math.round(b.meter?.taken?.[uid] || 0) };
      });
      const dealtSum = allies.reduce((a, x) => a + x.dealt + x.dot, 0);
      LIVE_FIGHT = { bossId: foe.id, bossShiny: !!foe.shiny, turns: b.turn || 0, bossHp: Math.max(0, Math.round(foe.hp || 0)), bossMaxHp: Math.max(Math.round((foe.hp || 0) + dealtSum), 1), rng: {}, allies };
    }
    if (!BOSS_MANUALLY_PICKED && LIVE_FIGHT?.bossId && window.PokeCatchOptimizer?.BOSS_PRESETS?.some(b => b.id === LIVE_FIGHT.bossId)) {
      BOSS_ID = LIVE_FIGHT.bossId;
    }
    BATTLE_LOGS = Array.isArray(stored?.battleLogs) ? stored.battleLogs : [];
    REPORT = window.PokeCatchEngine.buildTrackerReport(gd, resp.save, resp.now);
    updateBadges(REPORT);
    renderActiveTab();
    startCountdownTick();
    chrome.runtime.sendMessage({ type: 'POKECATCH_POLL_BADGE' });
  } catch (err) {
    document.getElementById('metaSub').textContent = 'Not connected';
    el.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
  }
}

document.querySelectorAll('.tab').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    ACTIVE_TAB = btn.dataset.tab;
    renderActiveTab();
  });
});
document.getElementById('btnRefresh').addEventListener('click', refresh);

// Floating window & Side Panel support
const URL_MODE = new URLSearchParams(location.search).get('mode');
if (URL_MODE === 'popout' || URL_MODE === 'sidepanel') {
  document.body.classList.add('full-height');
  const bSp = document.getElementById('btnSidePanel');
  const bPo = document.getElementById('btnPopout');
  if (URL_MODE === 'sidepanel' && bSp) bSp.style.display = 'none';
  if (URL_MODE === 'popout' && bPo) bPo.style.display = 'none';
  // Auto-refresh every 5s when docked or popped out (skip if user is interacting with a select)
  setInterval(() => {
    if (document.activeElement?.tagName === 'SELECT') return;
    refresh();
  }, 5000);
}

const btnPopout = document.getElementById('btnPopout');
if (btnPopout) {
  btnPopout.addEventListener('click', () => {
    chrome.windows.create({
      url: chrome.runtime.getURL('popup.html?mode=popout'),
      type: 'popup',
      width: 495,
      height: 700
    });
    if (!URL_MODE) window.close();
  });
}

const btnSidePanel = document.getElementById('btnSidePanel');
if (btnSidePanel) {
  btnSidePanel.addEventListener('click', async () => {
    try {
      if (chrome.sidePanel?.open) {
        const win = await chrome.windows.getCurrent();
        await chrome.sidePanel.open({ windowId: win.id });
        if (!URL_MODE) window.close();
      }
    } catch (_) {}
  });
}

initAlertToggle();
refresh();

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.battleLogs) {
    BATTLE_LOGS = Array.isArray(changes.battleLogs.newValue) ? changes.battleLogs.newValue : [];
    if (ACTIVE_TAB === 'boss') renderActiveTab();
  }
});
