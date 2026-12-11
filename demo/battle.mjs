import {equipmentBonuses, equipmentWeights} from "./equipment.mjs";
import {random, shuffled} from "./data.mjs";

export const battleConfig = {
  version: "s19-aggregate-v1",
  equipment: equipmentWeights,
  attributes: {
    rangeBonus: 0.025, spellCaster: 45, spellOther: 22, castCap: 2,
    manaBase: 10, startingManaDivisor: 5, manaAttackSpeed: 8, armorScale: 100,
    outputWeight: 0.55, outputScale: 10, healthWeight: 0.45, healthScale: 180,
    defaultPhysicalShare: 0.5
  },
  position: {
    pressureRowFalloff: 0.15, neighborPressure: 0.35, pressureScale: 20,
    frontBase: 0.05, frontPressure: 0.15, rearBase: 0.07, dangerBase: 0.04, dangerFront: 0.13
  },
  traits: {cap: 0.25, perTier: 0.045},
  randomness: {minMultiplier: 0.86, range: 0.28},
  damage: {minBase: 2, perStage: 2, minUnits: 1, survivingProxy: 0.35, differenceScale: 1}
};
const {attributes, position, traits, randomness, damage: damageWeights} = battleConfig;

export function combatant(data, unit) {
  const champion = data.champions[unit.id];
  const stats = champion.stats[unit.stars - 1];
  return {
    ...unit,
    cost: champion.cost,
    stats,
    baseHP: champion.stats[0].hp,
    strengthWeight: data.strengthWeights?.champions?.[unit.id] ?? 1,
    itemWeights: data.strengthWeights?.items,
    frontliner: champion.traits.includes("DA_Bodyguard19") || champion.traits.includes("DA_Juggernaut19"),
    caster: champion.traits.includes("DA_Arcanist19") || champion.traits.includes("DA_Prodigy19")
  };
}

function combatAttributes(unit) {
  const {hp, ad, attackSpeed, armor, magicResist, range, startingMana, mana} = unit.stats;
  const bonus = equipmentBonuses(unit.items, unit.frontliner, unit.caster, unit.itemWeights);
  const attacks = ad * attackSpeed * (1 + bonus.attack) * (1 + attributes.rangeBonus * Math.max(0, range - 1));
  // Mana supplies a casting-frequency proxy. The battle remains an aggregate estimate.
  const spell = mana > 0
    ? (unit.caster ? attributes.spellCaster : attributes.spellOther) * Math.min(attributes.castCap,
      (attributes.manaBase + startingMana / attributes.startingManaDivisor + attackSpeed * attributes.manaAttackSpeed) / mana)
      * (1 + bonus.spell) * Math.sqrt(hp / unit.baseHP)
    : 0;
  return {attacks, spell, hp: hp * (1 + bonus.durability), armor, magicResist};
}

function attributePower({attacks, spell, hp, armor, magicResist}, physicalShare) {
  const incoming = physicalShare / (1 + armor / attributes.armorScale) + (1 - physicalShare) / (1 + magicResist / attributes.armorScale);
  const effectiveHP = hp / incoming;
  return attributes.outputWeight * (attacks + spell) / attributes.outputScale
    + attributes.healthWeight * effectiveHP / attributes.healthScale;
}

export function equippedPower(unit) {
  return attributePower(combatAttributes(unit), attributes.defaultPhysicalShare) * (unit.strengthWeight ?? 1);
}

export function lanePressure(units) {
  const pressure = Array(7).fill(0);
  for (const unit of units) {
    if (!Number.isInteger(unit.slot)) continue;
    const mirror = 6 - (unit.slot % 7);
    pressure[mirror] += equippedPower(unit) * (1 - Math.floor(unit.slot / 7) * position.pressureRowFalloff);
  }
  return pressure.map((value, column) => Math.tanh((value
    + position.neighborPressure * ((pressure[column - 1] ?? 0) + (pressure[column + 1] ?? 0))) / position.pressureScale));
}

export function positionValue(frontliner, slot, pressure) {
  if (!Number.isInteger(slot)) return 0;
  const row = Math.floor(slot / 7);
  const danger = pressure[slot % 7];
  return frontliner ? (1 - row / 3) * (position.frontBase + danger * position.frontPressure)
    : row / 3 * position.rearBase - danger * (position.dangerBase + position.dangerFront * (1 - row / 3));
}

// Snapshots are read-only. Results describe this round's HP changes.
export function resolveBattle({boards, round, seed, strengthWeights}) {
  if (!round.combat) {
    return boards.map(({seat}) => ({seat, opponent: null, outcome: "neutral", damage: 0}));
  }
  const rng = random(seed);
  const ordered = shuffled(boards, rng);
  const power = (board, opponent) => {
    const pressure = lanePressure(opponent.units);
    const [attacks, spells] = opponent.units.reduce(([attack, spell], unit) => {
      const attributes = combatAttributes(unit);
      const weight = unit.strengthWeight ?? 1;
      return [attack + attributes.attacks * weight, spell + attributes.spell * weight];
    }, [0, 0]);
    const physicalShare = attacks + spells ? attacks / (attacks + spells) : attributes.defaultPhysicalShare;
    const base = board.units.reduce((sum, unit) =>
      sum + attributePower(combatAttributes(unit), physicalShare)
      * (unit.strengthWeight ?? 1)
      * (1 + positionValue(unit.frontliner, unit.slot, pressure)), 0);
    const tiers = board.traits?.reduce((sum, trait) =>
      sum + (trait.level + 1) * (strengthWeights?.traits?.[trait.id] ?? 1), 0) ?? 0;
    return base * (1 + Math.min(traits.cap, tiers * traits.perTier));
  };
  const outcomes = [];
  for (let index = 0; index < ordered.length; index += 2) {
    const first = ordered[index];
    const second = ordered[index + 1] ?? ordered[0];
    const firstRating = power(first, second);
    const secondRating = power(second, first);
    const firstPower = firstRating * (randomness.minMultiplier + rng() * randomness.range);
    const secondPower = secondRating * (randomness.minMultiplier + rng() * randomness.range);
    const firstWon = firstPower === secondPower ? rng() < 0.5 : firstPower > secondPower;
    const winner = firstWon ? first : second;
    const damage = Math.max(damageWeights.minBase, (round.stage - 1) * damageWeights.perStage)
      + Math.max(damageWeights.minUnits, Math.ceil(winner.units.length
        * (damageWeights.survivingProxy + Math.abs(firstPower - secondPower) / (damageWeights.differenceScale + firstPower + secondPower))));
    outcomes.push({
      seat: first.seat, opponent: second.seat, outcome: firstWon ? "win" : "loss", damage: firstWon ? 0 : damage,
      mirror: index + 1 >= ordered.length, rating: firstRating, opponentRating: secondRating,
      sampledRating: firstPower, sampledOpponentRating: secondPower
    });
    if (index + 1 < ordered.length) {
      outcomes.push({
        seat: second.seat, opponent: first.seat, outcome: firstWon ? "loss" : "win", damage: firstWon ? damage : 0,
        mirror: false, rating: secondRating, opponentRating: firstRating,
        sampledRating: secondPower, sampledOpponentRating: firstPower
      });
    }
  }
  return outcomes;
}
