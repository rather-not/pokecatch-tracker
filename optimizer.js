// Read-only Boss Team Optimizer for Poke'Catch Completion Tracker v2.3.0.
// Fixes 4 flaws in the game's built-in Optimize:
// 1. Removes the Burn-vs-Paralysis penalty that kicks Electric-types off teams when Ho-Oh is present.
// 2. Uses actual Mega Chapter boss power/hp multipliers and Rage-aware DPS weighting.
// 3. Respects per-Pokemon banned moves (mon.ban) without cross-duplicate cache collisions.
// 4. Advises which weak/resisted unbanned moves to ban on each recommended attacker.

const BOSS_PRESETS = [
  // 8 Legendary Mega Raids (weekly Tuesday rotation, exact power & hp knobs from a.LegendZones)
  { id: 71501, group: 'Legendary Mega Raid', name: 'Mega Mewtwo X', zoneKey: 'zone:71501', power: 0.95, hp: 3.6, weather: null },
  { id: 71502, group: 'Legendary Mega Raid', name: 'Mega Mewtwo Y', zoneKey: 'zone:71502', power: 0.75, hp: 4.5, weather: null },
  { id: 73801, group: 'Legendary Mega Raid', name: 'Mega Latias', zoneKey: 'zone:73801', power: 0.83, hp: 4.5, weather: 'breeze' },
  { id: 73811, group: 'Legendary Mega Raid', name: 'Mega Latios', zoneKey: 'zone:73811', power: 0.87, hp: 4.5, weather: 'breeze' },
  { id: 73821, group: 'Legendary Mega Raid', name: 'Primal Kyogre', zoneKey: 'zone:73821', power: 0.71, hp: 4.5, weather: 'storm' },
  { id: 73831, group: 'Legendary Mega Raid', name: 'Primal Groudon', zoneKey: 'zone:73831', power: 0.79, hp: 4.5, weather: 'sun' },
  { id: 73841, group: 'Legendary Mega Raid', name: 'Mega Rayquaza', zoneKey: 'zone:73841', power: 0.68, hp: 4.5, weather: 'gale' },
  { id: 77191, group: 'Legendary Mega Raid', name: 'Mega Diancie', zoneKey: 'zone:77191', power: 1.68, hp: 6.0, weather: null },
  // 10 Mega Chapter Raids (with exact power & hp knobs from app.js)
  { id: 70181, group: 'Mega Chapter', name: 'Mega Pidgeot', zoneKey: 'zone:9070181', power: 1.138, hp: 7.56, weather: 'gale' },
  { id: 70801, group: 'Mega Chapter', name: 'Mega Slowbro', zoneKey: 'zone:9070801', power: 0.60, hp: 7.20, weather: 'rain' },
  { id: 71301, group: 'Mega Chapter', name: 'Mega Gyarados', zoneKey: 'zone:9071301', power: 0.419, hp: 5.07, weather: 'storm' },
  { id: 73101, group: 'Mega Chapter', name: 'Mega Manectric', zoneKey: 'zone:9073101', power: 2.15, hp: 7.27, weather: 'storm' },
  { id: 73341, group: 'Mega Chapter', name: 'Mega Altaria', zoneKey: 'zone:9073341', power: 0.82, hp: 5.20, weather: 'gale' },
  { id: 73591, group: 'Mega Chapter', name: 'Mega Absol', zoneKey: 'zone:9073591', power: 0.575, hp: 10.35, weather: 'storm' },
  { id: 73621, group: 'Mega Chapter', name: 'Mega Glalie', zoneKey: 'zone:9073621', power: 0.635, hp: 10.21, weather: 'snow' },
  { id: 73191, group: 'Mega Chapter', name: 'Mega Sharpedo', zoneKey: 'zone:9073191', power: 0.43, hp: 12.19, weather: 'rain' },
  { id: 74601, group: 'Mega Chapter', name: 'Mega Abomasnow', zoneKey: 'zone:9074601', power: 0.50, hp: 14.68, weather: 'blizzard' },
  { id: 74481, group: 'Mega Chapter', name: 'Mega Lucario', zoneKey: 'zone:9074481', power: 0.42, hp: 10.0, weather: null },
  // All Legendary Zones (with exact power & hp knobs from a.LegendZones)
  { id: 144, group: 'Kanto', name: 'Articuno', zoneKey: 'zone:144', power: 0.343, hp: 9.11, weather: null },
  { id: 145, group: 'Kanto', name: 'Zapdos', zoneKey: 'zone:145', power: 0.350, hp: 6.32, weather: null },
  { id: 146, group: 'Kanto', name: 'Moltres', zoneKey: 'zone:146', power: 0.268, hp: 11.84, weather: null },
  { id: 150, group: 'Kanto', name: 'Mewtwo', zoneKey: 'zone:150', power: 0.324, hp: 5.29, weather: null },
  { id: 151, group: 'Kanto', name: 'Mew', zoneKey: 'zone:151', power: 0.509, hp: 4.59, weather: null },
  { id: 249, group: 'Johto', name: 'Lugia', zoneKey: 'zone:249', power: 0.494, hp: 4.33, weather: null },
  { id: 250, group: 'Johto', name: 'Ho-Oh', zoneKey: 'zone:250', power: 0.409, hp: 10.89, weather: null },
  { id: 251, group: 'Johto', name: 'Celebi', zoneKey: 'zone:251', power: 0.520, hp: 6.76, weather: null },
  { id: 377, group: 'Hoenn', name: 'Regirock', zoneKey: 'zone:377', power: 0.784, hp: 5.07, weather: null },
  { id: 378, group: 'Hoenn', name: 'Regice', zoneKey: 'zone:378', power: 0.530, hp: 7.79, weather: null },
  { id: 379, group: 'Hoenn', name: 'Registeel', zoneKey: 'zone:379', power: 0.700, hp: 5.59, weather: null },
  { id: 382, group: 'Hoenn', name: 'Kyogre', zoneKey: 'zone:382', power: 0.380, hp: 5.70, weather: 'rain' },
  { id: 383, group: 'Hoenn', name: 'Groudon', zoneKey: 'zone:383', power: 0.400, hp: 6.81, weather: 'sun' },
  { id: 384, group: 'Hoenn', name: 'Rayquaza', zoneKey: 'zone:384', power: 0.288, hp: 8.44, weather: null },
  { id: 385, group: 'Hoenn', name: 'Jirachi', zoneKey: 'zone:385', power: 0.490, hp: 6.86, weather: null },
  { id: 386, group: 'Hoenn', name: 'Deoxys', zoneKey: 'zone:386', power: 0.549, hp: 14.43, weather: null },
  { id: 480, group: 'Sinnoh', name: 'Uxie', zoneKey: 'zone:480', power: 1.094, hp: 4.54, weather: null },
  { id: 482, group: 'Sinnoh', name: 'Azelf', zoneKey: 'zone:482', power: 0.555, hp: 8.36, weather: null },
  { id: 483, group: 'Sinnoh', name: 'Dialga', zoneKey: 'zone:483', power: 0.239, hp: 4.92, weather: null },
  { id: 484, group: 'Sinnoh', name: 'Palkia', zoneKey: 'zone:484', power: 0.218, hp: 4.72, weather: null },
  { id: 485, group: 'Sinnoh', name: 'Heatran', zoneKey: 'zone:485', power: 0.517, hp: 6.93, weather: null },
  { id: 486, group: 'Sinnoh', name: 'Regigigas', zoneKey: 'zone:486', power: 0.262, hp: 6.81, weather: null },
  { id: 487, group: 'Sinnoh', name: 'Giratina', zoneKey: 'zone:487', power: 0.520, hp: 3.03, weather: null },
  { id: 48701, group: 'Sinnoh', name: 'Giratina (Origin)', zoneKey: 'zone:48701', power: 0.380, hp: 4.06, weather: null },
  { id: 488, group: 'Sinnoh', name: 'Cresselia', zoneKey: 'zone:488', power: 0.690, hp: 4.41, weather: null },
  { id: 491, group: 'Sinnoh', name: 'Darkrai', zoneKey: 'zone:491', power: 0.770, hp: 8.68, weather: null },
  { id: 492, group: 'Sinnoh', name: 'Shaymin', zoneKey: 'zone:492', power: 1.483, hp: 6.35, weather: null },
  { id: 49201, group: 'Sinnoh', name: 'Shaymin (Sky)', zoneKey: 'zone:49201', power: 0.826, hp: 9.11, weather: null },
  { id: 493, group: 'Sinnoh', name: 'Arceus', zoneKey: 'zone:493', power: 0.800, hp: 3.90, weather: null },
  { id: 494, group: 'Unova', name: 'Victini', zoneKey: 'zone:494', power: 0.710, hp: 4.50, weather: null },
  { id: 638, group: 'Unova', name: 'Cobalion', zoneKey: 'zone:638', power: 0.510, hp: 6.72, weather: null },
  { id: 639, group: 'Unova', name: 'Terrakion', zoneKey: 'zone:639', power: 0.430, hp: 8.19, weather: null },
  { id: 640, group: 'Unova', name: 'Virizion', zoneKey: 'zone:640', power: 0.810, hp: 12.81, weather: null },
  { id: 64101, group: 'Unova', name: 'Tornadus (Therian)', zoneKey: 'zone:64101', power: 0.590, hp: 7.70, weather: null },
  { id: 64201, group: 'Unova', name: 'Thundurus (Therian)', zoneKey: 'zone:64201', power: 0.360, hp: 9.22, weather: null },
  { id: 643, group: 'Unova', name: 'Reshiram', zoneKey: 'zone:643', power: 0.245, hp: 5.89, weather: null },
  { id: 644, group: 'Unova', name: 'Zekrom', zoneKey: 'zone:644', power: 0.282, hp: 5.18, weather: null },
  { id: 645, group: 'Unova', name: 'Landorus', zoneKey: 'zone:645', power: 0.350, hp: 9.87, weather: null },
  { id: 64501, group: 'Unova', name: 'Landorus (Therian)', zoneKey: 'zone:64501', power: 0.269, hp: 10.73, weather: null },
  { id: 646, group: 'Unova', name: 'Kyurem', zoneKey: 'zone:646', power: 0.440, hp: 4.95, weather: null },
  { id: 64601, group: 'Unova', name: 'Kyurem (Black)', zoneKey: 'zone:64601', power: 0.400, hp: 4.39, weather: 'snow' },
  { id: 64602, group: 'Unova', name: 'Kyurem (White)', zoneKey: 'zone:64602', power: 0.218, hp: 6.12, weather: 'snow' },
  { id: 647, group: 'Unova', name: 'Keldeo', zoneKey: 'zone:647', power: 0.690, hp: 6.78, weather: null },
  { id: 648, group: 'Unova', name: 'Meloetta', zoneKey: 'zone:648', power: 0.470, hp: 5.15, weather: null },
  { id: 64801, group: 'Unova', name: 'Meloetta (Pirouette)', zoneKey: 'zone:64801', power: 0.690, hp: 6.69, weather: null },
  { id: 649, group: 'Unova', name: 'Genesect', zoneKey: 'zone:649', power: 0.450, hp: 16.59, weather: null },
  { id: 716, group: 'Kalos', name: 'Xerneas', zoneKey: 'zone:716', power: 0.630, hp: 6.05, weather: null },
  { id: 717, group: 'Kalos', name: 'Yveltal', zoneKey: 'zone:717', power: 0.505, hp: 6.01, weather: null },
  { id: 718, group: 'Kalos', name: 'Zygarde', zoneKey: 'zone:718', power: 0.582, hp: 10.31, weather: null },
  { id: 719, group: 'Kalos', name: 'Diancie', zoneKey: 'zone:719', power: 0.866, hp: 10.55, weather: null },
  { id: 720, group: 'Kalos', name: 'Hoopa', zoneKey: 'zone:720', power: 1.259, hp: 20.84, weather: null },
  { id: 72001, group: 'Kalos', name: 'Hoopa (Unbound)', zoneKey: 'zone:72001', power: 0.256, hp: 18.41, weather: null },
  { id: 721, group: 'Kalos', name: 'Volcanion', zoneKey: 'zone:721', power: 0.332, hp: 6.72, weather: null },
  // All 8 Roaming Legendaries (ROAM_POWER: 0.6, ROAM_HP: 4.0 + signature weather)
  { id: 243, group: 'Roamers', name: 'Raikou', zoneKey: 'zone:243', power: 0.6, hp: 4.0, weather: 'storm' },
  { id: 244, group: 'Roamers', name: 'Entei', zoneKey: 'zone:244', power: 0.6, hp: 4.0, weather: 'sun' },
  { id: 245, group: 'Roamers', name: 'Suicune', zoneKey: 'zone:245', power: 0.6, hp: 4.0, weather: 'rain' },
  { id: 380, group: 'Roamers', name: 'Latias', zoneKey: 'zone:380', power: 0.6, hp: 4.0, weather: 'breeze' },
  { id: 381, group: 'Roamers', name: 'Latios', zoneKey: 'zone:381', power: 0.6, hp: 4.0, weather: 'breeze' },
  { id: 481, group: 'Roamers', name: 'Mesprit', zoneKey: 'zone:481', power: 0.6, hp: 4.0, weather: null },
  { id: 641, group: 'Roamers', name: 'Tornadus', zoneKey: 'zone:641', power: 0.6, hp: 4.0, weather: 'gale' },
  { id: 642, group: 'Roamers', name: 'Thundurus', zoneKey: 'zone:642', power: 0.6, hp: 4.0, weather: 'storm' }
];

