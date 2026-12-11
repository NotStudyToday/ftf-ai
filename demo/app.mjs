import {card, costs, createSlots, unitPiece} from "./board-view.mjs";
import {activeTraits, keyArt, loadData, readStrengthWeights, xpNeeded} from "./data.mjs";
import {Game, benchSize, boardSize, scriptedTurn} from "./game.mjs";
import {DqnLobby} from "./dqn.mjs";

const $ = id => document.getElementById(id);
const outcomes = {win: "胜利", loss: "失败", neutral: "过渡回合"};
const roundKinds = {
  DA_Round_Augment: "强化符文回合",
  DA_Round_Combat: "玩家对战",
  DA_Round_Carousel: "选秀回合",
  DA_Round_Krugs: "石甲虫 PvE",
  DA_Round_Wolves: "暗影狼 PvE",
  DA_Round_Raptors: "锋喙鸟 PvE"
};
let data;
let game;
let dqnLobby;
let pendingMatch;
let selected = 0;
let timer;
let training = false;

function attachDrag(button, {canDrop, drop}) {
  let drag = null;
  let swallowClick = false;
  const clearTarget = () => drag?.target?.classList.remove("drop-ok", "drop-blocked");
  const getTarget = event => document.elementFromPoint(event.clientX, event.clientY)?.closest(".unit-slot");
  const stopDrag = () => {
    clearTarget();
    drag?.ghost?.remove();
    button.classList.remove("drag-source");
    drag = null;
  };

  button.addEventListener("click", event => {
    if (!swallowClick) return;
    swallowClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  button.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    swallowClick = false;
    drag = {pointer: event.pointerId, x: event.clientX, y: event.clientY};
    button.setPointerCapture(event.pointerId);
  });
  button.addEventListener("pointermove", event => {
    if (!drag || drag.pointer !== event.pointerId) return;
    if (!drag.ghost) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
      swallowClick = true;
      const ghost = document.createElement("img");
      ghost.src = button.querySelector("img").src;
      ghost.alt = "";
      ghost.className = "drag-ghost";
      ghost.style.setProperty("--cost", button.style.getPropertyValue("--cost"));
      document.body.append(ghost);
      drag.ghost = ghost;
      button.classList.add("drag-source");
    }
    drag.ghost.style.left = event.clientX + "px";
    drag.ghost.style.top = event.clientY + "px";
    clearTarget();
    drag.target = getTarget(event);
    if (drag.target) {
      drag.target.classList.add(canDrop(drag.target.dataset) ? "drop-ok" : "drop-blocked");
    }
  });
  button.addEventListener("pointerup", event => {
    if (!drag || drag.pointer !== event.pointerId) return;
    const target = drag.ghost && getTarget(event);
    stopDrag();
    if (!target) return;
    if (drop(target.dataset)) render();
  });
  button.addEventListener("pointercancel", stopDrag);
  button.addEventListener("lostpointercapture", stopDrag);
}

function renderSlots(player, zone, count, legal, editable) {
  const slots = createSlots(zone, count);
  for (const unit of player[zone]) {
    const action = "sell:" + unit.key;
    const active = editable && legal.has(action);
    const button = unitPiece(data, unit, zone, () => operate(action), active);
    if (active) attachDrag(button, {
      canDrop: ({zone, slot}) => game.canMoveUnit(player, unit.key, zone, Number(slot)),
      drop: ({zone, slot}) => game.moveUnit(player, unit.key, zone, Number(slot))
    });
    const cell = slots[unit.slot];
    cell.dataset.unit = unit.key;
    cell.append(button);
  }
  $(zone).replaceChildren(...slots);
}

function renderTraits(player) {
  const rows = activeTraits(data, player.board).map(trait => {
    const row = document.createElement("div");
    row.className = "trait";
    const icon = document.createElement("img");
    icon.src = trait.icon;
    icon.alt = "";
    const labels = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = trait.name;
    const thresholds = document.createElement("div");
    thresholds.className = "trait-thresholds";
    thresholds.replaceChildren(...trait.thresholds.map((threshold, index) => {
      const label = document.createElement("span");
      label.textContent = threshold;
      if (index === trait.level) label.className = "reached";
      return label;
    }));
    const count = document.createElement("span");
    count.className = "trait-count";
    count.textContent = trait.count;
    count.title = trait.countBy === "stars" ? "上阵成员星级总和" : "上阵成员数量";
    labels.append(name, thresholds);
    row.append(icon, labels, count);
    return row;
  });
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.className = "empty-traits";
    empty.textContent = "暂无已激活羁绊";
    rows.push(empty);
  }
  $("traits").replaceChildren(...rows);
}

