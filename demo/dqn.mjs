import {bag, random, shuffled, traitLevels, xpNeeded} from "./data.mjs";
import {battleConfig, combatant, equippedPower, lanePressure, positionValue} from "./battle.mjs";
import {Game, boardSize, scriptedTurn} from "./game.mjs";
import {equipItems} from "./equipment.mjs";
import {observe} from "./observation.mjs";

const lineup = new Set(["field", "bench", "swap", "move", "reposition"]);
const actions = ["buy", "sell", "roll", "xp", "end", "equip", ...lineup];
const hiddenSize = 16;
const localFeatures = 18;
const actionValues = 10;
const actionFeatures = actionValues + actions.length;
const publicFeatures = 9;
const maxActions = 16;
const modelVersion = "dqn-s19-sparse-v1";

function encoder(data) {
  const catalogue = Object.values(data.champions);
  const width = catalogue.length;
  const indices = new Map(catalogue.map((unit, index) => [unit.id, index]));
  const traitIndices = new Map(Object.keys(data.traits).map((id, index) => [id, index]));
  const traitWidth = traitIndices.size;
  const gridStart = publicFeatures + 2 * width + traitWidth;
  const playerWidth = gridStart + boardSize * width;
  const publicStart = localFeatures + 5 * width;
  const actionStart = publicStart + 8 * playerWidth;
  const identities = actionStart + actionFeatures;
  const outgoingIdentities = identities + 2 * width;
  const traitChanges = outgoingIdentities + width;
  const slotStart = traitChanges + traitWidth;
  const positionStart = slotStart + boardSize;
  const itemIndices = new Map(Object.keys(data.items).map((id, index) => [id, index]));
  const itemWidth = itemIndices.size;
  const itemStart = positionStart + 4;
  const equipmentStart = itemStart + 3 * itemWidth;
  const inputSize = equipmentStart + 2 * itemWidth + 6;
  const combatUnit = unit => combatant(data, unit);
  const power = unit => unit ? equippedPower(combatUnit(unit)) : 0;
  const boardTraits = board => new Map(traitLevels(data, board).map(trait => [trait.id, trait.level + 1]));

  function state(view) {
    const {self, opponents} = view;
    const sparse = [];
    const add = (key, value) => { if (value) sparse.push([key, value]); };
    [
      1, self.gold / 100, self.hp / 100, self.level / 10, self.xp / (xpNeeded[self.level] || 1),
      view.stage / 8, view.round / 7, self.board.length / self.level, self.bench.length / 9,
      Math.tanh(self.streak / 4),
      self.board.reduce((sum, unit) => sum + equippedPower(combatUnit(unit)), 0) / 100,
      self.shopCount / 5, Number(self.locked), opponents.filter(player => player.rank === null).length / 7,
      ...[1, 2, 3, 4].map(slot => Number(Boolean(self.shop[slot])))
    ].forEach((value, index) => add(index, value));
    for (const [slot, id] of self.shop.entries()) {
      if (id) add(localFeatures + slot * width + indices.get(id), 1);
    }
    [self, ...opponents].forEach((player, index) => {
      const base = publicStart + index * playerWidth;
      add(base, player.hp / 100);
      add(base + 1, Number(player.rank != null));
      add(base + 2, player.seat / 7);
      if (player.goldBand !== undefined) add(base + 3 + player.goldBand, 1);
      for (const [zone, units] of [player.board, player.bench].entries()) {
        const counts = new Map();
        for (const unit of units) counts.set(unit.id, (counts.get(unit.id) ?? 0) + 3 ** (unit.stars - 1));
        for (const [id, count] of counts) {
          add(base + publicFeatures + width * zone + indices.get(id), count / bag[data.champions[id].tier]);
        }
      }
      for (const unit of player.board) {
        add(base + gridStart + unit.slot * width + indices.get(unit.id), unit.stars / 3);
      }
      for (const [trait, tier] of boardTraits(player.board)) {
        add(base + publicFeatures + 2 * width + traitIndices.get(trait), tier / 5);
      }
    });
    for (const [group, items] of [self.items, self.board.flatMap(unit => unit.items),
      self.bench.flatMap(unit => unit.items)].entries()) {
      const counts = new Map();
      for (const id of items) counts.set(id, (counts.get(id) ?? 0) + 1);
      for (const [id, count] of counts) add(itemStart + group * itemWidth + itemIndices.get(id), count / 8);
    }
    return sparse;
  }

  function positionContext(view) {
    const rivals = view.opponents.filter(player => player.rank === null);
    const combined = Array(7).fill(0);
    for (const player of rivals) {
      const pressure = lanePressure(player.board.map(combatUnit));
      for (let column = 0; column < combined.length; column++) combined[column] += pressure[column] / rivals.length;
    }
    return combined;
  }

  function actionVector(view, action, beforeTraits, pressure, cache) {
    const {self} = view;
    const [type, arg, slot] = action.split(":");
    const unit = type === "buy" ? {id: self.shop[arg], stars: 1} : self.unitsByKey[arg];
    const id = unit?.id;
    const champion = id && data.champions[id];
    if (type === "equip") {
      const target = combatUnit(unit);
      const equipped = equipItems(unit.items, slot);
      const result = equipped.find((id, index) => id !== unit.items[index]);
      const delta = (equippedPower({...target, items: equipped}) - equippedPower(target)) / 10;
      return [
        [actionStart + actionValues + actions.indexOf(type), 1],
        [identities + indices.get(unit.id), 1],
        [equipmentStart + itemIndices.get(slot), 1],
        [equipmentStart + itemWidth + itemIndices.get(result), 1],
        ...[unit.stars / 3, Number(unit.onBoard), Number(target.frontliner), Number(target.caster),
          unit.items.length / 3, delta].map((value, index) => [equipmentStart + 2 * itemWidth + index, value])
      ].filter(([, value]) => value !== 0);
    }
    const cacheKey = type === "field" || type === "move" ? type + ":" + arg : action;
    let base = cache.get(cacheKey);
    if (!base) {
      base = lineupVector(view, type, arg, slot, beforeTraits);
      cache.set(cacheKey, base);
    }
    if (!lineup.has(type) || type === "bench") return base;
    const dest = Number(slot);
    const current = unit.onBoard ? positionValue(combatUnit(unit).frontliner, unit.slot, pressure) : 0;
    const counterpart = type === "reposition" ? self.board.find(entry => entry.slot === dest) : null;
    const placed = positionValue(combatUnit(unit).frontliner, dest, pressure);
    const otherRole = counterpart && combatUnit(counterpart).frontliner;
    const otherDelta = counterpart ? positionValue(otherRole, unit.slot, pressure)
      - positionValue(otherRole, dest, pressure) : 0;
    return base.concat([[slotStart + dest, 1], [positionStart, Math.floor(dest / 7) / 3],
      [positionStart + 1, pressure[dest % 7]], [positionStart + 2, placed - current],
      [positionStart + 3, otherDelta]].filter(([, value]) => value !== 0));
  }

  function lineupVector(view, type, arg, slot, beforeTraits) {
    const {self} = view;
    const unit = type === "buy" ? {id: self.shop[arg], stars: 1} : self.unitsByKey[arg];
    const id = unit?.id;
    const champion = id && data.champions[id];
    const matching = id ? [...self.board, ...self.bench].filter(entry => entry.id === id && entry.stars === 1).length : 0;
    let changes = [];
    let outgoing;
    let powerDelta = 0;
    if (type === "field" || type === "bench" || type === "swap") {
      outgoing = type === "swap" ? self.board.find(entry => entry.slot === Number(slot))
        : type === "bench" ? unit : null;
      const nextBoard = self.board.filter(entry => entry.slot !== outgoing?.slot);
      if (type !== "bench") nextBoard.push(unit);
      const after = boardTraits(nextBoard);
      changes = [...new Set([...beforeTraits.keys(), ...after.keys()])].map(trait =>
        [traitChanges + traitIndices.get(trait), ((after.get(trait) ?? 0) - (beforeTraits.get(trait) ?? 0)) / 5]
      ).filter(([, delta]) => delta !== 0);
      powerDelta = ((type === "bench" ? 0 : power(unit)) - power(outgoing)) / 35;
    }
    const features = [
      (champion?.cost ?? 0) / 7, Math.min(matching, 3) / 3, (unit?.stars ?? 0) / 3,
      Number(unit?.onBoard ?? false), id ? view.remainingUpperBound[id] / bag[champion.tier] : 0,
      type === "buy" ? Number(arg) / 4 : 0, powerDelta,
      changes.reduce((total, [, delta]) => total + delta, 0),
      (outgoing?.stars ?? 0) / 3, (outgoing ? data.champions[outgoing.id].cost : 0) / 7
    ];
    const sparse = [[actionStart + actionValues + actions.indexOf(type), 1]];
    features.forEach((value, index) => { if (value) sparse.push([actionStart + index, value]); });
    if (id) sparse.push([identities + (type === "sell" ? width : 0) + indices.get(id), 1]);
    if (type === "swap") sparse.push([outgoingIdentities + indices.get(outgoing.id), 1]);
    return sparse.concat(changes);
  }
  return {state, actionVector, boardTraits, positionContext, inputSize};
}

