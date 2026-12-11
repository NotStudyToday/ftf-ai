export function summarizeRankings(matches, data) {
  const rankings = {trait: new Map(), lineup: new Map(), unit: new Map(), activeTrait: new Map(), item: new Map()};
  let samples = 0;

  function record(kind, id, placement, create) {
    const map = rankings[kind];
    if (!map.has(id)) map.set(id, {id, count: 0, rank: 0, top4: 0, first: 0, ...create()});
    const entry = map.get(id);
    entry.count++;
    entry.rank += placement;
    entry.top4 += Number(placement <= 4);
    entry.first += Number(placement === 1);
    return entry;
  }

  for (const match of matches) for (const player of match.players) {
    if (!player.finalBoard) continue;
    samples++;
    const {units, traits} = player.finalBoard;
    if (!units.length) continue;
    const lineup = units.map(unit => unit.id).sort();
    const signature = lineup.join("|");
    const best = new Map();
    for (const unit of units) {
      const old = best.get(unit.id);
      if (!old || old.stars < unit.stars) best.set(unit.id, unit);
    }
    const members = [...best.keys()];
    const candidates = traits.map(trait => ({
      ...trait, members: members.filter(id => data.champions[id]?.traits.includes(trait.id)).length
    })).filter(trait => trait.members >= 2);
    candidates.sort((a, b) => b.members - a.members || b.level - a.level || a.id.localeCompare(b.id));
    const main = candidates[0]?.id ?? "";
    record("lineup", signature, player.placement, () => ({main, lineup}));
    const group = record("trait", main, player.placement, () => ({main, variants: new Map(), memberIds: new Set()}));
    group.variants.set(signature, (group.variants.get(signature) ?? 0) + 1);
    for (const id of members) group.memberIds.add(id);
    for (const unit of best.values()) {
      const entry = record("unit", unit.id, player.placement, () => ({stars: [0, 0, 0]}));
      entry.stars[unit.stars - 1]++;
    }
    for (const id of new Set(traits.map(trait => trait.id))) record("activeTrait", id, player.placement, () => ({}));
    for (const id of new Set(units.flatMap(unit => unit.items ?? []))) record("item", id, player.placement, () => ({}));
  }
  return {
    samples,
    trait: [...rankings.trait.values()].map(group => {
      const [signature] = [...group.variants].sort(([nameA, a], [nameB, b]) => b - a || nameA.localeCompare(nameB))[0];
      return {...group, lineup: rankings.lineup.get(signature).lineup};
    }),
    lineup: [...rankings.lineup.values()],
    unit: [...rankings.unit.values()],
    activeTrait: [...rankings.activeTrait.values()],
    item: [...rankings.item.values()]
  };
}