const WEATHER_DMG = {
  rain: { water: 1.1, fire: 0.9 },
  storm: { water: 1.1, electric: 1.1, fire: 0.9 },
  sun: { fire: 1.1, water: 0.9 },
  fog: { ghost: 1.1 }
};

const MOVE_BLACKLIST = new Set([
  'self-destruct', 'explosion', 'dream-eater', 'fissure', 'guillotine',
  'horn-drill', 'counter', 'snore', 'last-resort', 'focus-punch',
  'fake-out', 'belch', 'synchronoise', 'upper-hand'
]);

const MOVE_POWER_OVERRIDES = {
  'seismic-toss': 60, 'night-shade': 60, 'dragon-rage': 60, 'sonic-boom': 40,
  'psywave': 50, 'super-fang': 60, 'bide': 0, 'magnitude': 70, 'flail': 40,
  'reversal': 40, 'present': 40, 'hidden-power': 60, 'beat-up': 30,
  'heavy-slam': 80, 'crush-grip': 100, 'low-kick': 60, 'grass-knot': 60,
  'gyro-ball': 60, 'electro-ball': 60, 'fling': 40, 'roar-of-time': 100,
  'prismatic-laser': 100, 'eternabeam': 100, 'meteor-assault': 100,
  'rock-wrecker': 100, 'blast-burn': 100, 'hydro-cannon': 100,
  'frenzy-plant': 100, 'hyper-beam': 90, 'giga-impact': 90, 'blue-flare': 140
};