function preactivation(network, state) {
  return network.weights.map(row => {
    let sum = 0;
    for (const [key, value] of state) sum += row[key] * value;
    return sum;
  });
}

function forward(network, state, action, base = preactivation(network, state)) {
  const hidden = network.weights.map((row, index) => {
    let sum = base[index];
    for (const [key, value] of action) sum += row[key] * value;
    return Math.tanh(sum);
  });
  return {hidden, value: hidden.reduce((sum, unit, i) => sum + unit * network.output[i], network.bias)};
}

function score(network, base, action) {
  let total = network.bias;
  for (let i = 0; i < base.length; i++) {
    const row = network.weights[i];
    let sum = base[i];
    for (let j = 0; j < action.length; j++) {
      const feature = action[j];
      sum += row[feature[0]] * feature[1];
    }
    total += network.output[i] * Math.tanh(sum);
  }
  return total;
}

class DQN {
  constructor(encoding, seed) {
    this.encoding = encoding;
    this.rng = random(seed);
    const weight = () => (this.rng() - 0.5) * 0.15;
    this.online = {
      weights: Array.from({length: hiddenSize}, () => Float32Array.from({length: encoding.inputSize}, weight)),
      output: Float32Array.from({length: hiddenSize}, weight), bias: 0
    };
    this.target = structuredClone(this.online);
    this.memory = [];
    this.cursor = 0;
    this.updates = 0;
    this.placements = [];
  }

