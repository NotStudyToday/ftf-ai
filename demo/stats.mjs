import {summarizeRankings} from "./rankings.mjs";
import {createSlots, unitPiece} from "./board-view.mjs";
import {boardSize} from "./game.mjs";
import {loadData} from "./data.mjs";
import {equipmentWeights} from "./equipment.mjs";

const $ = id => document.getElementById(id);
const pageSize = 25;
const pageKind = document.body.dataset.page;
const queryParams = new URLSearchParams(location.search);
const filters = [["patch", "patch"], ["model", "modelVersion"], ["run", "runId"]];
let matches = [];
let data;
let selected;
let request = 0;
let rankings;
let rankLimit = 25;
let statsSeat = 0;
let weights;
const weightKinds = {unit: "champions", activeTrait: "traits", item: "items"};

function el(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function options(id, values, all) {
  const select = $(id);
  const previous = select.value;
  const items = values.map(([value, label]) => new Option(label, value));
  if (all) items.unshift(new Option(all, ""));
  select.replaceChildren(...items);
  if (items.some(item => item.value === previous)) select.value = previous;
}

function row(values) {
  const tr = el("tr");
  tr.append(...values.map(value => el("td", value)));
  return tr;
}

const seatName = seat => (seat + 1) + " 号";
const playerName = seat => "选手" + (seat + 1) + "号";
const format = number => number.toLocaleString("zh-CN");
const oneDecimal = number => number.toFixed(1);
const average = (total, count) => count ? oneDecimal(total / count) : "—";
const percentage = (count, total) => total ? oneDecimal(count * 100 / total) + "%" : "—";

function renderPlayerStats(list) {
  const run = $("run").value;
  const batch = list.filter(match => match.runId === run)
    .sort((a, b) => (a.trainingGame && b.trainingGame ? a.trainingGame - b.trainingGame : 0)
      || a.recordedAt.localeCompare(b.recordedAt) || a.seed - b.seed);
  $("seat-stats").replaceChildren(...Array.from({length: 8}, (_, seat) => {
    const players = batch.flatMap(match => match.players.filter(player => player.seat === seat));
    const total = players.length;
    const tr = row(["", average(players.reduce((sum, player) => sum + player.placement, 0), total),
      percentage(players.filter(player => player.placement === 1).length, total),
      percentage(players.filter(player => player.placement <= 4).length, total)]);
    const button = el("button", playerName(seat), "placement");
    button.type = "button";
    button.disabled = !total;
    button.setAttribute("aria-pressed", String(Boolean(total) && seat === statsSeat));
    button.onclick = () => {
      statsSeat = seat;
      for (const other of $("seat-stats").querySelectorAll("button")) {
        other.setAttribute("aria-pressed", String(other === button));
      }
      renderPlayerDetail(batch);
    };
    tr.cells[0].append(button);
    return tr;
  }));
  renderPlayerDetail(batch);
}

function renderPlayerDetail(batch) {
  const games = batch.flatMap((match, index) => {
    const player = match.players.find(entry => entry.seat === statsSeat);
    return player ? [{match, index, player}] : [];
  });
  $("player-detail").hidden = !games.length;
  const ranks = games.map(({player}) => player.placement);
  const windowSize = Math.min(10, Math.floor(ranks.length / 2));
  const mean = values => average(values.reduce((sum, rank) => sum + rank, 0), values.length);
  $("player-trend").textContent = windowSize
    ? playerName(statsSeat) + " · 最初 " + windowSize + " 局平均第 " + mean(ranks.slice(0, windowSize))
      + " 名 · 最近 " + windowSize + " 局平均第 " + mean(ranks.slice(-windowSize)) + " 名"
    : games.length ? playerName(statsSeat) + " · 仅有 1 局" : "请选择有对局记录的训练批次。";
  if (!games.length) return;
  const {lineup} = summarizeRankings(games.map(({player}) => ({players: [player]})), data);
  const lineups = lineup.sort((a, b) => b.count - a.count || a.id.localeCompare(b.id)).slice(0, 5);
  $("player-lineups").replaceChildren(...lineups.map(entry => {
    const line = el("div", undefined, "player-lineup");
    line.append(rankingIcons(entry.lineup), el("span", entry.count + " 局"));
    return line;
  }));
  if (!lineups.length) $("player-lineups").textContent = "暂无上阵阵容";
  $("player-games").replaceChildren(...games.map(({match, index, player}, i) => {
    const tr = row([index + 1, "", player.placement, mean(ranks.slice(Math.max(0, i - 9), i + 1))]);
    const button = el("button", match.seed, "placement");
    button.type = "button";
    button.onclick = () => {
      location.href = "./matches.html?" + new URLSearchParams({match: match.matchId, player: player.seat});
    };
    tr.cells[1].append(button);
    return tr;
  }));
}

function summary(list) {
  let rounds = 0, seatResults = 0, damage = 0, losses = 0;
  const stages = new Map();
  for (const match of list) {
    for (const round of match.rounds) {
      const stage = stages.get(round.stage) ?? {damage: 0, losses: 0};
      stage.damage += round.damage;
      stage.losses += round.losses;
      stages.set(round.stage, stage);
      rounds++;
      seatResults += round.seatResults;
      damage += round.damage;
      losses += round.losses;
    }
  }
  $("metrics").replaceChildren(...[
    ["归档对局", format(list.length)], ["PvP 回合", format(rounds)],
    ["席位战斗结果", format(seatResults)], ["败方平均扣血", average(damage, losses)]
  ].map(([label, value]) => {
    const card = el("article", undefined, "panel metric");
    card.append(el("p", label), el("strong", value));
    return card;
  }));
  renderPlayerStats(list);
  const chart = [...stages].sort(([a], [b]) => a - b)
    .map(([stage, values]) => [stage, values.losses ? values.damage / values.losses : 0]);
  const max = Math.max(1, ...chart.map(([, mean]) => mean));
  $("damage-chart").replaceChildren(...chart.map(([stage, mean]) => {
    const line = el("div", undefined, "bar-row");
    const track = el("div", undefined, "bar-track");
    const fill = el("div", undefined, "bar-fill");
    fill.style.width = mean / max * 100 + "%";
    track.append(fill);
    line.append(el("span", "阶段 " + stage), track, el("strong", oneDecimal(mean)));
    return line;
  }));
}

function rankingIcons(lineup) {
  const icons = el("div", undefined, "rank-lineup");
  for (const id of lineup) {
    const unit = data.champions[id];
    if (!unit) continue;
    const icon = el("img");
    icon.src = unit.icon;
    icon.alt = unit.name;
    icon.title = unit.name;
    icon.loading = "lazy";
    icons.append(icon);
  }
  return icons;
}

function renderRankings() {
  if (!rankings) return;
  const view = $("rank-view").value;
  const sort = $("rank-sort").value;
  const query = $("rank-search").value.trim().toLowerCase();
  const unitView = view === "unit";
  const kind = weightKinds[view];
  const catalog = data[kind];
  const displayName = entry => kind ? (catalog[entry.id]?.name ?? entry.id)
    : (data.traits[entry.main]?.name ?? "无主羁绊");
  $("rank-name").textContent = {unit: "棋子", activeTrait: "羁绊", item: "装备", trait: "主羁绊", lineup: "阵容"}[view];
  $("rank-extra").textContent = unitView ? "星级次数" : view === "trait" ? "最常见阵容" : "棋子组合";
  $("rank-extra").hidden = kind && !unitView;
  $("rank-weight").hidden = !kind;
  const entries = new Map(rankings[view].map(entry => [entry.id, entry]));
  if (kind) for (const id of Object.keys(view === "item" ? equipmentWeights.effects : catalog)) {
    if (!entries.has(id)) entries.set(id, {id, count: 0, rank: 0, top4: 0, first: 0, stars: [0, 0, 0]});
  }
  const rows = [...entries.values()].filter(entry => {
    if (!query) return true;
    const names = [displayName(entry), ...[...(entry.memberIds ?? entry.lineup ?? [])].map(id => data.champions[id]?.name)];
    return names.some(name => name?.toLowerCase().includes(query));
  });
  const order = (a, b) => {
    if (!a.count || !b.count) return Number(b.count > 0) - Number(a.count > 0);
    if (sort === "placement") return a.rank / a.count - b.rank / b.count;
    if (sort === "top4" || sort === "first") return b[sort] / b.count - a[sort] / a.count;
    return b.count - a.count;
  };
  rows.sort((a, b) => order(a, b) || b.count - a.count || displayName(a).localeCompare(displayName(b), "zh-CN"));
  const pct = (count, total) => total ? oneDecimal(100 * count / total) + "%" : "—";
  $("rank-status").textContent = "样本 " + format(rankings.samples)
    + " 个席位的最后一轮 PvP · 登场率按席位计 · "
    + ({unit: "同名棋子按最高星级计一次", activeTrait: "每位选手的同一激活羁绊计一次",
      item: "每位选手的同名上阵装备计一次", trait: "按激活羁绊覆盖的棋子数判定主羁绊", lineup: "按上阵棋子组合统计"}[view])
    + " · 共 " + format(rows.length) + " 条";
  $("rank-rows").replaceChildren(...rows.slice(0, rankLimit).map(entry => {
    const tr = row(["", format(entry.count), pct(entry.count, rankings.samples), average(entry.rank, entry.count),
      pct(entry.top4, entry.count), pct(entry.first, entry.count), ""]);
    const label = el("span", undefined, "rank-label");
    const iconURL = kind ? catalog[entry.id]?.icon : data.traits[entry.main]?.icon;
    if (iconURL) {
      const icon = el("img", undefined, "rank-emblem");
      icon.src = iconURL;
      icon.alt = "";
      icon.loading = "lazy";
      label.append(icon);
    }
    label.append(el("span", displayName(entry)));
    tr.firstElementChild.append(label);
    if (unitView) tr.lastElementChild.append(el("span", entry.stars.map((count, i) => (i + 1) + "★ " + count).join(" · "), "rank-unit-meta"));
    else if (!kind) tr.lastElementChild.append(rankingIcons(entry.lineup));
    else tr.lastElementChild.remove();
    if (kind) tr.insertCell().append(weightEditor(kind, entry.id, displayName(entry)));
    return tr;
  }));
  $("rank-more").hidden = rankLimit >= rows.length;
}

function weightEditor(kind, id, name) {
  const input = el("input", undefined, "rank-weight");
  input.type = "number";
  input.min = "0";
  input.step = "any";
  input.required = true;
  input.disabled = !weights || (kind === "items" && !Object.hasOwn(equipmentWeights.effects, id));
  input.setAttribute("aria-label", name + "强度权重");
  input.value = weights?.[kind]?.[id] ?? 1;
  input.onchange = async () => {
    if (!input.reportValidity()) return;
    input.disabled = true;
    try {
      const response = await fetch("/api/battle-weights", {
        method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({kind, id, value: input.valueAsNumber})
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      (weights[kind] ??= {})[id] = input.valueAsNumber;
      $("weight-status").textContent = name + "权重已保存 · 新开对局和训练将采用该配置";
    } catch (error) {
      input.value = weights[kind]?.[id] ?? 1;
      $("weight-status").textContent = "权重保存失败 · " + error.message;
    } finally {
      input.disabled = false;
    }
  };
  return input;
}

function filtered() {
  const query = $("match-search")?.value.trim().toLowerCase();
  const seat = $("match-player")?.value;
  return matches.filter(match => filters.every(([control, field]) => !$(control).value || match[field] === $(control).value)
    && (!query || String(match.seed).includes(query) || match.matchId.toLowerCase().includes(query))
    && (!seat || match.players.some(player => player.seat === Number(seat))));
}

function renderPage(resetPage = false) {
  const list = filtered();
  if (pageKind === "players") return summary(list);
  if (pageKind === "rankings") {
    rankings = summarizeRankings(list, data);
    rankLimit = 25;
    return renderRankings();
  }
  options("page", Array.from({length: Math.max(1, Math.ceil(list.length / pageSize))}, (_, i) => [String(i + 1), i + 1]));
  if (resetPage) $("page").value = "1";
  const offset = (Number($("page").value) - 1) * pageSize;
  const page = list.slice(offset, offset + pageSize);
  $("matches").replaceChildren(...page.map(match => {
    const button = el("button", undefined, "match-row");
    button.type = "button";
    button.dataset.match = match.matchId;
    button.setAttribute("aria-pressed", String(selected?.matchId === match.matchId));
    const winner = match.players.find(player => player.placement === 1);
    button.append(el("strong", "种子 " + match.seed + " · " + seatName(winner.seat) + "第一"),
      el("small", match.patch + " · " + match.rounds.length + " 轮 · " + new Date(match.recordedAt).toLocaleString("zh-CN")));
    const seat = $("match-player").value;
    if (seat !== "") {
      const player = match.players.find(entry => entry.seat === Number(seat));
      button.append(el("small", playerName(player.seat) + " · 第 " + player.placement + " 名"));
    }
    button.onclick = () => openMatch(match);
    return button;
  }));
  if (!page.length) $("matches").append(el("p", "没有符合条件的对局", "muted"));
}

function displayBoard(round, seat) {
  const board = round.boards.find(entry => entry.seat === seat);
  const result = round.results.find(entry => entry.seat === seat);
  const opponent = round.boards.find(entry => entry.seat === result?.opponent);
  const slots = createSlots("board", boardSize * 2);
  for (const [snapshot, upper] of [[opponent, true], [board, false]]) {
    for (const unit of snapshot?.units ?? []) {
      if (!Number.isInteger(unit.slot) || unit.slot < 0 || unit.slot >= boardSize) continue;
      // Both archives use the owning player's orientation. Rotate the opponent into the shared view.
      const index = upper ? boardSize - 1 - unit.slot : boardSize + unit.slot;
      const slot = slots[index];
      if (data.champions[unit.id]) slot.append(unitPiece(data, unit, "board", null, false, true));
      else slot.append(el("span", unit.id));
    }
  }
  slots.forEach((slot, index) => slot.classList.add(index < boardSize ? "duel-upper" : "duel-lower"));
  $("preview-board").replaceChildren(...slots);

  function side(id, title, snapshot) {
    const lineup = snapshot ? (snapshot.units.length ? snapshot.units.length + " 枚棋子" : "本轮未上阵棋子") : "无快照";
    const label = $(id);
    label.replaceChildren(el("strong", title), el("span", lineup));
    const icons = el("span", undefined, "duel-traits");
    for (const trait of snapshot?.traits ?? []) {
      const info = data.traits[trait.id];
      if (!info?.icon) continue;
      const badge = el("span", undefined, "duel-trait");
      badge.title = info.name;
      const icon = el("img");
      icon.src = info.icon;
      icon.alt = info.name;
      const threshold = info.thresholds[trait.level] ?? trait.count;
      badge.append(icon, el("strong", threshold));
      icons.append(badge);
    }
    if (icons.childElementCount) label.append(icons);
  }

  side("opponent-lineup", opponent ? "上方 · " + playerName(opponent.seat) + (result.mirror ? "（镜像）" : "") : "上方对手", opponent);
  side("preview-lineup", "下方 · " + playerName(seat), board);
  $("duel-note").textContent = board?.units.length === 0 && opponent?.units.length === 0
    ? "双方均空场，本局规则随机判胜负。" : "";
  for (const button of $("placements").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(Number(button.dataset.seat) === seat));
  }
}

async function openMatch(match, preferredSeat = $("match-player").value) {
  const token = ++request;
  selected = match;
  for (const button of $("matches").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.match === match.matchId));
  }
  $("match-content").hidden = true;
  $("match-json").hidden = true;
  $("match-title").textContent = "对局 " + match.seed;
  $("match-status").textContent = "正在读取对局…";
  try {
    const path = "./self-play-data/" + encodeURIComponent(match.matchId) + ".json";
    const response = await fetch(path);
    if (!response.ok) throw new Error("HTTP " + response.status);
    const record = await response.json();
    if (token !== request) return;
    $("match-json").href = path;
    $("match-json").hidden = false;
    $("match-status").textContent = "补丁 " + record.patch + " · " + record.modelVersion
      + " · " + record.battleConfig.version;
    $("round-select").value = "";
    $("board-select").value = "";
    options("round-select", record.rounds.map((round, i) => [String(i), round.stage + "-" + round.round]));
    $("placements").replaceChildren(...[...record.players].sort((a, b) => a.placement - b.placement)
      .map(player => {
        const latest = record.rounds.findLastIndex(round => round.boards.some(board => board.seat === player.seat));
        const finalRound = record.rounds[latest];
        const finalBoard = finalRound?.boards.find(board => board.seat === player.seat);
        const lastCombat = player.lastCombat ?? finalRound;
        const status = player.hp <= 0 ? "淘汰于 " : "存活至 ";
        const rank = "①②③④⑤⑥⑦⑧"[player.placement - 1] ?? String(player.placement);
        const standing = row([rank, "", "", lastCombat ? status + lastCombat.stage + "-" + lastCombat.round : "无回合记录"]);
        const button = el("button", playerName(player.seat), "placement");
        button.type = "button";
        button.dataset.seat = player.seat;
        button.disabled = latest < 0;
        button.onclick = () => {
          $("round-select").value = String(latest);
          showRound(player.seat);
        };
        standing.cells[1].append(button);
        const lineup = standing.cells[2];
        if (finalBoard?.units.length) lineup.append(rankingIcons(finalBoard.units.map(unit => unit.id)));
        else lineup.textContent = finalBoard ? "空场" : "无阵容记录";
        return standing;
      }));
    const showRound = (preferredSeat = Number($("board-select").value)) => {
      const round = record.rounds[Number($("round-select").value)];
      $("round-caption").textContent = round.stage + "-" + round.round + " 当轮战斗结算 · " + round.results.length + " 位选手";
      options("board-select", round.boards.map(board => [String(board.seat), playerName(board.seat)]));
      if (round.boards.some(board => board.seat === preferredSeat)) $("board-select").value = String(preferredSeat);
      $("round-results").replaceChildren(...round.results
        .slice().sort((a, b) => a.seat - b.seat).map(result => {
          const board = round.boards.find(entry => entry.seat === result.seat);
          return row([playerName(result.seat), playerName(result.opponent) + (result.mirror ? "（镜像）" : ""),
            result.outcome === "win" ? "胜" : "负", board.units.length ? board.units.length + " 枚" : "空场", board.hp + " → " + result.hpAfter + "（−" + result.damage + "）",
            Number.isFinite(result.rating) ? oneDecimal(result.rating) : "—"]);
        }));
      $("board-select").onchange = () => displayBoard(round, Number($("board-select").value));
      displayBoard(round, Number($("board-select").value));
    };
    $("round-select").onchange = () => showRound();
    const preferred = [...$("placements").querySelectorAll("button")]
      .find(button => button.dataset.seat === String(preferredSeat) && !button.disabled);
    if (preferred) preferred.click();
    else showRound();
    $("match-content").hidden = false;
  } catch (error) {
    if (token === request) $("match-status").textContent = "对局读取失败 · " + error.message;
  }
}

