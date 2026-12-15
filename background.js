// Read-only background service worker for Poke'Catch Completion Tracker v2.10.0.
// Handles toolbar badge alerts, native desktop notifications (chrome.notifications),
// click-to-focus on pokecatch-online.app, and live Mega Chapter Raid alerts.

const ALARM_NAME = 'pokecatch-badge-poll';

const DEFAULT_NOTIFY_PREFS = {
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

const MEGA_CHAPTER_RAIDS = [
  { key: 'pidgeotite',   name: 'Pidgeotite',   where: 'Kanto Ch.0 · Route 1/2 (gale)' },
  { key: 'slowbronite',  name: 'Slowbronite',  where: 'Kanto Ch.4 · Route 12-13 (rain)' },
  { key: 'gyaradosite',  name: 'Gyaradosite',  where: 'Johto Ch.20 · Lake of Rage (storm)' },
  { key: 'manectite',    name: 'Manectite',    where: 'Hoenn Ch.33 · Route 110 (storm)' },
  { key: 'altarianite',  name: 'Altarianite',  where: 'Hoenn Ch.35 · Route 114 (gale)' },
  { key: 'absolite',     name: 'Absolite',     where: 'Hoenn Ch.37 · Route 120 (storm)' },
  { key: 'glalitite',    name: 'Glalitite',    where: 'Hoenn Ch.38 · Mt. Pyre Summit (snow)' },
  { key: 'sharpedonite', name: 'Sharpedonite', where: 'Hoenn Ch.39 · Route 124 (rain)' },
  { key: 'abomasite',    name: 'Abomasite',    where: 'Sinnoh Ch.55 · Route 216/217 (blizzard)' }
];

const sentNotifKeys = new Set();

function fnvHash(str) {
  let h = 2166136261;
  for (const ch of str) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function isMegaChapterActive(key, slot) {
  let streak = 0;
  while (streak < 16 && fnvHash('mraid:' + key + '|' + (slot - streak)) < 0.075) streak++;
  return streak % 2 === 1;
}

async function getNotifyPrefs() {
  const { notifyPrefs = {}, badgeAlerts = true } = await chrome.storage.local.get({
    notifyPrefs: {},
    badgeAlerts: true
  });
  return { ...DEFAULT_NOTIFY_PREFS, ...notifyPrefs, enabled: notifyPrefs.enabled ?? badgeAlerts };
}

async function sendDesktopNotif({ key, category, title, message, force = false }) {
  if (!chrome.notifications?.create) return { ok: false, err: 'notifications API unavailable' };
  const prefs = await getNotifyPrefs();
  if (!force) {
    if (!prefs.enabled) return { ok: false, skipped: 'disabled' };
    if (category && prefs[category] === false) return { ok: false, skipped: 'category_off' };
    if (key && sentNotifKeys.has(key)) return { ok: false, skipped: 'dedup' };
  }
  if (key) {
    sentNotifKeys.add(key);
    if (sentNotifKeys.size > 300) {
      const first = sentNotifKeys.values().next().value;
      sentNotifKeys.delete(first);
    }
  }
  const notifId = key ? `pc:${key}:${Date.now()}` : `pc:${Date.now()}`;
  return new Promise(resolve => {
    chrome.notifications.create(notifId, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icon.png'),
      title: title || "Poke'Catch Tracker",
      message: message || '',
      priority: 2
    }, id => {
      resolve({ ok: !chrome.runtime.lastError, id, err: chrome.runtime.lastError?.message || null });
    });
  });
}

function computeAlerts(save, now) {
  let urgent = 0;
  let info = 0;
  const reasons = [];

  const slots = save.under?.slots || [];
  const doneExp = slots.filter(sl => sl?.end && sl.end <= now).length;
  if (doneExp > 0) {
    urgent += doneExp;
    reasons.push(`${doneExp} Underground expedition done`);
  }

  for (const [slot, b] of Object.entries(save.buffs || {})) {
    if (!b || !b.until) continue;
    const diff = b.until - now;
    if (diff > 0 && diff <= 15 * 60 * 1000) {
      urgent++;
      reasons.push(`${slot} buff < 15m`);
    } else if (diff <= 0 && diff >= -2 * 60 * 60 * 1000) {
      urgent++;
      reasons.push(`${slot} buff expired`);
    }
  }

  const caught = new Set((save.roam?.caught || []).map(Number));
  const dex = save.dex || {};
  for (const [idStr, rm] of Object.entries(save.roam?.at || {})) {
    if (!rm || caught.has(Number(idStr)) || dex[idStr]) continue;
    const left = (rm.until || 0) - now;
    if (left > 0 && left <= 3 * 60 * 1000) {
      urgent++;
      reasons.push(`Roamer #${idStr} moves in <3m`);
    } else if (left > 0) {
      info++;
      reasons.push(`Roamer #${idStr} active`);
    }
  }

  return { urgent, info, reasons };
}

async function checkLiveMegaRaids(save, now) {
  const slot = Math.floor(now / 3600000);
  const gMap = save.mega?.g || {};
  const sMap = save.mega?.s || {};
  for (const mc of MEGA_CHAPTER_RAIDS) {
    const g = Array.isArray(gMap[mc.key]) ? gMap[mc.key] : [0, 0];
    const s = Array.isArray(sMap[mc.key]) ? sMap[mc.key] : [0, 0];
    const missingNormal = (g[0] + g[1]) === 0;
    const missingShiny = (s[0] + s[1]) === 0;
    if (!missingNormal && !missingShiny) continue;
    if (isMegaChapterActive(mc.key, slot)) {
      await sendDesktopNotif({
        key: `mraid:${mc.key}:${slot}`,
        category: 'megaRaid',
        title: `💎 ${mc.name} Raid is LIVE!`,
        message: `${mc.where} · Active for this hour${missingNormal ? '' : ' (✨ Shiny stone)'}.`
      });
    }
  }
}

async function pollBadge() {
  const { badgeAlerts = true } = await chrome.storage.local.get({ badgeAlerts: true });
  if (!badgeAlerts) {
    await chrome.action.setBadgeText({ text: '' });
    await chrome.action.setTitle({ title: "Poke'Catch Tracker (alerts off)" });
    return;
  }

  const tabs = await chrome.tabs.query({ url: 'https://pokecatch-online.app/*' });
  if (!tabs.length) {
    await chrome.action.setBadgeText({ text: '' });
    return;
  }

  const tab = tabs.find(t => t.active) || tabs[0];
  chrome.tabs.sendMessage(tab.id, { type: 'POKECATCH_GET_SAVE' }, async resp => {
    if (chrome.runtime.lastError || !resp?.ok || !resp.save) {
      await chrome.action.setBadgeText({ text: '' });
      return;
    }
    const now = resp.now || Date.now();
    checkLiveMegaRaids(resp.save, now);

    const { urgent, info, reasons } = computeAlerts(resp.save, now);
    if (urgent > 0) {
      await chrome.action.setBadgeBackgroundColor({ color: '#f85149' });
      await chrome.action.setBadgeText({ text: String(urgent) });
      await chrome.action.setTitle({ title: `Poke'Catch Alerts: ${reasons.join(' · ')}` });
    } else if (info > 0) {
      await chrome.action.setBadgeBackgroundColor({ color: '#3fb950' });
      await chrome.action.setBadgeText({ text: String(info) });
      await chrome.action.setTitle({ title: `Poke'Catch Active: ${reasons.join(' · ')}` });
    } else {
      await chrome.action.setBadgeText({ text: '' });
      await chrome.action.setTitle({ title: "Poke'Catch Tracker" });
    }
  });
}

async function injectIntoOpenTabs() {
  try {
    const tabs = await chrome.tabs.query({ url: 'https://pokecatch-online.app/*' });
    for (const tab of tabs) {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] }).catch(() => {});
    }
  } catch (_) {}
}

chrome.notifications?.onClicked.addListener(async notifId => {
  try {
    chrome.notifications.clear(notifId);
    const tabs = await chrome.tabs.query({ url: 'https://pokecatch-online.app/*' });
    if (tabs.length) {
      const tab = tabs[0];
      await chrome.windows.update(tab.windowId, { focused: true });
      await chrome.tabs.update(tab.id, { active: true });
    }
  } catch (_) {}
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
  injectIntoOpenTabs().then(pollBadge);
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
  injectIntoOpenTabs().then(pollBadge);
});

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === ALARM_NAME) pollBadge();
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'POKECATCH_POLL_BADGE') {
    pollBadge().then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg?.type === 'POKECATCH_NOTIFY') {
    sendDesktopNotif(msg).then(res => sendResponse(res));
    return true;
  }
});