  decide(options, epsilon) {
    if (epsilon > 0 && this.rng() < epsilon) return options.actions[Math.floor(this.rng() * options.actions.length)];
    let best = null;
    let bestValue = -Infinity;
    const base = preactivation(this.online, options.state);
    for (const candidate of options.actions) {
      const value = score(this.online, base, candidate.vector);
      if (value > bestValue) {
        best = candidate;
        bestValue = value;
      }
    }
    return best;
  }

  learn(state, action, reward, next) {
    this.memory[this.cursor++ % 240] = {state, action, reward, next};
    if (this.memory.length < 24) return;
    for (let batch = 0; batch < 4; batch++) {
      const item = this.memory[Math.floor(this.rng() * this.memory.length)];
      let target = item.reward;
      if (item.next) {
        const base = preactivation(this.target, item.next.state);
        target += 0.97 * Math.max(...item.next.actions.map(candidate =>
          score(this.target, base, candidate.vector)));
      }
      const {hidden, value} = forward(this.online, item.state, item.action);
      const delta = Math.max(-1, Math.min(1, value - target)) * 0.005;
      this.online.bias -= delta;
      const input = [...item.state, ...item.action];
      for (let i = 0; i < hiddenSize; i++) {
        const factor = delta * this.online.output[i] * (1 - hidden[i] ** 2);
        for (const [key, value] of input) this.online.weights[i][key] -= factor * value;
        this.online.output[i] -= delta * hidden[i];
      }
    }
    if (++this.updates % 100 === 0) this.target = structuredClone(this.online);
  }
}