const SIGNATURE_POWER = {
  'psystrike': 130, 'aeroblast': 150, 'sacred-fire': 160, 'origin-pulse': 160,
  'roar-of-time': 140, 'spacial-rend': 140, 'magma-storm': 140,
  'mist-ball': 130, 'luster-purge': 130, 'secret-sword': 130, 'sacred-sword': 130
};

const MULTI_HIT = {
  'double-kick': 2, 'bonemerang': 2, 'twineedle': 2, 'double-hit': 2,
  'dual-chop': 2, 'gear-grind': 2, 'twin-beam': 2, 'double-iron-bash': 2,
  'dragon-darts': 2, 'dual-wingbeat': 2, 'surging-strikes': 3, 'triple-dive': 3,
  'triple-kick': [10, 20, 30], 'triple-axel': [20, 40, 60],
  'fury-attack': '2-5', 'fury-swipes': '2-5', 'pin-missile': '2-5',
  'bullet-seed': '2-5', 'icicle-spear': '2-5', 'rock-blast': '2-5',
  'arm-thrust': '2-5', 'bone-rush': '2-5', 'double-slap': '2-5',
  'comet-punch': '2-5', 'spike-cannon': '2-5', 'barrage': '2-5',
  'tail-slap': '2-5', 'water-shuriken': '2-5', 'scale-shot': '2-5'
};

