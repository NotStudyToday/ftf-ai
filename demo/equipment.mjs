const componentIds = [
  "BFSword", "ChainVest", "GiantsBelt", "NeedlesslyLargeRod",
  "NegatronCloak", "RecurveBow", "SparringGloves", "TearOfTheGoddess"
].map(name => "DA_Component_" + name);

// Lower triangle in componentIds order. Equipment IDs match the local S19 data.
const recipeRows = [
  ["Deathblade"],
  ["EdgeOfNight", "BrambleVest"],
  ["SteraksGage", "SunfireCape", "WarmogsArmor"],
  ["HextechGunblade", "Crownguard", "Morellonomicon", "RabadonsDeathcap"],
  ["Bloodthirster", "GargoyleStoneplate", "Evenshroud", "IonicSpark", "DragonsClaw"],
  ["GiantSlayer", "TitansResolve", "NashorsTooth", "GuinsoosRageblade", "KrakensFury", "RedBuff"],
  ["InfinityEdge", "SteadfastHeart", "StrikersFlail", "JeweledGauntlet", "Quicksilver", "LastWhisper", "ThiefsGloves"],
  ["SpearOfShojin", "ProtectorsVow", "SpiritVisage", "ArchangelsStaff", "AdaptiveHelm", "VoidStaff", "HandOfJustice", "BlueBuff"]
];

export function itemRecipe(first, second) {
  const a = componentIds.indexOf(first);
  const b = componentIds.indexOf(second);
  return a < 0 || b < 0 ? null : "DA_" + recipeRows[Math.max(a, b)][Math.min(a, b)];
}

const thief = "DA_ThiefsGloves";

export function equipItems(equipped, incoming) {
  if (equipped.includes(thief)) return null;
  const match = equipped.findIndex(existing => itemRecipe(existing, incoming));
  if (match !== -1) {
    const finished = itemRecipe(equipped[match], incoming);
    if (finished === thief && equipped.length !== 1) return null;
    return equipped.map((id, index) => index === match ? finished : id);
  }
  if (equipped.length >= 3 || (incoming === thief && equipped.length > 0)) return null;
  return [...equipped, incoming];
}
// Relative attack, spell, and durability coefficients for the demo combat model.
const componentEffects = [
  [0.10, 0, 0], [0, 0, 0.10], [0, 0, 0.12], [0, 0.11, 0],
  [0, 0, 0.10], [0.10, 0.03, 0], [0.06, 0.06, 0], [0, 0.11, 0]
];
const itemEffects = new Map(componentIds.map((id, index) => [id, componentEffects[index]]));
recipeRows.forEach((row, high) => row.forEach((name, low) => {
  itemEffects.set("DA_" + name, componentEffects[high].map((value, i) =>
    (value + componentEffects[low][i]) * 1.25));
}));
for (const [name, effect] of Object.entries({
  Bloodthirster: [0.14, 0.05, 0.19], HextechGunblade: [0.09, 0.16, 0.11],
  IonicSpark: [0, 0.15, 0.19], SunfireCape: [0.09, 0, 0.22],
  ArchangelsStaff: [0, 0.32, 0.02], GuinsoosRageblade: [0.30, 0.06, 0],
  ThiefsGloves: [0.17, 0.17, 0.16]
})) itemEffects.set("DA_" + name, effect);

export const equipmentWeights = {
  effects: Object.fromEntries(itemEffects),
  attack: {frontliner: 0.65, caster: 0.75, other: 1.15},
  spell: {caster: 1.15, other: 0.68},
  durability: {frontliner: 1.18, other: 0.68}
};

export function equipmentBonuses(items, frontliner, caster, weights) {
  let attack = 0;
  let spell = 0;
  let durability = 0;
  for (const id of items ?? []) {
    const effect = equipmentWeights.effects[id];
    if (!effect) continue;
    const weight = weights?.[id] ?? 1;
    attack += effect[0] * weight * (frontliner ? equipmentWeights.attack.frontliner : caster ? equipmentWeights.attack.caster : equipmentWeights.attack.other);
    spell += effect[1] * weight * (caster ? equipmentWeights.spell.caster : equipmentWeights.spell.other);
    durability += effect[2] * weight * (frontliner ? equipmentWeights.durability.frontliner : equipmentWeights.durability.other);
  }
  return {attack, spell, durability};
}
