import {boardColumns} from "./game.mjs";

export const costs = ["", "#9c9eaf", "#61d2a6", "#66a9f2", "#c182ed", "#f6c56f", "", "#ffe5ac"];

export function card(unit, location, stars, action, editable, readOnly = false) {
  const isShop = location === "shop";
  const button = document.createElement(readOnly ? "span" : "button");
  button.className = isShop ? "shop-card" : "piece";
  button.style.setProperty("--cost", costs[unit.cost]);
  if (readOnly) button.setAttribute("role", "img");
  else button.disabled = !editable;
  button.title = isShop ? "买入 " + unit.name + " · " + unit.cost + " 金" : editable ? "拖拽移动 · 点击出售 " + unit.name : unit.name;
  button.setAttribute("aria-label", isShop ? "买入 " + unit.name + " · " + unit.cost + " 金" :
    unit.name + " · " + stars + " 星 · " + unit.cost + " 费");
  const image = document.createElement("img");
  image.src = isShop ? unit.art : unit.icon;
  image.alt = "";
  const portrait = document.createElement("span");
  portrait.className = "portrait";
  portrait.append(image);
  const caption = document.createElement("span");
  caption.className = "caption";
  const name = document.createElement("strong");
  name.textContent = unit.name;
  const price = document.createElement("span");
  price.className = "price";
  price.textContent = isShop ? unit.cost + " 金" : unit.cost + " 费";
  caption.append(name, price);
  button.append(portrait, caption);
  if (!isShop) {
    const level = document.createElement("span");
    level.className = "stars";
    level.textContent = "★".repeat(stars);
    button.append(level);
  }
  button.onclick = action;
  return button;
}

export function createSlots(zone, count) {
  return Array.from({length: count}, (_, index) => {
    const cell = document.createElement("div");
    cell.className = "unit-slot " + (zone === "board" ? "hex" : "bench-slot");
    if (zone === "board") {
      const row = Math.floor(index / boardColumns);
      cell.classList.toggle("hex-overlap", row > 0);
      cell.classList.toggle("hex-offset", row % 2 === 1);
    }
    cell.dataset.zone = zone;
    cell.dataset.slot = index;
    return cell;
  });
}

export function unitPiece(data, unit, zone, action, editable, readOnly = false) {
  const button = card(data.champions[unit.id], zone, unit.stars, action, editable, readOnly);
  if (unit.items.length) {
    const icons = document.createElement("span");
    icons.className = "equipped-icons";
    for (const id of unit.items) {
      const image = document.createElement("img");
      image.src = data.items[id].icon;
      image.alt = data.items[id].name;
      icons.append(image);
    }
    button.append(icons);
    button.title += " · " + unit.items.map(id => data.items[id].name).join("、");
    if (readOnly) button.setAttribute("aria-label", button.getAttribute("aria-label") + " · " + unit.items.map(id => data.items[id].name).join("、"));
  }
  return button;
}