const MULTI_HIT_AVG = 0.35 * 2 + 0.35 * 3 + 0.15 * 4 + 0.15 * 5; // 3.1

function effectiveMovePower(bd, mk) {
  if (mk in SIGNATURE_POWER) return SIGNATURE_POWER[mk];
  if (mk in MOVE_POWER_OVERRIDES) return MOVE_POWER_OVERRIDES[mk];
  const base = bd.moves[mk]?.[1] || 0;
  const mh = MULTI_HIT[mk];
  if (mh == null) return base;
  if (Array.isArray(mh)) return mh.reduce((a, b) => a + b, 0);
  if (mh === '2-5') return base * MULTI_HIT_AVG;
  return base * mh;
}

function effectiveMoveAcc(bd, mk, effPow) {
  if (effPow <= 0) return bd.moves[mk]?.[2] || 100;
  // Game's ACC_CURVE: [40, 150, 80]
  return 100 - 20 * Math.min(1, Math.max(0, effPow - 40) / 110);
}

function typeEff(typeChart, moveType, defTypes) {
  const row = typeChart[moveType] || {};
  let mult = 1;
  for (const dt of defTypes || []) {
    if (dt in row) mult *= row[dt];
  }
  return mult;
}

function buildLearnAllCache(gd, bd) {
  const prevo = {};
  for (const [fromStr, list] of Object.entries(gd.evolutions || {})) {
    const fromId = Number(fromStr);
    for (const ev of list || []) {
      if (!prevo[ev.to]) prevo[ev.to] = fromId;
    }
  }
  const cache = {};
  function getLearnAll(id) {
    if (cache[id]) return cache[id];
    const entry = bd.dex[String(id)];
    if (!entry) return (cache[id] = []);
    if (entry.ownLearn) {
      return (cache[id] = (entry.l || []).map(([lv, mk]) => [lv, mk]));
    }
    const map = new Map();
    const baseId = entry.base || id;
    const chain = [];
    let cur = baseId;
    const seen = new Set();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      chain.unshift(cur);
      cur = prevo[cur];
    }
    for (const cid of chain) {
      for (const [lv, mk] of (bd.dex[String(cid)]?.l || [])) {
        if (!map.has(mk) || lv < map.get(mk)) map.set(mk, lv);
      }
    }
    if (entry.base) {
      for (const [lv, mk] of (entry.l || [])) {
        if (!map.has(mk) || lv < map.get(mk)) map.set(mk, lv);
      }
    }
    const list = [...map.entries()].map(([mk, lv]) => [lv, mk]);
    return (cache[id] = list);
  }
  return getLearnAll;
}

function calcStats(dexEntry, level, shiny, rank, powerMult = 1) {
  const mult = (shiny ? 1.1 : 1) * (1.15 ** (rank || 0)) * powerMult;
  const [hp, atk, def, spa, spd, spe] = dexEntry.s;
  const maxHp = Math.floor((2 * hp * level) / 100 + level + 10) * (shiny ? 1.1 : 1) * (1.15 ** (rank || 0));
  const stat = b => Math.floor(((2 * b * level) / 100 + 5) * mult);
  return { hp: maxHp, atk: stat(atk), def: stat(def), spa: stat(spa), spd: stat(spd), spe: stat(spe) };
}

