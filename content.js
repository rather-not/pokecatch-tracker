// Strictly read-only isolated-world bridge & Battle Telemetry Monitor
// for Poke'Catch Completion Tracker v2.5.4.
// Never touches page globals, timers, or localStorage writes.
// Records major boss fights (Mega Raids, Legendary Zones, Raids, Elite/League bosses)
// in a bounded 100-fight ring buffer in chrome.storage.local (< 90 KB max).

(() => {
  if (typeof window.__pcTrackerCleanup === 'function') {
    try { window.__pcTrackerCleanup(); } catch (_) {}
  }

  const MAX_LOGS_PER_BOSS = 100;
  const POLL_MS = 500;

let activeFight = null;
let savedFightUids = new Set();
let recentBosses = new Map();
let pollCount = 0;
let savedCount = 0;
let lastPersistErr = null;
let prevSnap = null;
let observedLogEl = null;

function rememberBoss(snap) {
  if (!snap?.fightUid) return;
  recentBosses.set(snap.fightUid, {
    bossId: snap.bossId,
    bossShiny: !!snap.bossShiny,
    megaRaid: snap.megaRaid || null,
    zoneId: snap.zoneId || null
  });
  if (recentBosses.size > 60) {
    const first = recentBosses.keys().next().value;
    recentBosses.delete(first);
  }
}

function sendNotify(key, category, title, message) {
  if (!chrome.runtime?.id) return;
  try {
    chrome.runtime.sendMessage({ type: 'POKECATCH_NOTIFY', key, category, title, message }, () => {
      void chrome.runtime.lastError;
    });
  } catch (_) {}
}

function getMegaTotals(save) {
  const map = new Map();
  const gMap = save.mega?.g || {};
  const sMap = save.mega?.s || {};
  const keys = new Set([...Object.keys(gMap), ...Object.keys(sMap)]);
  for (const k of keys) {
    const g = Array.isArray(gMap[k]) ? gMap[k] : [0, 0];
    const s = Array.isArray(sMap[k]) ? sMap[k] : [0, 0];
    map.set(k, { n: (g[0] || 0) + (g[1] || 0), s: (s[0] || 0) + (s[1] || 0) });
  }
  return map;
}

function checkStateTransitions(save, now) {
  const cur = {
    pendingKey: save.adv?.pending ? `${save.adv.pending.kind || 'cap'}:${save.adv.pending.id || save.adv.pending.uid || ''}` : null,
    monUids: new Set((save.mons || []).map(m => m?.uid).filter(Boolean)),
    megaTotals: getMegaTotals(save),
    underPending: new Map((save.under?.slots || []).filter(s => s?.id && s?.end > 0).map(s => [s.id, { theme: s.theme, floors: s.res?.floors || 0, end: s.end, done: s.end <= now }])),
    activeBuffs: new Map(Object.entries(save.buffs || {}).filter(([, b]) => b?.until > now).map(([k, b]) => [k, b.until])),
    roamers: Object.fromEntries(Object.entries(save.roam?.at || {}).map(([id, r]) => [id, r?.ch])),
    candyFloor: save.candy?.run ? (save.candy.run.floor || 1) : null,
    towerFloor: save.tower?.run ? (save.tower.run.floor || 1) : null
  };

  if (!prevSnap) {
    prevSnap = cur;
    return;
  }

  // 1a. Boss actually CAPTURED (new mon in save.mons matching a tracked boss, Raid, or Legendary tries)
  for (const m of (save.mons || [])) {
    if (!m?.uid || prevSnap.monUids.has(m.uid)) continue;
    // Ignore stale/cloud-synced mons caught more than 2 minutes ago
    if (m.caughtAt && (now - m.caughtAt) > 120000) continue;
    const bossInfo = recentBosses.get(m.uid);
    const isRaidCatch = typeof m.where === 'string' && m.where.startsWith('Raid');
    const isLegCatch = typeof m.tries === 'number' && m.tries > 0;
    if (bossInfo || isRaidCatch || isLegCatch) {
      const shiny = !!(m.shiny || bossInfo?.bossShiny);
      sendNotify(
        `cap:${m.uid}`,
        'bossCaptured',
        shiny ? `✨ Shiny Boss #${m.id} Captured!` : `🎯 Boss #${m.id} Captured!`,
        m.where ? `Caught in ${m.where}${isLegCatch ? ` (${m.tries} tries)` : ''}.` : `Successfully captured!`
      );
    }
  }

  // 1b. Mega Stone obtained (normal or shiny)
  for (const [key, tot] of cur.megaTotals.entries()) {
    const prev = prevSnap.megaTotals.get(key) || { n: 0, s: 0 };
    if (tot.s > prev.s) {
      sendNotify(
        `mega-s:${key}:${tot.s}`,
        'bossCaptured',
        `✨ Shiny Mega Stone Obtained!`,
        `You obtained Shiny ${key}!`
      );
    } else if (tot.n > prev.n) {
      sendNotify(
        `mega-n:${key}:${tot.n}`,
        'bossCaptured',
        `💎 Mega Stone Obtained!`,
        `You obtained ${key}!`
      );
    }
  }

  // 1c. Capture screen ready (optional — fires on every boss defeat / retry)
  if (cur.pendingKey && cur.pendingKey !== prevSnap.pendingKey) {
    const p = save.adv.pending;
    const isShiny = !!(p?.shiny || p?.mon?.shiny);
    sendNotify(
      `pending:${cur.pendingKey}:${Math.floor(now / 15000)}`,
      'bossDefeated',
      isShiny ? '✨ Shiny Capture Ready!' : '⚔️ Boss / Raid Capture Ready!',
      `Click to return to Poke'Catch and throw your Poké Balls.`
    );
  }

  // 2. Underground expedition finished (keyed by id + end timestamp; ignore stale >5m old)
  for (const [id, info] of cur.underPending.entries()) {
    const prev = prevSnap.underPending.get(id);
    if (info.done && prev && !prev.done && (now - info.end) < 5 * 60 * 1000) {
      sendNotify(
        `under:${id}:${info.end}`,
        'underground',
        '⛏️ Underground Expedition Finished!',
        `Your ${info.theme} expedition (${info.floors}F) is ready to claim.`
      );
    }
  }

  // 3. Active Berry Buff expired (keyed by slot + exact expiry timestamp; ignore stale >5m old)
  for (const [slot, prevUntil] of prevSnap.activeBuffs.entries()) {
    if (!cur.activeBuffs.has(slot) && (now - prevUntil) < 5 * 60 * 1000) {
      sendNotify(
        `buff:${slot}:${prevUntil}`,
        'buffs',
        `🍓 ${slot.toUpperCase()} Berry Buff Expired`,
        `Your ${slot} berry buff just ran out.`
      );
    }
  }

  // 4. Uncaught Roamer moved
  const caughtRoam = new Set((save.roam?.caught || []).map(Number));
  const dex = save.dex || {};
  for (const [idStr, ch] of Object.entries(cur.roamers)) {
    if (caughtRoam.has(Number(idStr)) || dex[idStr]) continue;
    if (prevSnap.roamers[idStr] != null && prevSnap.roamers[idStr] !== ch) {
      sendNotify(
        `roam:${idStr}:${ch}`,
        'roamer',
        `🧭 Roamer #${idStr} Moved!`,
        `Now roaming in Chapter ${ch}.`
      );
    }
  }

  // 5. Candy Factory / Battle Tower run ended
  if (prevSnap.candyFloor != null && cur.candyFloor == null) {
    sendNotify(
      `candy-end:${Math.floor(now / 60000)}`,
      'runs',
      '🍬 Candy Factory Run Finished!',
      `Reached Floor ${prevSnap.candyFloor}.`
    );
  }
  if (prevSnap.towerFloor != null && cur.towerFloor == null) {
    sendNotify(
      `tower-end:${Math.floor(now / 60000)}`,
      'runs',
      '🗼 Battle Tower Run Finished!',
      `Reached Floor ${prevSnap.towerFloor}.`
    );
  }

  prevSnap = cur;
}
let observedBannerEl = null;
let logObserver = null;
let bannerObserver = null;
let lastLogText = '';
let lastBannerText = '';

function emptyRng() {
  return {
    misses: 0,
    bossMisses: 0,
    crits: 0,
    paraProcs: 0,
    paraSkips: 0,
    bossParaSkips: 0,
    burnProcs: 0,
    poisonProcs: 0,
    bossSleep: 0,
    bossFreeze: 0,
    bossPoison: 0,
    bossBurn: 0,
    bossPara: 0,
    bossConfuse: 0,
    rageBursts: 0
  };
}

function recordBossStatusTransition(fight, nextStatus, nextConfused) {
  if (!fight?.rng) return;
  if (nextStatus && nextStatus !== fight.bossStatus) {
    if (nextStatus === 'sleep') fight.rng.bossSleep++;
    else if (nextStatus === 'freeze') fight.rng.bossFreeze++;
    else if (nextStatus === 'poison') fight.rng.bossPoison++;
    else if (nextStatus === 'burn') fight.rng.bossBurn++;
    else if (nextStatus === 'paralysis') fight.rng.bossPara++;
  }
  const prevConf = fight.bossConfused || 0;
  const curConf = nextConfused || 0;
  if (curConf > 0 && (prevConf === 0 || curConf > prevConf)) {
    fight.rng.bossConfuse++;
  }
  fight.bossStatus = nextStatus || null;
  fight.bossConfused = curConf;
}

function parseLogLine(text, source) {
  if (!activeFight || !text) return;
  const s = text.trim();
  if (!s) return;
  if (source === 'log') {
    if (s === lastLogText) return;
    lastLogText = s;
  } else {
    return;
  }
  const r = activeFight.rng;
  const low = s.toLowerCase();
  if (
    low.includes('ton équipe est k.o') ||
    low.includes('your team') && (low.includes('fainted') || low.includes('k.o') || low.includes('wiped')) ||
    low.includes('centre pokémon') ||
    low.includes('pokémon center') ||
    low.includes('combat bloqué') ||
    low.includes('stalled')
  ) {
    activeFight.sawDefeatLog = true;
  }
  if (
    low.includes('est vaincu') ||
    low.includes('was defeated') ||
    low.includes('is defeated') ||
    low.includes('broke free') ||
    low.includes("s'est échappé") ||
    low.includes('capturé') ||
    low.includes('was caught') ||
    low.includes('you caught')
  ) {
    activeFight.sawWinLog = true;
  }
  const isBossLine = low.includes('wild ') || low.includes('sauvage') || low.includes('boss');
  if (low.includes('critical hit') || low.includes('coup critique')) r.crits++;
  if (low.includes('missed') || low.includes('avoided the attack') || low.includes("évite l'attaque") || low.includes('rate son attaque')) {
    if (isBossLine) r.bossMisses++;
    else r.misses++;
  }
  if (low.includes('is paralyzed') || low.includes('est paralysé')) {
    if (low.includes('unable to move') || low.includes('ne peut pas')) {
      if (isBossLine) r.bossParaSkips++;
      else r.paraSkips++;
    } else {
      r.paraProcs++;
    }
  }
  if (low.includes('was burned') || low.includes('est brûlé')) r.burnProcs++;
  if (low.includes('was poisoned') || low.includes('est empoisonné')) r.poisonProcs++;
}

function attachObservers() {
  const logEl = document.getElementById('battle-log');
  if (logEl && logEl !== observedLogEl) {
    if (logObserver) logObserver.disconnect();
    observedLogEl = logEl;
    lastLogText = '';
    logObserver = new MutationObserver(() => parseLogLine(logEl.textContent || '', 'log'));
    logObserver.observe(logEl, { childList: true, characterData: true, subtree: true });
  }

  const bannerEl = document.getElementById('banner');
  if (bannerEl && bannerEl !== observedBannerEl) {
    if (bannerObserver) bannerObserver.disconnect();
    observedBannerEl = bannerEl;
    lastBannerText = '';
    bannerObserver = new MutationObserver(() => parseLogLine(bannerEl.textContent || '', 'banner'));
    bannerObserver.observe(bannerEl, { childList: true, characterData: true, subtree: true });
  }
}

function isMajorBattle(save) {
  const b = save?.adv?.battle;
  if (!b || !b.enemies?.length) return false;
  const foe = b.enemies[0];
  if (b.boss || b.megaRaid || save.adv?.league) return true;
  if (save.adv?.zone) {
    // Only record the actual Legendary Zone boss, not the 4 wild trash mobs before it
    return b.kind === 'static' || foe.id === save.adv.zone.foe || foe.id === save.adv.zone.id;
  }
  return false;
}

function snapshotBattle(save, prevAllies = []) {
  const b = save.adv.battle;
  const foe = b.enemies[0];
  const byUid = new Map((save.mons || []).map(m => [m.uid, m]));
  const aliveSet = new Set(b.allies || []);
  const allUids = new Set([
    ...(b.allies || []),
    ...Object.keys(b.meter?.dealt || {}),
    ...Object.keys(b.meter?.dot || {}),
    ...Object.keys(b.meter?.taken || {}),
    ...prevAllies.map(a => a.uid)
  ]);
  const allies = [...allUids].map(uid => {
    const m = byUid.get(uid);
    if (!m || !m.id) return null;
    const isAlive = aliveSet.has(uid) && (m.hp == null || m.hp > 0);
    return {
      uid,
      id: m.id,
      lv: m.level || 0,
      rank: m.rank || 0,
      shiny: !!m.shiny,
      hp: isAlive ? (m.hp ?? 1) : 0,
      survived: isAlive,
      dealt: Math.round(b.meter?.dealt?.[uid] || 0),
      dot: Math.round(b.meter?.dot?.[uid] || 0),
      taken: Math.round(b.meter?.taken?.[uid] || 0)
    };
  }).filter(Boolean);
  const totalDealt = allies.reduce((acc, a) => acc + a.dealt + a.dot, 0);
  const estMaxHp = Math.max(foe.hp + totalDealt, foe.hp || 1);
  return {
    fightUid: foe.uid || `${foe.id}:${b.megaRaid || save.adv?.zone?.id || 'boss'}:${save.adv?.zone?.tries ?? 0}`,
    bossId: foe.id,
    bossShiny: !!foe.shiny,
    bossAura: foe.aura || 1,
    megaRaid: b.megaRaid || null,
    zoneId: save.adv?.zone?.id || null,
    eliteTier: save.adv?.zone?.elite || b.elite || 0,
    tries: save.adv?.zone?.tries ?? null,
    turn: b.turn || 0,
    bossHp: Math.max(0, Math.round(foe.hp || 0)),
    bossMaxHp: Math.round(estMaxHp),
    bossRage: foe.rage ?? 0,
    bossStatus: foe.status || null,
    bossConfused: foe.confused || 0,
    startLegTries: save.legTries?.[String(foe.id)] || 0,
    startMcTries: save.elite?.[String(foe.id)]?.mc?.tries || 0,
    allies
  };
}

function determineOutcome(fight, save) {
  if (fight.sawDefeatLog) return 'loss';
  const idKey = String(fight.bossId);
  const inCapture = save.adv?.pending?.kind === 'capture' || save.adv?.pending?.id === fight.bossId;
  const recentWin = (save.zoneWins?.[idKey]?.at || 0) > (Date.now() - 15000);
  const eliteRec = save.elite?.[idKey];
  const recentEliteWin = (eliteRec?.at || 0) > (Date.now() - 15000) || (eliteRec?.mc?.caught || 0) > (Date.now() - 15000);
  const legTriesBumped = (save.legTries?.[idKey] || 0) > (fight.startLegTries || 0);
  const mcTriesBumped = (eliteRec?.mc?.tries || 0) > (fight.startMcTries || 0);
  const capturedInMons = (save.mons || []).some(m => m?.uid === fight.fightUid);
  if (fight.bossHp <= 0 || fight.sawWinLog || inCapture || recentWin || recentEliteWin || legTriesBumped || mcTriesBumped || capturedInMons) {
    return 'win';
  }
  const aliveCount = fight.allies.filter(a => a.hp == null || a.hp > 0).length;
  const bossHpPct = fight.bossMaxHp > 0 ? (fight.bossHp / fight.bossMaxHp) : 1;
  return (aliveCount > 0 && bossHpPct < 0.12) ? 'win' : 'loss';
}

function persistFight(fight, outcome) {
  const totalDealt = (fight?.allies || []).reduce((acc, a) => acc + (a.dealt || 0) + (a.dot || 0), 0);
  if (!fight || (fight.turns < 1 && totalDealt === 0) || !chrome.runtime?.id) return;
  if (savedFightUids.has(fight.fightUid)) return;
  savedFightUids.add(fight.fightUid);
  if (savedFightUids.size > 200) savedFightUids.clear();
  const hpPctLeft = fight.bossMaxHp > 0
    ? Math.max(0, Math.min(100, Math.round((fight.bossHp / fight.bossMaxHp) * 100)))
    : 0;
  const record = {
    fightUid: fight.fightUid,
    at: Date.now(),
    bossId: fight.bossId,
    bossShiny: fight.bossShiny,
    megaRaid: fight.megaRaid,
    zoneId: fight.zoneId,
    eliteTier: fight.eliteTier || 0,
    outcome,
    turns: Math.max(1, fight.turns),
    bossHp: outcome === 'win' ? 0 : fight.bossHp,
    bossMaxHp: fight.bossMaxHp,
    bossHpPctLeft: outcome === 'win' ? 0 : hpPctLeft,
    rng: fight.rng,
    team: fight.allies.map(a => ({
      uid: a.uid,
      id: a.id,
      lv: a.lv,
      rank: a.rank,
      shiny: a.shiny,
      dealt: a.dealt,
      dot: a.dot,
      taken: a.taken,
      survived: a.survived !== undefined ? !!a.survived : (a.hp == null ? true : a.hp > 0)
    }))
  };
  if (outcome === 'win' && (fight.bossShiny || fight.megaRaid || fight.zoneId)) {
    sendNotify(
      `win:${fight.fightUid}`,
      'bossDefeated',
      fight.bossShiny ? `✨ Shiny Boss #${fight.bossId} Defeated!` : `⚔️ Boss #${fight.bossId} Defeated!`,
      `Won in ${Math.max(1, fight.turns)} turns.`
    );
  }
  chrome.storage.local.get({ battleLogs: [] }).then(({ battleLogs }) => {
    const next = Array.isArray(battleLogs) ? battleLogs : [];
    if (!next.some(r => r.fightUid && r.fightUid === record.fightUid)) {
      next.push(record);
      // Cap at MAX_LOGS_PER_BOSS (100) per bossId, preserving other bosses' history
      let seenForBoss = 0;
      for (let i = next.length - 1; i >= 0; i--) {
        if (next[i].bossId === record.bossId) {
          seenForBoss++;
          if (seenForBoss > MAX_LOGS_PER_BOSS) next.splice(i, 1);
        }
      }
    }
    return chrome.storage.local.set({ battleLogs: next });
  }).then(() => {
    savedCount++;
    lastPersistErr = null;
  }).catch(err => {
    lastPersistErr = String(err?.message || err);
  });
}

function pollBattle() {
  if (!chrome.runtime?.id) return;
  pollCount++;
  attachObservers();
  let save;
  try {
    const raw = localStorage.getItem('gachamon-save-v1');
    if (!raw) return;
    save = JSON.parse(raw);
  } catch (_) {
    return;
  }

  checkStateTransitions(save, Date.now());

  if (isMajorBattle(save)) {
    const sameFight = activeFight && (save.adv.battle.enemies[0]?.uid === activeFight.fightUid);
    const snap = snapshotBattle(save, sameFight ? activeFight.allies : []);
    rememberBoss(snap);
    const shinyEncounterKey = `shiny:${snap.bossId}:${save.adv?.event?.seq || save.adv?.zone?.id || snap.megaRaid || 'wild'}`;
    if (!activeFight) {
      activeFight = { ...snap, turns: snap.turn, rng: emptyRng(), bossStatus: null, bossConfused: 0 };
      recordBossStatusTransition(activeFight, snap.bossStatus, snap.bossConfused);
      lastLogText = '';
      lastBannerText = '';
      if (snap.bossShiny) {
        sendNotify(shinyEncounterKey, 'shinyBoss', `✨ Shiny Boss #${snap.bossId} Appeared!`, `A Shiny boss encounter just started.`);
      }
    } else if (activeFight.fightUid !== snap.fightUid || snap.turn < activeFight.turns) {
      // Previous fight finished and a new one started immediately
      const outcome = determineOutcome(activeFight, save);
      persistFight(activeFight, outcome);
      activeFight = { ...snap, turns: snap.turn, rng: emptyRng(), bossStatus: null, bossConfused: 0 };
      recordBossStatusTransition(activeFight, snap.bossStatus, snap.bossConfused);
      lastLogText = '';
      lastBannerText = '';
      if (snap.bossShiny) {
        sendNotify(shinyEncounterKey, 'shinyBoss', `✨ Shiny Boss #${snap.bossId} Appeared!`, `A Shiny boss encounter just started.`);
      }
    } else {
      // Detect boss Rage burst whenever foe.rage resets from >= 4 back down
      if ((activeFight.bossRage || 0) >= 4 && (snap.bossRage || 0) < activeFight.bossRage) {
        activeFight.rng.rageBursts++;
      }
      activeFight.bossRage = snap.bossRage || 0;
      recordBossStatusTransition(activeFight, snap.bossStatus, snap.bossConfused);
      activeFight.turns = Math.max(activeFight.turns, snap.turn);
      activeFight.bossHp = snap.bossHp;
      activeFight.bossMaxHp = Math.max(activeFight.bossMaxHp, snap.bossMaxHp);
      activeFight.allies = snap.allies;
      // Record immediately as soon as boss dies or entire team faints
      const allDead = activeFight.allies.length > 0 && activeFight.allies.every(a => a.hp != null && a.hp <= 0);
      if (activeFight.bossHp <= 0) {
        persistFight(activeFight, 'win');
      } else if (allDead) {
        persistFight(activeFight, 'loss');
      }
    }
  } else if (activeFight) {
    // Major battle ended — determine outcome from real battle signals
    persistFight(activeFight, determineOutcome(activeFight, save));
    activeFight = null;
  }
}

const pollTimer = setInterval(pollBattle, POLL_MS);
pollBattle();

function onMsg(msg, _sender, sendResponse) {
  if (msg?.type === 'POKECATCH_GET_SAVE') {
    try {
      const raw = localStorage.getItem('gachamon-save-v1');
      sendResponse({
        ok: true,
        version: '2.10.7',
        now: Date.now(),
        save: raw ? JSON.parse(raw) : null,
        liveFight: activeFight ? {
          bossId: activeFight.bossId,
          bossShiny: activeFight.bossShiny,
          turns: activeFight.turns,
          bossHp: activeFight.bossHp,
          bossMaxHp: activeFight.bossMaxHp,
          bossStatus: activeFight.bossStatus || null,
          bossConfused: activeFight.bossConfused || 0,
          rng: activeFight.rng,
          allies: activeFight.allies
        } : null,
        monitorStatus: {
          polls: pollCount,
          saved: savedCount,
          tracking: activeFight ? `${activeFight.bossId} (T${activeFight.turns})` : 'idle',
          err: lastPersistErr
        }
      });
    } catch (err) {
      sendResponse({ ok: false, error: String(err) });
    }
    return true;
  }
}

chrome.runtime.onMessage.addListener(onMsg);

window.__pcTrackerCleanup = () => {
  clearInterval(pollTimer);
  if (logObserver) logObserver.disconnect();
  if (bannerObserver) bannerObserver.disconnect();
  try { chrome.runtime.onMessage.removeListener(onMsg); } catch (_) {}
};
})();