export class DqnLobby {
  constructor(data, seed) {
    this.data = data;
    this.runId = crypto.randomUUID();
    this.initializationSeed = seed >>> 0;
    this.encoding = encoder(data);
    this.agents = Array.from({length: 8}, (_, seat) => new DQN(this.encoding, (seed + 8191 * (seat + 1)) >>> 0));
    this.games = 0;
  }

  options(game, player, count) {
    const view = observe(game, player);
    const legal = game.legal(player).filter(action => action !== "lock" && (count < maxActions || action === "end"));
    if (count < maxActions) legal.push(...game.lineupActions(player), ...game.equipmentActions(player));
    const traits = this.encoding.boardTraits(view.self.board);
    const pressure = this.encoding.positionContext(view);
    const cache = new Map();
    return {state: this.encoding.state(view),
      actions: legal.map(action => ({action, vector: this.encoding.actionVector(view, action, traits, pressure, cache)}))};
  }

  play(game, player, training = false, agent = this.agents[player.seat]) {
    const epsilon = training ? Math.max(0.1, 0.55 - agent.placements.length * 0.015) : 0;
    let options = this.options(game, player, 0);
    for (let count = 0; count <= maxActions; count++) {
      const choice = agent.decide(options, epsilon);
      if (choice.action === "end") return {agent, player, state: options.state, action: choice.vector, hp: player.hp};
      const [type, unit, item] = choice.action.split(":");
      if (type === "equip") game.equipItem(player, Number(unit), item, !training);
      else if (lineup.has(type)) game.lineupAct(player, choice.action, !training);
      else game.act(player, choice.action, !training, false);
      const next = this.options(game, player, count + 1);
      if (training) agent.learn(options.state, choice.vector, 0, next);
      options = next;
    }
  }

  train(seed, selfPlay = true, onMatch) {
    const archive = selfPlay && onMatch ? {
      schemaVersion: 1, matchId: crypto.randomUUID(), runId: this.runId,
      mode: "eight-dqn-self-play", recordedAt: new Date().toISOString(),
      set: this.data.set, patch: this.data.patch, riotDataDragon: this.data.riotDataDragon,
      seed: seed >>> 0, initializationSeed: this.initializationSeed, trainingGame: this.games + 1,
      modelVersion, battleConfig: structuredClone({...battleConfig, strengthWeights: this.data.strengthWeights ?? {}}),
      revisionsBefore: this.agents.map(agent => agent.updates),
      rounds: []
    } : null;
    const game = new Game(this.data, seed);
    const learner = this.games % 8;
    const order = random(seed ^ 0x37df193a);
    while (!game.finished) {
      const stopped = [];
      for (const player of shuffled(game.alive, order)) {
        if (selfPlay || player.seat === learner) stopped.push(this.play(game, player, true, this.agents[selfPlay ? player.seat : 0]));
        else scriptedTurn(game, player);
      }
      game.fight(archive ? round => archive.rounds.push(round) : undefined);
      for (const {agent, player, state, action, hp} of stopped) {
        const win = player.last?.outcome === "win" ? 0.025 : 0;
        const reward = player.rank ? (4.5 - player.rank) / 3.5 : (player.hp - hp) / 100 + win;
        const next = player.rank || game.finished ? null : this.options(game, player, 0);
        agent.learn(state, action, reward, next);
      }
    }
    for (const player of game.players) {
      if (selfPlay || player.seat === learner) this.agents[selfPlay ? player.seat : 0].placements.push(player.rank);
    }
    this.games++;
    if (archive) {
      archive.revisionsAfter = this.agents.map(agent => agent.updates);
      archive.players = game.players.map(player => ({
        seat: player.seat, placement: player.rank, hp: player.hp,
        gold: player.gold, level: player.level,
        lastCombat: player.last ? {stage: player.last.stage, round: player.last.round} : null
      }));
      onMatch(archive);
    }
    return game.players.map(player => player.rank);
  }
}