function prettyMove(mk) {
  return mk.split('-').map(p => p[0].toUpperCase() + p.slice(1)).join(' ');
}

const LEGEND_IDS = new Set([
  144, 145, 146, 150, 151,
  243, 244, 245, 249, 250, 251,
  377, 378, 379, 380, 381, 382, 383, 384, 385, 386,
  480, 481, 482, 483, 484, 485, 486, 487, 488, 489, 490, 491, 492, 493, 494,
  638, 639, 640, 641, 642, 643, 644, 645, 646, 647, 648, 649,
  716, 717, 718, 719, 720, 721
]);

const SINGLE_BEING_BASES = new Set([
  386, // Deoxys
  479, // Rotom
  487, // Giratina
  492, // Shaymin
  493, // Arceus
  641, // Tornadus
  642, // Thundurus
  645, // Landorus
  646, // Kyurem
  648, // Meloetta
  649, // Genesect
  720  // Hoopa
]);

// Game rule a.CONFIG.TEAM_APART: fused forms cannot team with their fusion partner
const TEAM_APART = [
  [643, [64602]], // Reshiram <-> Kyurem-White
  [644, [64601]]  // Zekrom <-> Kyurem-Black
];

function isMegaDex(d) {
  return !!(d && (d.mega || /-mega(?:-|$)|-primal$/.test(d.slug || '')));
}

function isTeamApart(idA, idB) {
  return TEAM_APART.some(([a, list]) => (idA === a && list.includes(idB)) || (idB === a && list.includes(idA)));
}

// Mirrors game's beingOf (Normal) and speciesOf (Elite) uniqueness keys exactly
function teamUniquenessKey(m, enforceEliteTeamRules) {
  if (m.isMega) return 'mega';
  if (SINGLE_BEING_BASES.has(m.baseId)) return `single:${m.baseId}`;
  if (enforceEliteTeamRules) return `sp:${m.id}`;
  return `${m.shiny ? 'shiny' : 'mon'}:${m.id}`;
}

const ELITE_ROMAN = ['', 'I', 'II', 'III', 'IV', 'V'];