function renderComponents(player, editable) {
  const counts = new Map();
  for (const id of player.items) counts.set(id, (counts.get(id) ?? 0) + 1);
  $("components").replaceChildren(...[...counts].map(([id, count]) => {
    const component = data.items[id];
    const slot = document.createElement("button");
    slot.className = "component";
    slot.type = "button";
    slot.disabled = !editable || Boolean(player.rank) || game.finished;
    slot.title = component.name + " ×" + count + " · 拖到棋子上";
    slot.setAttribute("aria-label", component.name + " ×" + count);
    const image = document.createElement("img");
    image.src = component.icon;
    image.alt = component.name;
    const quantity = document.createElement("small");
    quantity.textContent = count;
    slot.append(image, quantity);
    if (!slot.disabled) attachDrag(slot, {
      canDrop: ({unit}) => Boolean(game.equipmentPreview(player, Number(unit), id)),
      drop: ({unit}) => game.equipItem(player, Number(unit), id)
    });
    return slot;
  }));
}

function render() {
  const player = game.players[selected];
  const {stage, round, name} = game.round;
  const mode = $("mode").value;
  const legal = new Set(game.legal(player));
  const editable = selected === 0 && mode === "manual" && !timer;
  const winner = game.players.find(entry => entry.rank === 1);
  $("stage").textContent = game.finished ? "对局结束" : "当前回合";
  $("round").textContent = game.finished ? (winner.seat + 1) + " 号获胜" : stage + "-" + round;
  $("round-description").textContent = game.finished ? "点击「开新局」重新模拟" :
    (roundKinds[name] ?? (stage === 1 ? "开局 PvE" : "阶段 PvE")) + " · " + game.alive.length + " 人存活";
  $("next").disabled = game.finished || Boolean(timer);
  $("auto").disabled = game.finished;
  $("auto").textContent = timer ? "暂停自动" : "自动对局";
  $("train").disabled = training;
  $("seat-title").textContent = "席位 " + (selected + 1) + (mode === "dqn8" ? " · DQN" : selected === 0 ? " · " + $("mode").selectedOptions[0].textContent : " · " + player.profile);
  $("stats").textContent = player.hp + " 血量 · " + player.gold + " 金 · Lv." + player.level
    + (player.level < 10 ? " · " + player.xp + "/" + xpNeeded[player.level] + " XP" : "")
    + (player.rank ? " · 第 " + player.rank + " 名" : "");
  $("capacity").textContent = player.board.length + " / " + player.level;
  $("bench-capacity").textContent = player.bench.length + " / 9";
  renderSlots(player, "board", boardSize, legal, editable);
  renderSlots(player, "bench", benchSize, legal, editable);
  renderTraits(player);
  renderComponents(player, editable);
  $("shop-level").textContent = "Lv. " + player.level;
  $("shop-xp").textContent = player.level < 10 ? player.xp + "/" + xpNeeded[player.level] + " XP" : "满级";
  $("shop-gold").textContent = player.gold;
  $("streak").textContent = player.streak
    ? Math.abs(player.streak) + (player.streak > 0 ? " 连胜" : " 连败") : "";
  $("odds").replaceChildren(...data.odds[player.level].map((odds, tier) => {
    const label = document.createElement("span");
    label.style.setProperty("--cost", costs[tier + 1]);
    label.textContent = (tier + 1) + "费 " + odds + "%";
    return label;
  }));
  $("shop").replaceChildren(...player.shop.map((id, slot) => {
    if (id) return card(data.champions[id], "shop", 0, () => operate("buy:" + slot),
      editable && legal.has("buy:" + slot));
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "空";
    return empty;
  }));
  for (const [button, action] of Object.entries({roll: "roll", xp: "xp", lock: "lock"})) {
    $(button).disabled = !editable || !legal.has(action);
  }
  $("lock").textContent = player.locked ? "解锁商店" : "锁定商店";
  $("lobby").replaceChildren(...game.players.map(entry => {
    const button = document.createElement("button");
    button.className = "lobby-row";
    button.setAttribute("aria-pressed", selected === entry.seat);
    const title = document.createElement("strong");
    title.textContent = (entry.seat + 1) + " 号 · " + (mode === "dqn8" ? "DQN" : entry.seat === 0 ? $("mode").selectedOptions[0].textContent : entry.profile);
    const metrics = document.createElement("small");
    metrics.textContent = entry.rank ? "#" + entry.rank : entry.hp + " HP · " + entry.gold + " 金";
    const meter = document.createElement("progress");
    meter.max = 100;
    meter.value = Math.max(0, entry.hp);
    meter.setAttribute("aria-label", (entry.seat + 1) + "号席位血量");
    button.append(title, metrics, meter);
    button.onclick = () => { selected = entry.seat; render(); };
    return button;
  }));
  const result = player.last;
  $("status").textContent = result
    ? "上轮 " + result.stage + "-" + result.round + " · " + outcomes[result.outcome]
      + (result.damage ? " -" + result.damage + " 血" : "") + " · 收入 "
      + (result.income.base + result.income.win + result.income.bonus + result.income.interest) + " 金"
      + "（基础 " + result.income.base + " · 胜利 " + result.income.win + " · 连胜败 " + result.income.bonus
      + " · 利息 " + result.income.interest + "）"
    : "购买后棋子进入备战席。拖拽可上下阵或换位，单击已有棋子可出售。";
  $("log").replaceChildren(...game.log.slice(0, 35).map(text => {
    const row = document.createElement("div");
    row.textContent = text;
    return row;
  }));
}

