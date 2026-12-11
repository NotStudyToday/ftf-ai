import {equipItems} from "./equipment.mjs";
import {bag, random, shuffled, traitLevels, xpNeeded} from "./data.mjs";
import {combatant, equippedPower, resolveBattle} from "./battle.mjs";

export const boardColumns = 7;
export const boardSize = 4 * boardColumns;
export const benchSize = 9;
const preferredSlots = [3, 2, 4, 24, 23, 25, 9, 11, 1, 5, 17, 19];
const slots = {
  board: [...preferredSlots, ...Array.from({length: boardSize}, (_, i) => i).filter(i => !preferredSlots.includes(i))],
  bench: Array.from({length: benchSize}, (_, i) => i)
};
const openSlot = (zone, units) => slots[zone].find(slot => units.every(unit => unit.slot !== slot));
const shopSize = 5;
const profiles = ["稳健运营", "抢节奏", "低费追三", "存钱升八"];
const copies = unit => 3 ** (unit.stars - 1);

export function tierWeights(base, availability) {
  const adjusted = [...base];
  for (let index = base.length - 1; index >= 0; index--) {
    if (availability[index] || adjusted[index] === 0) continue;
    const lower = base.map((weight, i) => (i < index && availability[i] ? weight : 0));
    const total = lower.reduce((sum, weight) => sum + weight, 0);
    if (total === 0) continue; // An unsupported tier draw leaves an empty slot.
    for (let i = 0; i < index; i++) adjusted[i] += adjusted[index] * lower[i] / total;
    adjusted[index] = 0;
  }
  return adjusted;
}

export function settleGold(balance, outcome, streak, baseIncome) {
  const win = Number(outcome === "win");
  const count = Math.abs(streak);
  const bonus = count >= 6 ? 3 : count >= 5 ? 2 : count >= 2 ? 1 : 0;
  const interest = Math.min(5, Math.floor((balance + win + bonus) / 10));
  return {base: baseIncome, win, bonus, interest, total: balance + win + bonus + interest + baseIncome};
}

function weighted(weights, rng) {
  let sample = rng() * weights.reduce((sum, weight) => sum + weight, 0);
  for (const [index, weight] of weights.entries()) {
    sample -= weight;
    if (sample < 0) return index;
  }
  return -1;
}

// Extra rewards are demo settings, independent of normal round income.
export function roundReward(round) {
  if (round.name === "DA_Round_Carousel") return {gold: 0, components: 1, label: "选秀"};
  if (round.stage === 1) return {
    gold: round.round === 3 ? 1 : 0, components: Number(round.round >= 3), label: "开局 PvE"
  };
  return {gold: round.stage >= 5 ? 3 : 2, components: round.stage >= 5 ? 2 : 1, label: "PvE"};
}

export class Game {
  constructor(data, seed, battle = resolveBattle) {
    this.data = {...data};
    this.seed = seed >>> 0;
    this.rng = random(this.seed);
    this.battle = battle;
    this.turn = 0;
    this.nextUnit = 1;
    this.finished = false;
    this.log = [];
    this.pool = Object.fromEntries(Object.values(data.champions).map(unit => [unit.id, bag[unit.tier]]));
    this.candidates = Array.from({length: 5}, (_, tier) =>
      Object.values(data.champions).filter(unit => unit.tier === tier + 1));
    this.players = Array.from({length: 8}, (_, seat) => ({
      seat, profile: profiles[seat % 4], hp: 100, gold: 4, level: 1, xp: 0, streak: 0,
      board: [], bench: [], shop: Array(shopSize).fill(null), items: [], locked: false, rank: null, last: null
    }));
    this.rewardRng = random(this.seed ^ 0x2c6e1f17);
    this.skipRewardRounds();
    if (!this.finished) this.naturalRefresh();
  }

  get round() { return this.data.rounds[this.turn]; }
  get alive() { return this.players.filter(player => player.rank === null); }

  record(message) {
    this.log.unshift(message);
    if (this.log.length > 200) this.log.pop();
  }

  returnShop(player) {
    for (const id of player.shop) if (id) this.pool[id]++;
    player.shop.fill(null);
  }

  draw(player) {
    const groups = this.candidates.map(group => group.filter(unit => this.pool[unit.id] > 0));
    const tier = weighted(tierWeights(this.data.odds[player.level], groups.map(group => group.length)), this.rng);
    const group = groups[tier] ?? [];
    const unit = group[weighted(group.map(entry => this.pool[entry.id]), this.rng)];
    if (!unit) return null;
    this.pool[unit.id]--;
    return unit.id;
  }

  fillShop(player) {
    player.shop = Array.from({length: shopSize}, () => this.draw(player));
  }

