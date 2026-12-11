import {bag} from "./data.mjs";

export const goldBands = ["0–9", "10–19", "20–29", "30–39", "40–49", "50+"];
export const goldBand = gold => Math.min(5, Math.floor(gold / 10));

const publicUnits = units => units.map(({id, stars, slot, items}) => ({id, stars, slot, items: [...items]}));

export function observe(game, player) {
  const opponents = game.players.filter(entry => entry !== player).map(entry => ({
    seat: entry.seat,
    hp: Math.max(0, entry.hp),
    rank: entry.rank,
    goldBand: goldBand(entry.gold),
    board: publicUnits(entry.board),
    bench: publicUnits(entry.bench)
  }));
  const shop = [...player.shop];
  const self = {
    seat: player.seat, hp: Math.max(0, player.hp), gold: player.gold, level: player.level, xp: player.xp,
    streak: player.streak, items: [...player.items], locked: player.locked, board: publicUnits(player.board),
    bench: publicUnits(player.bench), shop,
    shopCount: shop.filter(Boolean).length,
    unitsByKey: Object.fromEntries(
      [...player.board, ...player.bench].map(unit => [unit.key, {id: unit.id, stars: unit.stars, slot: unit.slot, items: [...unit.items], onBoard: player.board.includes(unit)}])
    )
  };
  const visibleCopies = {};
  for (const entry of [self, ...opponents]) {
    for (const unit of [...entry.board, ...entry.bench]) {
      visibleCopies[unit.id] = (visibleCopies[unit.id] ?? 0) + 3 ** (unit.stars - 1);
    }
  }
  for (const id of shop.filter(Boolean)) visibleCopies[id] = (visibleCopies[id] ?? 0) + 1;
  const remainingUpperBound = Object.fromEntries(Object.values(game.data.champions).map(unit =>
    [unit.id, Math.max(0, bag[unit.tier] - (visibleCopies[unit.id] ?? 0))]
  ));
  return {self, opponents, visibleCopies, remainingUpperBound,
    stage: game.round.stage, round: game.round.round};
}
