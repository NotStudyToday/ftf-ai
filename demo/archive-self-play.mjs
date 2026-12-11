import {readFile} from "node:fs/promises";
import {loadData, readStrengthWeights} from "./data.mjs";
import {DqnLobby} from "./dqn.mjs";

const count = Number(process.argv[2] ?? 5);
const seed = Number(process.argv[3] ?? 1901);
if (!Number.isSafeInteger(count) || count < 1 || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
  throw new Error("Usage: node demo/archive-self-play.mjs [games] [initialization-seed]");
}

const data = await loadData(async path => JSON.parse(await readFile(new URL(path, import.meta.url), "utf8")));
data.strengthWeights = await readStrengthWeights("http://127.0.0.1:8765");
const lobby = new DqnLobby(data, seed);
for (let index = 0; index < count; index++) {
  let match;
  lobby.train((seed + 10000 + index) >>> 0, true, record => { match = record; });
  const response = await fetch("http://127.0.0.1:8765/api/self-play/matches", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify(match)
  });
  if (!response.ok) throw new Error("Archive returned HTTP " + response.status);
  const {file} = await response.json();
  console.log(index + 1, match.seed, match.rounds.length, file);
}