  naturalRefresh() {
    const players = this.alive.filter(player => !player.locked);
    for (const player of players) this.returnShop(player);
    for (const player of shuffled(players, this.rng)) this.fillShop(player);
  }

  addXP(player, points) {
    if (player.level >= 10) return;
    player.xp += points;
    while (player.level < 10 && player.xp >= xpNeeded[player.level]) {
      player.xp -= xpNeeded[player.level];
      player.level++;
    }
    if (player.level === 10) player.xp = 0;
  }

  buyAllowed(player, index) {
    const unit = this.data.champions[player.shop[index]];
    if (!unit || player.gold < unit.cost) return false;
    return player.bench.length < benchSize ||
      [...player.bench, ...player.board].filter(owned => owned.id === unit.id && owned.stars === 1).length >= 2;
  }

  combine(player, id) {
    for (let stars = 1; stars < 3; stars++) {
      const matches = [...player.bench, ...player.board].filter(unit => unit.id === id && unit.stars === stars);
      if (matches.length < 3) continue;
      const used = matches.slice(0, 3);
      const keep = used.find(unit => player.board.includes(unit)) ?? used.find(unit => unit.slot !== undefined);
      keep.stars++;
      const removed = new Set(used.filter(unit => unit !== keep));
      for (const unit of removed) {
        for (const item of unit.items) {
          const equipped = equipItems(keep.items, item);
          if (equipped) keep.items = equipped;
          else player.items.push(item);
        }
      }
      player.board = player.board.filter(unit => !removed.has(unit));
      player.bench = player.bench.filter(unit => !removed.has(unit));
    }
  }

  deploy(player) {
    const sorted = [...player.board, ...player.bench]
      .map(unit => ({unit, power: equippedPower(combatant(this.data, unit))}))
      .sort((a, b) => b.power - a.power).map(({unit}) => unit);
    const board = sorted.slice(0, player.level);
    const bench = sorted.slice(player.level);
    for (const [zone, units] of [["board", board], ["bench", bench]]) {
      const placed = units.filter(unit => player[zone].includes(unit) && unit.slot !== undefined);
      for (const unit of units) {
        if (placed.includes(unit)) continue;
        unit.slot = openSlot(zone, placed);
        placed.push(unit);
      }
    }
    player.board = board;
    player.bench = bench;
  }

  canMoveUnit(player, key, zone, slot) {
    if (this.finished || player.rank || !Object.hasOwn(slots, zone) || !slots[zone].includes(slot)) return false;
    const from = player.board.some(unit => unit.key === key) ? "board" : "bench";
    const unit = player[from].find(entry => entry.key === key);
    if (!unit || (from === zone && unit.slot === slot)) return false;
    if (from === zone || player[zone].some(entry => entry.slot === slot)) return true;
    return player[zone].length < (zone === "board" ? player.level : benchSize);
  }

  moveUnit(player, key, zone, slot) {
    if (!this.canMoveUnit(player, key, zone, slot)) return false;
    const from = player.board.some(unit => unit.key === key) ? "board" : "bench";
    const unit = player[from].find(entry => entry.key === key);
    const occupant = player[zone].find(entry => entry.slot === slot);
    if (occupant) occupant.slot = unit.slot;
    unit.slot = slot;
    if (from !== zone) {
      player[from] = player[from].filter(entry => entry !== unit);
      player[zone] = player[zone].filter(entry => entry !== occupant);
      player[zone].push(unit);
      if (occupant) player[from].push(occupant);
    }
    return true;
  }

  equipmentPreview(player, key, itemId) {
    if (this.finished || player.rank || !player.items.includes(itemId)) return null;
    const unit = [...player.board, ...player.bench].find(entry => entry.key === key);
    return unit ? equipItems(unit.items, itemId) : null;
  }

  equipmentActions(player) {
    if (this.finished || player.rank) return [];
    const choices = [];
    for (const item of new Set(player.items)) {
      for (const unit of [...player.board, ...player.bench]) {
        if (equipItems(unit.items, item)) choices.push("equip:" + unit.key + ":" + item);
      }
    }
    return choices;
  }

  equipItem(player, key, itemId, log = true) {
    const equipped = this.equipmentPreview(player, key, itemId);
    if (!equipped) return false;
    const unit = [...player.board, ...player.bench].find(entry => entry.key === key);
    const result = equipped.find((id, index) => id !== unit.items[index]);
    unit.items = equipped;
    player.items.splice(player.items.indexOf(itemId), 1);
    if (log) this.record("席位 " + (player.seat + 1) + " · " + this.data.champions[unit.id].name
      + (result === itemId ? " 装备 " : " 合成 ") + this.data.items[result].name);
    return true;
  }