async function refresh() {
  $("refresh").disabled = true;
  try {
    if (!data) data = await loadData(async path => {
      const response = await fetch(path);
      if (!response.ok) throw new Error(path + " · HTTP " + response.status);
      return response.json();
    });
    const response = await fetch("/api/self-play/matches");
    if (!response.ok) throw new Error("HTTP " + response.status);
    const body = await response.json();
    matches = body.matches;
    if (pageKind === "rankings") {
      try {
        const config = await fetch("/api/battle-weights", {cache: "no-store"});
        if (!config.ok) throw new Error("HTTP " + config.status);
        weights = await config.json();
        $("weight-status").textContent = "修改后自动保存 · 默认 1";
      } catch (error) {
        weights = undefined;
        $("weight-status").textContent = "无法读取权重 · " + error.message;
      }
    }
    const firstLoad = !$("run").options.length;
    for (const [control, field] of filters) {
      options(control, [...new Set(matches.map(match => match[field]))]
        .map(value => [value, control === "run" ? value.slice(0, 8) : value]), "全部");
    }
    const linked = firstLoad && matches.find(match => match.matchId === queryParams.get("match"));
    if (firstLoad && matches.length) $("run").value = (linked || matches[0]).runId;
    if (linked && $("match-search")) $("match-search").value = linked.matchId;
    $("stats-status").textContent = "已读入 " + matches.length + " 局" + (body.skipped ? "，跳过 " + body.skipped + " 份无法读取的文件" : "");
    renderPage();
    if (pageKind === "matches") await syncMatch();
  } catch (error) {
    $("stats-status").textContent = "读取失败 · " + error.message + "。请用 python demo/serve.py 启动本地服务。";
  } finally {
    $("refresh").disabled = false;
  }
}

