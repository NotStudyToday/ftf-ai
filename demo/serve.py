"""Run the demo and write completed self-play matches as individual JSON files."""
from functools import lru_cache, partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from math import isfinite
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock
from uuid import UUID

ROOT = Path(__file__).resolve().parent.parent
ARCHIVE = ROOT / "demo" / "self-play-data"
WEIGHTS = ARCHIVE / "battle-weights.json"
WEIGHTS_API = "/api/battle-weights"
WEIGHTS_LOCK = Lock()


def read_weights():
    if WEIGHTS.exists():
        return json.loads(WEIGHTS.read_text(encoding="utf-8"))
    return {}


@lru_cache(maxsize=8192)
def match_summary(path, modified_at):
    record = json.loads(path.read_text(encoding="utf-8"))
    rounds = []
    final_boards = {}
    for round in record["rounds"]:
        for board in round["boards"]:
            final_boards[board["seat"]] = {
                "units": [{key: unit[key] for key in ("id", "stars", "items")} for unit in board["units"]],
                "traits": board["traits"]
            }
        losses = [result["damage"] for result in round["results"] if result["outcome"] == "loss"]
        rounds.append({
            "stage": round["stage"], "round": round["round"], "damage": sum(losses),
            "losses": len(losses), "seatResults": len(round["results"])
        })
    return {
        "matchId": record["matchId"], "runId": record["runId"], "seed": record["seed"],
        "patch": record["patch"], "modelVersion": record["modelVersion"],
        "recordedAt": record["recordedAt"],
        "trainingGame": record.get("trainingGame"),
        "players": [{**player, "finalBoard": final_boards.get(player["seat"])} for player in record["players"]],
        "rounds": rounds
    }


class DemoHandler(SimpleHTTPRequestHandler):
    def send_json(self, value):
        payload = json.dumps(value, allow_nan=False).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        if self.path == WEIGHTS_API:
            try:
                self.send_json(read_weights())
            except (OSError, ValueError):
                self.send_error(500, "Could not read battle weights")
            return
        if self.path != "/api/self-play/matches":
            super().do_GET()
            return
        matches = []
        skipped = 0
        for path in ARCHIVE.glob("*.json"):
            if path == WEIGHTS:
                continue
            try:
                if str(UUID(path.stem)) != path.stem:
                    continue
                summary = match_summary(path, path.stat().st_mtime_ns)
                if summary["matchId"] != path.stem:
                    raise ValueError("Mismatched match ID")
                matches.append(summary)
            except (OSError, ValueError, KeyError, TypeError):
                skipped += 1
        matches.sort(key=lambda match: match["recordedAt"], reverse=True)
        payload = json.dumps({"matches": matches, "skipped": skipped}).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)

    def do_POST(self):
        if self.path == WEIGHTS_API:
            self.save_weight()
            return
        if self.path != "/api/self-play/matches":
            self.send_error(404)
            return
        if self.headers.get_content_type() != "application/json":
            self.send_error(415)
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 16 * 1024 * 1024:
                self.send_error(413)
                return
            record = json.loads(self.rfile.read(size))
            match_id = str(UUID(record["matchId"]))
            players = record["players"]
            if (record["mode"] != "eight-dqn-self-play" or record["schemaVersion"] != 1
                or sorted(player["placement"] for player in players) != list(range(1, 9))
                or not record["rounds"]):
                raise ValueError("Invalid match record")
        except (ValueError, KeyError, TypeError, AttributeError):
            self.send_error(400, "Invalid match record")
            return

        ARCHIVE.mkdir(parents=True, exist_ok=True)
        path = ARCHIVE / (match_id + ".json")
        temporary = None
        try:
            with NamedTemporaryFile(mode="w", encoding="utf-8", dir=ARCHIVE, delete=False) as output:
                temporary = Path(output.name)
                json.dump(record, output, ensure_ascii=False, indent=2, allow_nan=False)
                output.write("\n")
            temporary.replace(path)
        except (OSError, ValueError):
            self.send_error(500, "Could not archive match")
            return
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)
        payload = json.dumps({"file": "/demo/self-play-data/" + path.name}).encode("utf-8")
        self.send_response(201)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def save_weight(self):
        if self.headers.get_content_type() != "application/json":
            self.send_error(415)
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 4096:
                self.send_error(413)
                return
            entry = json.loads(self.rfile.read(size))
            kind, entity, value = entry["kind"], entry["id"], entry["value"]
            if (kind not in ("champions", "traits", "items") or not isinstance(entity, str)
                or not 0 < len(entity) <= 160 or not entity.isascii()
                or not entity.replace("_", "").isalnum()
                or type(value) not in (int, float) or not isfinite(value) or value < 0):
                raise ValueError("Invalid weight")
        except (ValueError, KeyError, TypeError, OverflowError):
            self.send_error(400, "Invalid battle weight")
            return
        temporary = None
        try:
            with WEIGHTS_LOCK:
                weights = read_weights()
                entries = weights.setdefault(kind, {})
                if value == 1:
                    entries.pop(entity, None)
                else:
                    entries[entity] = value
                ARCHIVE.mkdir(parents=True, exist_ok=True)
                with NamedTemporaryFile(mode="w", encoding="utf-8", dir=ARCHIVE, delete=False) as output:
                    temporary = Path(output.name)
                    json.dump(weights, output, indent=2, allow_nan=False)
                    output.write("\n")
                temporary.replace(WEIGHTS)
            self.send_json({"value": value})
        except (OSError, ValueError):
            self.send_error(500, "Could not save battle weight")
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)


if __name__ == "__main__":
    handler = partial(DemoHandler, directory=ROOT)
    with ThreadingHTTPServer(("127.0.0.1", 8765), handler) as server:
        print("S19 demo: http://127.0.0.1:8765/demo/", flush=True)
        server.serve_forever()