  lineupActions(player) {
    if (this.finished || player.rank) return [];
    const empty = slots.board.filter(slot => player.board.every(unit => unit.slot !== slot));
    const benchSlot = openSlot("bench", player.bench);
    const choices = [];
    for (const unit of player.bench) {
      if (player.board.length < player.level) {
        for (const slot of empty) choices.push("field:" + unit.key + ":" + slot);
      }
      for (const occupant of player.board) choices.push("swap:" + unit.key + ":" + occupant.slot);
    }
    for (const unit of player.board) {
      if (benchSlot !== undefined) choices.push("bench:" + unit.key + ":" + benchSlot);
      for (const slot of empty) choices.push("move:" + unit.key + ":" + slot);
    }
    for (const [index, unit] of player.board.entries()) {
      for (const other of player.board.slice(index + 1)) {
        choices.push("reposition:" + unit.key + ":" + other.slot);
      }
    }
    return choices;
  }

  lineupAct(player, action, log = false) {
    const [type, key, slot] = action.split(":");
    if (!this.lineupActions(player).includes(action)) return false;
    const fromBoard = ["bench", "move", "reposition"].includes(type);
    const source = fromBoard ? player.board : player.bench;
    const unit = source.find(entry => entry.key === Number(key));
    const occupant = player.board.find(entry => entry.slot === Number(slot));
    const moved = this.moveUnit(player, unit.key, type === "bench" ? "bench" : "board", Number(slot));
    if (moved && log) {
      const subject = this.data.champions[unit.id].name;
      const cell = "（" + (Math.floor(Number(slot) / boardColumns) + 1) + "行 " + (Number(slot) % boardColumns + 1) + "列）";
      const other = occupant && this.data.champions[occupant.id].name;
      const message = {
        field: "上阵 " + subject + cell,
        bench: "下阵 " + subject,
        swap: subject + " 换下 " + other + cell,
        move: subject + " 移至" + cell,
        reposition: subject + " 与 " + other + " 交换站位"
      }[type];
      this.record("席位 " + (player.seat + 1) + " · " + message);
    }
    return moved;
  }

  legal(player) {
    if (this.finished || player.rank) return [];
    return [
      ...player.shop.flatMap((_, slot) => this.buyAllowed(player, slot) ? ["buy:" + slot] : []),
      ...[...player.board, ...player.bench].map(unit => "sell:" + unit.key),
      ...(player.gold >= 2 ? ["roll"] : []),
      ...(player.gold >= 4 && player.level < 10 ? ["xp"] : []),
      "lock", "end"
    ];
  }

  act(player, action, log = false, autoDeploy = true) {
    if (!this.legal(player).includes(action)) return false;
    const [type, value] = action.split(":");
    let message;
    if (type === "buy") {
      const unit = this.data.champions[player.shop[value]];
      player.gold -= unit.cost;
      player.shop[value] = null;
      player.bench.push({id: unit.id, cost: unit.cost, stars: 1, key: this.nextUnit++, slot: openSlot("bench", player.bench), items: []});
      this.combine(player, unit.id);
      if (autoDeploy) this.deploy(player);
      message = "购入 " + unit.name;
    } else if (type === "sell") {
      const unit = [...player.board, ...player.bench].find(entry => entry.key === Number(value));
      player.board = player.board.filter(entry => entry !== unit);
      player.bench = player.bench.filter(entry => entry !== unit);
      this.pool[unit.id] += copies(unit);
      player.items.push(...unit.items);
      player.gold += unit.cost * copies(unit) - Number(unit.cost > 1 && unit.stars > 1);
      if (autoDeploy) this.deploy(player);
      message = "卖出 " + this.data.champions[unit.id].name;
    } else if (type === "roll") {
      player.gold -= 2;
      this.returnShop(player);
      this.fillShop(player);
      message = "主动刷新";
    } else if (type === "xp") {
      player.gold -= 4;
      this.addXP(player, 4);
      if (autoDeploy) this.deploy(player);
      message = "购买 4 经验";
    } else if (type === "lock") {
      player.locked = !player.locked;
      message = player.locked ? "锁定商店" : "解锁商店";
    }
    if (log && message) this.record("席位 " + (player.seat + 1) + " · " + message);
    return true;
  }

  eliminate(player, rank) {
    for (const unit of [...player.board, ...player.bench]) this.pool[unit.id] += copies(unit);
    this.returnShop(player);
    player.board = [];
    player.bench = [];
    player.rank = rank;
  }

  finish() {
    const remaining = this.alive.sort((a, b) => b.hp - a.hp || a.seat - b.seat);
    remaining.forEach((player, index) => { player.rank = index + 1; });
    this.finished = true;
  }