async function syncMatch(reopen = false) {
  if (reopen || !filtered().some(match => match.matchId === selected?.matchId)) {
    const current = reopen && filtered().find(match => match.matchId === selected?.matchId);
    const first = filtered()[0];
    if (current || first) await openMatch(current || first);
    else {
      request++;
      selected = undefined;
      $("match-title").textContent = "对局明细";
      $("match-content").hidden = true;
      $("match-json").hidden = true;
      $("match-status").textContent = "请选择一局";
    }
  }
}
function updateFilters() {
  renderPage(true);
  if (pageKind === "matches") syncMatch();
}
for (const [control] of filters) $(control).onchange = updateFilters;
if (pageKind === "matches") {
  options("match-player", Array.from({length: 8}, (_, seat) => [String(seat), playerName(seat)]), "全部");
  const linkedSeat = queryParams.get("player");
  if (/^[0-7]$/.test(linkedSeat ?? "")) $("match-player").value = linkedSeat;
  $("page").onchange = () => renderPage();
  $("match-search").oninput = updateFilters;
  $("match-player").onchange = () => {
    renderPage(true);
    syncMatch(true);
  };
}
if (pageKind === "rankings") {
  for (const id of ["rank-view", "rank-sort", "rank-search"]) $(id).oninput = () => {
    rankLimit = 25;
    renderRankings();
  };
  $("rank-more").onclick = () => {
    rankLimit += 25;
    renderRankings();
  };
}
$("refresh").onclick = refresh;
refresh();
