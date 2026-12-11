export const archive = "../communitydragon/s19/riot-ddragon-16.24.1/16.24.1/";
export const keyArt = "../communitydragon/s19/tft-client-19.1.0/tft/plugins/gamefeatures/ui_19/content/set19playflow/textures/t_keyart19_background.png";
export const bag = [0, 30, 25, 18, 10, 9];
export const xpNeeded = [0, 2, 2, 6, 10, 20, 36, 60, 68, 68];

export async function readStrengthWeights(baseURL = "") {
  const response = await fetch(baseURL + "/api/battle-weights", {cache: "no-store"});
  if (!response.ok) throw new Error("读取战斗权重失败（HTTP " + response.status + "）");
  return response.json();
}

export async function loadData(read) {
  const files = ["champion", "shop-drop-rates-data", "stage-round-data", "trait", "item"];
  const [champions, odds, rounds, traits, items, traitRules, stats] = await Promise.all([
    ...files.map(async name => (await read(archive + "data/zh_CN/tft-" + name + ".json")).data),
    read("./traits-s19.json"),
    read("./champion-stats-s19-19.1.json")
  ]);
  const traitsByChampion = Object.fromEntries(Object.keys(champions).map(id => [id, []]));
  for (const [id, rule] of Object.entries(traitRules)) {
    for (const member of rule.members) traitsByChampion[member].push(id);
  }
  return {
    patch: stats.patch,
    set: stats.set,
    riotDataDragon: stats.riotDataDragon,
    champions: Object.fromEntries(Object.entries(champions).map(([id, unit]) =>
      [id, {...unit,
        art: archive + "img/" + unit.image.group + "/" + unit.image.full,
        icon: archive + "img/" + unit.image.group + "/" + unit.image.icon,
        traits: traitsByChampion[id],
        stats: stats.champions[id].stars.map(row => Object.freeze(row))
      }])),
    traits: Object.fromEntries(Object.entries(traitRules).map(([id, rule]) => [id, {
      id, name: traits[id].name, icon: archive + "img/" + traits[id].image.group + "/" + traits[id].image.full,
      thresholds: rule.thresholds, countBy: rule.countBy
    }])),
    items: Object.fromEntries(Object.entries(items).map(([id, item]) => [id, {
      name: item.name, icon: archive + "img/" + item.image.group + "/" + item.image.full
    }])),
    components: Object.fromEntries(Object.entries(items)
      .filter(([id]) => id.startsWith("DA_Component_") && id !== "DA_Component_Spatula" && id !== "DA_Component_FryingPan")
      .map(([id, item]) => [id, {name: item.name, icon: archive + "img/" + item.image.group + "/" + item.image.full}])),
    odds: Object.fromEntries(odds.Shop.map(row => [row.level, row.dropRatesByTier.map(tier => tier.rate)])),
    rounds: Object.entries(rounds.Standard19.stages).flatMap(([stage, node]) =>
      Object.entries(node.rounds).map(([round, entry]) => ({
        stage: Number(stage), round: Number(round), name: entry.name,
        combat: ["DA_Round_Combat", "DA_Round_Augment"].includes(entry.name)
      }))).filter(round => round.name !== "DA_Round_Encounter")
  };
}

export function traitLevels(data, board) {
  const unique = new Map();
  for (const unit of board) unique.set(unit.id, Math.max(unit.stars, unique.get(unit.id) ?? 0));
  const counts = new Map();
  for (const [id, stars] of unique) {
    for (const trait of data.champions[id].traits) {
      counts.set(trait, (counts.get(trait) ?? 0) + (data.traits[trait].countBy === "stars" ? stars : 1));
    }
  }
  return [...counts].flatMap(([id, count]) => {
    const trait = data.traits[id];
    const level = trait.thresholds.findLastIndex(threshold => count >= threshold);
    return level < 0 ? [] : [{...trait, count, level}];
  });
}

export function activeTraits(data, board) {
  return traitLevels(data, board)
    .sort((a, b) => b.level - a.level || b.count - a.count || a.name.localeCompare(b.name, "zh-CN"));
}

export function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffled(items, rng) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