function operate(action) {
  game.act(game.players[0], action, true, false);
  render();
}

function stop() {
  clearInterval(timer);
  timer = undefined;
}

function advance(auto = false) {
  if (game.finished) return;
  const mode = $("mode").value;
  for (const player of game.alive) {
    if (mode === "dqn8" || (player.seat === 0 && mode === "dqn")) dqnLobby.play(game, player);
    else if (player.seat !== 0 || mode === "script" || (auto && mode === "manual")) scriptedTurn(game, player);
  }
  game.fight();
  if (game.finished) stop();
  render();
}

async function savePendingMatch() {
  if (!pendingMatch) return;
  const response = await fetch("/api/self-play/matches", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify(pendingMatch)
  });
  if (!response.ok) throw new Error("自博弈数据保存失败（HTTP " + response.status + "），再次点击训练可重试");
  pendingMatch = undefined;
}

async function start() {
  try {
    data = await loadData(async path => {
      const res = await fetch(path);
      if (!res.ok) throw new Error(path + " (" + res.status + ")");
      return res.json();
    });
    data.strengthWeights = await readStrengthWeights();
  } catch (error) {
    $("status").textContent = "本地数据读取失败。请从项目根目录启动本地服务。 " + error.message;
    return;
  }
  document.body.style.setProperty("--arena-art", "url(" + keyArt + ")");
  dqnLobby = new DqnLobby(data, Number($("seed").value));
  game = new Game(data, Number($("seed").value));
  $("reset").onsubmit = async event => {
    event.preventDefault();
    stop();
    try {
      const strengthWeights = await readStrengthWeights();
      game = new Game({...data, strengthWeights}, Number($("seed").value));
      selected = 0;
      render();
    } catch (error) {
      $("status").textContent = error.message;
    }
  };
  $("mode").onchange = render;
  $("next").onclick = () => advance();
  $("auto").onclick = () => {
    if (timer) stop();
    else timer = setInterval(() => advance(true), 420);
    render();
  };
  for (const action of ["roll", "xp", "lock"]) $(action).onclick = () => operate(action);
  $("train").onclick = async () => {
    training = true;
    $("train").disabled = true;
    try {
      const selfPlay = $("mode").value === "dqn8";
      await savePendingMatch();
      data.strengthWeights = await readStrengthWeights();
      for (let i = 0; i < 5; i++) {
        $("training").textContent = (selfPlay ? "八席自博弈" : "DQN 对七席规则 AI") + " · " + (i + 1) + " / 5";
        await new Promise(resolve => setTimeout(resolve, 25));
        dqnLobby.train((Number($("seed").value) + 10000 + dqnLobby.games) >>> 0, selfPlay,
          selfPlay ? record => { pendingMatch = record; } : undefined);
        await savePendingMatch();
      }
      const updates = dqnLobby.agents.reduce((total, agent) => total + agent.updates, 0);
      const placements = dqnLobby.agents.map((agent, index) => {
        const last = agent.placements.at(-1);
        return last ? (index + 1) + "号 #" + last : null;
      }).filter(Boolean);
      $("training").textContent = "累计 " + dqnLobby.games + " 局 · 参数更新批次 " + updates
        + " · 各席最近名次 " + placements.join(" / ") + (selfPlay ? " · 本批 5 局已保存" : "");
    } catch (error) {
      $("training").textContent = "训练中断 · " + error.message;
    } finally {
      training = false;
      $("train").disabled = false;
    }
  };
  render();
}

start();