  nextRound() {
    if (this.turn + 1 >= this.data.rounds.length) {
      this.finish();
      return;
    }
    this.turn++;
    for (const player of this.alive) this.addXP(player, 2);
  }

  skipRewardRounds() {
    const choices = Object.keys(this.data.components);
    while (!this.finished && !this.round.combat) {
      const round = this.round;
      const reward = roundReward(round);
      const items = shuffled(choices, this.rewardRng).slice(0, reward.components);
      const base = round.stage === 1 ? round.round : 5;
      for (const player of this.alive) {
        player.gold = settleGold(player.gold, "neutral", player.streak, base).total + reward.gold;
        player.items.push(...items);
      }
      const text = [reward.gold ? "+" + reward.gold + " 金" : "", ...items.map(id => this.data.components[id].name)]
        .filter(Boolean).join(" · ");
      this.record(round.stage + "-" + round.round + " · " + reward.label + "自动结算" + (text ? " · " + text : ""));
      this.nextRound();
    }
  }

  fight(onRound) {
    if (this.finished) return;
    const round = this.round;
    const seats = this.alive;
    const input = {
      boards: seats.map(player => ({
        seat: player.seat, hp: player.hp, level: player.level, gold: player.gold,
        traits: traitLevels(this.data, player.board).map(({id, count, level}) => ({id, count, level})),
        units: player.board.map(unit => ({
          ...combatant(this.data, unit), items: [...unit.items], row: Math.floor(unit.slot / boardColumns), col: unit.slot % boardColumns
        }))
      })),
      round, seed: Math.floor(this.rng() * 4294967296), strengthWeights: this.data.strengthWeights
    };
    const results = this.battle(input);
    for (const result of results) {
      const player = this.players[result.seat];
      if (result.outcome === "win") player.streak = Math.max(player.streak, 0) + 1;
      if (result.outcome === "loss") player.streak = Math.min(player.streak, 0) - 1;
      const income = settleGold(player.gold, result.outcome, player.streak, round.stage === 1 ? 2 + round.round - 2 : 5);
      player.gold = income.total;
      player.hp -= result.damage;
      player.last = {...result, income, stage: round.stage, round: round.round};
    }
    const dead = seats.filter(player => player.hp <= 0).sort((a, b) => a.hp - b.hp || a.seat - b.seat);
    dead.forEach((player, index) => this.eliminate(player, seats.length - index));
    onRound?.({
      stage: round.stage, round: round.round, type: round.name, battleSeed: input.seed,
      boards: input.boards.map(({units, ...board}) => ({...board,
        units: units.map(({key, id, stars, items, slot, row, col}) => ({key, id, stars, items, slot, row, col}))
      })),
      results: results.map(result => ({...result, hpAfter: this.players[result.seat].hp,
        eliminated: this.players[result.seat].rank !== null
      }))
    });
    const summary = results.filter(result => result.outcome === "loss").map(result => (result.seat + 1) + "号 -" + result.damage);
    this.record(round.stage + "-" + round.round + " · " + (summary.join(" / ") || "过渡回合"));
    if (this.alive.length <= 1) {
      this.finish();
      return;
    }
    this.nextRound();
    this.skipRewardRounds();
    if (!this.finished) this.naturalRefresh();
  }
}

export function scriptedTurn(game, player) {
  game.deploy(player);
  const profile = player.seat % 4;
  const reserve = player.hp < 28 ? 0 : game.round.stage <= 2 ? 0 : [24, 12, 32, 48][profile];
  const target = profile === 2 && game.round.stage < 4 ? 5 : Math.min(10, game.round.stage + (profile === 1 ? 3 : 2));
  const canSpend = amount => player.gold - amount >= reserve;
  for (let i = 0; i < 16; i++) {
    const slots = player.shop.map((id, slot) => ({unit: game.data.champions[id], slot}))
      .filter(({unit, slot}) => unit && game.buyAllowed(player, slot))
      .map(entry => ({...entry, matching: [...player.board, ...player.bench].filter(unit => unit.id === entry.unit.id && unit.stars < 3).length}))
      .sort((a, b) => b.matching - a.matching || b.unit.cost - a.unit.cost);
    const buy = slots.find(({unit, matching}) =>
      player.board.length < player.level || (canSpend(unit.cost) && (matching > 0 ||
        player.board.some(owned => owned.stars === 1 && owned.cost < unit.cost))));
    if (buy) game.act(player, "buy:" + buy.slot, true);
    else if (player.level < target && canSpend(4)) game.act(player, "xp", true);
    else if (i < 8 && canSpend(2) && (player.hp <= 45 || player.gold > 50 || (profile === 2 && player.level === 5))) {
      game.act(player, "roll", true);
    } else break;
  }
}