function optimizeForBoss(gd, bd, save, bossPreset, mode = 'balanced', eliteTier = 0) {
  const getLearnAll = buildLearnAllCache(gd, bd);
  const bossDex = bd.dex[String(bossPreset.id)];
  if (!bossDex) return { error: `Boss #${bossPreset.id} not found in battle data.` };

  const names = gd.pokemon || {};
  const monName = id => {
    const bp = BOSS_PRESETS.find(b => b.id === Number(id));
    if (bp) return bp.name;
    if (typeof window !== 'undefined' && window.PokeCatchEngine?.formatPokemonName) {
      return window.PokeCatchEngine.formatPokemonName(gd, id, bd);
    }
    if (names[String(id)]) return names[String(id)];
    const d = bd.dex[String(id)];
    if (d?.base && names[String(d.base)]) {
      if (isMegaDex(d)) {
        if (/-primal$/.test(d.slug || '')) return `Primal ${names[String(d.base)]}`;
        if (/-mega-x$/.test(d.slug || '')) return `Mega ${names[String(d.base)]} X`;
        if (/-mega-y$/.test(d.slug || '')) return `Mega ${names[String(d.base)]} Y`;
        return `Mega ${names[String(d.base)]}`;
      }
      const suffix = d.slug ? d.slug.split('-').slice(1).map(s => s[0].toUpperCase() + s.slice(1)).join(' ') : 'Alt';
      return `${names[String(d.base)]} (${suffix})`;
    }
    return `#${id}`;
  };

  const cap = 100;
  const tier = Math.max(0, Math.min(5, Number(eliteTier) || 0));
  const effPower = tier > 0 ? Math.max(bossPreset.power || 0.5, 1.0) : (bossPreset.power || 0.5);
  const effHp = tier > 0 ? Math.max(bossPreset.hp || 3.0, 6.0) : (bossPreset.hp || 3.0);
  const bossStats = calcStats(bossDex, cap, false, tier, effPower);
  const bossDefStats = calcStats(bossDex, cap, false, tier, 1);
  const bossMoves = getLearnAll(bossPreset.id)
    .filter(([lv, mk]) => lv <= cap && !MOVE_BLACKLIST.has(mk))
    .map(([, mk]) => ({ key: mk, m: bd.moves[mk], pow: effectiveMovePower(bd, mk) }))
    .filter(x => x.m && x.pow > 0);

  const wDmg = WEATHER_DMG[bossPreset.weather] || {};

  function evalMon(mon, overrideLevel = null, overrideRank = null) {
    const d = bd.dex[String(mon.id)];
    if (!d) return null;
    const lv = overrideLevel != null ? overrideLevel : Math.min(mon.level || 1, cap);
    const rank = overrideRank != null ? overrideRank : (mon.rank || 0);
    // Game rule Es(): in Elite Tiers, ranks above the tier only count at 10% (ELITE.OVER = 0.1)
    const effRank = (tier > 0 && rank > tier) ? (tier + (rank - tier) * 0.1) : rank;
    const shiny = !!mon.shiny;
    const st = calcStats(d, lv, shiny, effRank, 1);
    const banned = new Set(mon.ban || []);
    const allLearned = getLearnAll(mon.id).filter(([mlv, mk]) => mlv <= lv && !MOVE_BLACKLIST.has(mk));
    let activeLearned = allLearned.filter(([, mk]) => !banned.has(mk));
    if (!activeLearned.some(([, mk]) => effectiveMovePower(bd, mk) > 0)) activeLearned = allLearned;

    // Score every damaging move using game's exact overrides + ACC_CURVE
    const moveScores = [];
    for (const [, mk] of activeLearned) {
      const mv = bd.moves[mk];
      const mPow = effectiveMovePower(bd, mk);
      if (!mv || mPow <= 0) continue;
      const mType = mv[0];
      const mAcc = effectiveMoveAcc(bd, mk, mPow);
      const mCat = mv[3];
      const eff = typeEff(bd.typeChart, mType, bossDex.t);
      if (eff <= 0) continue;
      const stab = d.t.includes(mType) ? 1.5 : 1;
      const wMult = wDmg[mType] || 1;
      const isPhys = mCat === 0;
      const raw = ((2 * lv / 5 + 2) * mPow * (isPhys ? st.atk : st.spa) / Math.max(1, isPhys ? bossDefStats.def : bossDefStats.spd) / 50 + 2);
      const dmg = raw * (mAcc / 100) * stab * eff * wMult;
      moveScores.push({ key: mk, name: prettyMove(mk), type: mType, eff, dmg });
    }
    if (!moveScores.length) return null;
    moveScores.sort((a, b) => b.dmg - a.dmg);
    const bestMove = moveScores[0];
    // Weak moves worth banning (< 55% of best move DPS, if more than 1 move active)
    const toBan = moveScores.length > 1
      ? moveScores.filter(m => m.dmg < bestMove.dmg * 0.55).slice(-4).map(m => m.name)
      : [];

    // Boss incoming damage per turn against this mon (normal/6 + counter 0.3 + rage 6/8)
    let bossBestDmg = 1;
    let bossBestCat = bossDex.s[3] >= bossDex.s[1] ? 'Special' : 'Physical';
    let bossBestEff = 1;
    for (const bm of bossMoves) {
      const bType = bm.m[0];
      const bPow = bm.pow;
      const bAcc = effectiveMoveAcc(bd, bm.key, bPow);
      const bCat = bm.m[3];
      const eff = typeEff(bd.typeChart, bType, d.t);
      const stab = bossDex.t.includes(bType) ? 1.5 : 1;
      const wMult = wDmg[bType] || 1;
      const isPhys = bCat === 0;
      const raw = ((2 * cap / 5 + 2) * bPow * (isPhys ? bossStats.atk : bossStats.spa) / Math.max(1, isPhys ? st.def : st.spd) / 50 + 2);
      const dmg = raw * (bAcc / 100) * stab * eff * wMult;
      if (dmg > bossBestDmg) {
        bossBestDmg = dmg;
        bossBestCat = isPhys ? 'Physical' : 'Special';
        bossBestEff = eff;
      }
    }
    const incomingPerTurn = bossBestDmg * (1 / 6 + 0.3 + 6 / 8);
    const turnsSurvived = Math.min(30, st.hp / Math.max(1, incomingPerTurn));
    const totalDmg = bestMove.dmg * turnsSurvived;
    // Balanced = DPS * turnsSurvived (with mild penalty if dying in < 2.2t to avoid cascade wipes)
    // Tanky = DPS * turnsSurvived^1.35 (prioritizes staying alive & resisting boss hits)
    // Glass-Cannon DPS = DPS^1.3 * turnsSurvived^0.7 (speed-kill before Rage)
    const fragilePenalty = turnsSurvived < 2.2 ? (turnsSurvived / 2.2) : 1;
    const balancedScore = totalDmg * fragilePenalty;
    const tankyScore = bestMove.dmg * Math.pow(turnsSurvived, 1.35);
    const dpsScore = Math.pow(bestMove.dmg, 1.3) * Math.pow(turnsSurvived, 0.7);

    return {
      uid: mon.uid,
      id: mon.id,
      baseId: d.base || mon.id,
      isMega: isMegaDex(d),
      isSingle: SINGLE_BEING_BASES.has(d.base || mon.id),
      isLegend: LEGEND_IDS.has(d.base || mon.id),
      name: monName(mon.id),
      types: d.t,
      level: lv,
      shiny,
      rank,
      banCount: banned.size,
      bestMove,
      toBan,
      defStat: bossBestCat === 'Physical' ? st.def : st.spd,
      defStatLabel: bossBestCat === 'Physical' ? 'Def' : 'SpD',
      bossEffOnMe: bossBestEff,
      incomingDmg: Math.round(incomingPerTurn),
      maxHp: Math.round(st.hp),
      dps: Math.round(bestMove.dmg),
      turns: +turnsSurvived.toFixed(1),
      totalDmg: Math.round(totalDmg),
      score: mode === 'tanky' ? tankyScore : (mode === 'dps' ? dpsScore : balancedScore)
    };
  }

  // Evaluate all owned mons (keep best instance per unique species/mega)
  const allScored = [];
  for (const mon of (save.mons || [])) {
    const res = evalMon(mon);
    if (res) allScored.push(res);
  }
  allScored.sort((a, b) => b.score - a.score);

  const picked = [];
  const usedKeys = new Set();
  let legendCount = 0;
  const isLegMegaRaid = bossPreset.group === 'Legendary Mega Raid';
  const enforceEliteTeamRules = tier > 0 || isLegMegaRaid;
  const maxLegends = enforceEliteTeamRules ? 1 : Infinity;
  for (const m of allScored) {
    const key = teamUniquenessKey(m, enforceEliteTeamRules);
    if (usedKeys.has(key)) continue;
    if (picked.some(p => isTeamApart(m.id, p.id))) continue;
    if (m.isLegend && legendCount >= maxLegends) continue;
    usedKeys.add(key);
    if (m.isLegend) legendCount++;
    picked.push(m);
    if (picked.length >= 6) break;
  }

  // Evaluate current saved team for this boss (if any)
  const savedUids = bossPreset.zoneKey ? (save.eventTeams?.[bossPreset.zoneKey] || []) : [];
  const byUid = new Map((save.mons || []).map(m => [m.uid, m]));
  const currentTeam = savedUids.map(uid => byUid.get(uid)).filter(Boolean).map(m => evalMon(m)).filter(Boolean);

  const optDps = picked.reduce((a, b) => a + b.dps, 0);
  const curDps = currentTeam.reduce((a, b) => a + b.dps, 0);
  const optTotal = picked.reduce((a, b) => a + b.totalDmg, 0);
  const curTotal = currentTeam.reduce((a, b) => a + b.totalDmg, 0);

  // 1. Level-to-100 projections: owned mons with level < 100 that would beat #6 (or beat their own conflicting slot in Top 6)
  const sixthScore = picked.length >= 6 ? picked[5].score : 0;
  const pickedByUid = new Map(picked.map((m, idx) => [m.uid, { ...m, slot: idx + 1 }]));
  const pickedByKey = new Map(picked.map((m, idx) => [teamUniquenessKey(m, enforceEliteTeamRules), { ...m, slot: idx + 1 }]));
  const levelUpMap = new Map();
  for (const mon of (save.mons || [])) {
    if ((mon.level || 1) >= cap) continue;
    const curEv = evalMon(mon);
    const lv100Ev = evalMon(mon, cap, null);
    if (!curEv || !lv100Ev) continue;
    const inTop6 = pickedByUid.has(mon.uid);
    const conflict = !inTop6 ? pickedByKey.get(teamUniquenessKey(lv100Ev, enforceEliteTeamRules)) : null;
    const apartConflict = !inTop6 && picked.some(p => isTeamApart(lv100Ev.id, p.id) && lv100Ev.score <= p.score);
    if (apartConflict) continue;
    const threshold = conflict ? conflict.score : sixthScore;
    if (!inTop6 && lv100Ev.score <= threshold) continue;
    // Deduplicate by species ID (keep highest lv100 score)
    const prev = levelUpMap.get(mon.id);
    if (prev && prev.lv100Score >= lv100Ev.score) continue;
    const replaced = inTop6 ? curEv : (conflict || picked[5]);
    const teamDpsDelta = lv100Ev.dps - (replaced?.dps || 0);
    const teamTotalDelta = lv100Ev.totalDmg - (replaced?.totalDmg || 0);
    levelUpMap.set(mon.id, {
      uid: mon.uid,
      id: mon.id,
      name: lv100Ev.name,
      shiny: lv100Ev.shiny,
      rank: lv100Ev.rank,
      curLevel: mon.level || 1,
      inTop6,
      curSlot: inTop6 ? pickedByUid.get(mon.uid).slot : null,
      bestMove: lv100Ev.bestMove,
      curDps: curEv.dps,
      lv100Dps: lv100Ev.dps,
      lv100Total: lv100Ev.totalDmg,
      lv100Score: lv100Ev.score,
      teamDpsGainPct: optDps > 0 ? Math.round((teamDpsDelta / optDps) * 100) : 0,
      teamTotalGainPct: optTotal > 0 ? Math.round((teamTotalDelta / optTotal) * 100) : 0
    });
  }
  const levelUpSuggestions = [...levelUpMap.values()]
    .sort((a, b) => b.lv100Score - a.lv100Score)
    .slice(0, 5);

  // 2. Rank-Up ROI: for each mon in Top 6 with rank < 5, compute exact +1 Rank team DPS & Total Damage % gain
  const rankUpSuggestions = [];
  for (const m of picked) {
    if (m.rank >= 5) continue;
    const rawMon = byUid.get(m.uid);
    if (!rawMon) continue;
    const nextRankEv = evalMon(rawMon, null, m.rank + 1);
    if (!nextRankEv) continue;
    const dpsDelta = nextRankEv.dps - m.dps;
    const totalDelta = nextRankEv.totalDmg - m.totalDmg;
    rankUpSuggestions.push({
      uid: m.uid,
      id: m.id,
      name: m.name,
      shiny: m.shiny,
      fromRank: m.rank,
      toRank: m.rank + 1,
      dpsDelta,
      totalDelta,
      teamDpsGainPct: optDps > 0 ? +(dpsDelta / optDps * 100).toFixed(1) : 0,
      teamTotalGainPct: optTotal > 0 ? +(totalDelta / optTotal * 100).toFixed(1) : 0
    });
  }
  rankUpSuggestions.sort((a, b) => b.teamTotalGainPct - a.teamTotalGainPct);

  const bossPrimaryCat = bossDex.s[3] >= bossDex.s[1] ? 'Special' : 'Physical';
  const statusTip = bossPrimaryCat === 'Special'
    ? 'Boss is Special — Poison cuts boss SpA by 25% + 1/60 Max HP DoT/turn.'
    : 'Boss is Physical — Burn cuts boss Atk by 25% + 1/60 Max HP DoT/turn.';

  return {
    boss: {
      ...bossPreset,
      power: effPower,
      hp: effHp,
      eliteTier: tier,
      eliteLabel: tier > 0 ? `Elite Tier ${ELITE_ROMAN[tier]}` : 'Normal',
      types: bossDex.t,
      stats: bossDex.s,
      primaryCat: bossPrimaryCat,
      statusTip
    },
    mode,
    eliteTier: tier,
    recommended: picked,
    currentTeam,
    levelUpSuggestions,
    rankUpSuggestions,
    evalCustomTeam: uids => {
      const team = uids.map(u => byUid.get(u)).filter(Boolean).map(m => evalMon(m)).filter(Boolean);
      const tDps = team.reduce((a, b) => a + b.dps, 0);
      const tInc = team.length ? Math.round(team.reduce((a, b) => a + b.incomingDmg, 0) / team.length) : 0;
      const tTurns = team.length ? +(team.reduce((a, b) => a + b.turns, 0) / team.length).toFixed(1) : 0;
      const tTotal = team.reduce((a, b) => a + b.totalDmg, 0);
      const megas = team.filter(m => m.isMega).length;
      const legends = team.filter(m => m.isLegend).length;
      const seenKeys = new Set();
      let beingConflict = false;
      for (const m of team) {
        if (m.isMega) continue;
        const k = teamUniquenessKey(m, enforceEliteTeamRules);
        if (seenKeys.has(k)) beingConflict = true;
        seenKeys.add(k);
      }
      let apartConflict = false;
      for (let i = 0; i < team.length; i++) {
        for (let j = i + 1; j < team.length; j++) {
          if (isTeamApart(team[i].id, team[j].id)) apartConflict = true;
        }
      }
      return {
        team,
        dps: tDps,
        avgIncoming: tInc,
        avgTurns: tTurns,
        totalDmg: tTotal,
        megas,
        legends,
        enforceEliteTeamRules,
        beingConflict,
        apartConflict,
        dupSpecies: beingConflict,
        dpsDiffPct: optDps > 0 ? Math.round(((tDps - optDps) / optDps) * 100) : 0,
        totalDiffPct: optTotal > 0 ? Math.round(((tTotal - optTotal) / optTotal) * 100) : 0
      };
    },
    boxOptions: allScored.map(m => ({
      uid: m.uid,
      label: `${m.shiny ? '✨ ' : ''}${m.name} (Lv.${m.level}${m.rank ? ` R${m.rank}` : ''} · ${m.dps}/t · ~${m.turns}t)`
    })),
    comparison: currentTeam.length ? {
      optDps, curDps,
      dpsGainPct: curDps > 0 ? Math.round(((optDps - curDps) / curDps) * 100) : 0,
      optTotal, curTotal,
      totalGainPct: curTotal > 0 ? Math.round(((optTotal - curTotal) / curTotal) * 100) : 0
    } : null
  };
}

if (typeof window !== 'undefined') {
  window.PokeCatchOptimizer = { BOSS_PRESETS, optimizeForBoss };
}
