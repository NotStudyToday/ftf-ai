"""Mirror the published TFT S19 sources into the directory containing this script."""
import concurrent.futures
import csv
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import sys
import threading
import tarfile
import time
from urllib.parse import quote

import requests

ROOT = Path(__file__).resolve().parent
if os.name == "nt":
    ROOT = Path(r"\\?" + os.sep + str(ROOT))
RAW = "https://raw.communitydragon.org"
CLIENT = "https://explore.communitydragon.org/tft/19.1.0"
LOCAL = threading.local()

def session():
    if not hasattr(LOCAL, "session"):
        LOCAL.session = requests.Session()
        LOCAL.session.headers["User-Agent"] = "curl/8.18.0"
    return LOCAL.session

def fetch(job):
    source, rel, size = job
    path = ROOT / rel
    valid = path.is_file() and (path.stat().st_size == size if size is not None else path.stat().st_size > 0)
    if valid:
        return rel, path.stat().st_size, ""
    temp = path.with_name(path.name + ".part")
    error = ""
    for attempt in range(3):
        try:
            with session().get(source, stream=True, timeout=(8, 25)) as response:
                response.raise_for_status()
                if "text/html" in response.headers.get("Content-Type", "") and not path.name.endswith((".html", ".htm")):
                    raise ValueError("unexpected HTML response")
                path.parent.mkdir(parents=True, exist_ok=True)
                with temp.open("wb") as output:
                    for chunk in response.iter_content(256 * 1024):
                        output.write(chunk)
                actual = temp.stat().st_size
                if size is not None and size != actual:
                    raise ValueError(f"expected {size} bytes, received {actual}")
                temp.replace(path)
                return rel, actual, ""
        except (requests.RequestException, OSError, ValueError) as exc:
            temp.unlink(missing_ok=True)
            error = str(exc)
            if isinstance(exc, requests.HTTPError) and exc.response.status_code in (403, 404, 410):
                break
            time.sleep(attempt + 1)
    return rel, 0, error

def run(label, jobs, workers=24):
    jobs = list(dict.fromkeys(jobs))
    print(label, "planned", len(jobs), flush=True)
    manifest = ROOT / f"{label}-manifest.tsv"
    good = count = total = 0
    with manifest.open("w", encoding="utf-8", newline="") as log, concurrent.futures.ThreadPoolExecutor(workers) as pool:
        log.write("path\tbytes\tstatus\n")
        pending = iter(jobs)
        active = {pool.submit(fetch, job) for job in [next(pending, None) for _ in range(workers * 2)] if job}
        while active:
            done, active = concurrent.futures.wait(active, return_when=concurrent.futures.FIRST_COMPLETED)
            for future in done:
                path, size, error = future.result()
                log.write(f"{path}\t{size}\t{error or 'ok'}\n")
                count += 1
                good += not error
                total += size
                if count % 500 == 0:
                    log.flush()
                    print(label, count, good, total, flush=True)
                job = next(pending, None)
                if job:
                    active.add(pool.submit(fetch, job))
    print(label, "done", count, good, total, flush=True)

def item(base, prefix, path, size=None):
    parts = PurePosixPath(path).parts
    if any(p in ("/", "..") or "\\" in p or ":" in p for p in parts):
        raise ValueError(path)
    return f"{base}/{quote(path, safe='/')}", f"{prefix}/{path}", size

def data():
    patch = RAW + "/16.24"
    prefix = "raw-16.24"
    run("raw-index", [item(patch, prefix, name)
                      for name in ("content-metadata.json", "cdragon/files.exported.txt")])
    index = (ROOT / prefix / "cdragon/files.exported.txt").read_text(encoding="utf-8").splitlines()
    selected = [p for p in index if re.search(
        r"tft19|tft[_-]?(set[_-]?)?19[^0-9]|(?:^|/)set_19(?:/|$)|prismatic[_-]?tour", p
    )]
    run("raw-assets", (item(patch, prefix, p) for p in sorted(selected)))

def riot():
    base = "https://ddragon.leagueoflegends.com"
    prefix = "riot-ddragon-16.24.1"
    url = base + "/cdn/dragontail-16.24.1.tgz"
    manifest = ROOT / "riot-tft-manifest.tsv"
    with session().get(url, stream=True, timeout=(15, 60)) as response:
        response.raise_for_status()
        with tarfile.open(fileobj=response.raw, mode="r|gz") as archive, manifest.open("w", encoding="utf-8") as log:
            log.write("path\tbytes\tstatus\n")
            count = 0
            total = 0
            for member in archive:
                parts = PurePosixPath(member.name).parts
                if not member.isfile() or not any(part.lower().startswith("tft-") for part in parts):
                    continue
                _, rel, _ = item(base, prefix, member.name)
                path = ROOT / rel
                path.parent.mkdir(parents=True, exist_ok=True)
                temp = path.with_name(path.name + ".part")
                with archive.extractfile(member) as source, temp.open("wb") as output:
                    shutil.copyfileobj(source, output, 256 * 1024)
                if temp.stat().st_size != member.size:
                    raise ValueError(f"truncated tar member: {member.name}")
                temp.replace(path)
                log.write(f"{rel}\t{member.size}\tok\n")
                count += 1
                total += member.size
                if count % 500 == 0:
                    log.flush()
                    print("riot-tft", count, total, flush=True)
    print("riot-tft done", count, total, flush=True)


def client():
    prefix = "tft-client-19.1.0"
    run("client-index", [item(CLIENT, prefix, "cdragon/export.json", 1093),
                         item(CLIENT, prefix, "cdragon/files.exported.txt", 23740141)])
    folder = ROOT / prefix
    index = (folder / "cdragon/files.exported.txt").read_text(encoding="utf-8").splitlines()
    metadata = json.loads((folder / "cdragon/export.json").read_bytes())
    assert len(set(index)) == metadata["files"]
    print("client source files",len(index),"declared bytes",metadata["bytes"],flush=True)
    def priority(path):
        if path.endswith((".json", ".ini")):
            return 0
        if path.startswith("ui_19/") or re.search(r"/(?:set_19|ui_19|set19playflow)/", path):
            return 1
        if path.startswith("set_19/"):
            return 2
        return 3

    phases = ("client-data", "client-season", "client-set19", "client-shared")
    for rank, label in enumerate(phases):
        paths = (path for path in index if priority(path) == rank)
        run(label, (item(CLIENT, prefix, path, 0 if path == "fastcook.txt" else None)
                    for path in paths), 48)
    return verify()

def tagged():
    prefix = "tft-client-19.1.0"
    index = (ROOT / prefix / "cdragon/files.exported.txt").read_text(encoding="utf-8").splitlines()
    pattern = re.compile(r"set[_-]?19(?![0-9])|season[_-]?19(?![0-9])|prismatic[_-]?tour|tft[_-]?19(?![0-9])")
    paths = (path for path in index if pattern.search(path))
    run("client-tagged", (item(CLIENT, prefix, path) for path in paths), 16)

def verify():
    folder = ROOT / "tft-client-19.1.0"
    index = (folder / "cdragon/files.exported.txt").read_text(encoding="utf-8").splitlines()
    published = json.loads((folder / "cdragon/export.json").read_bytes())
    recorded_sizes = {}
    for label in ("client-data", "client-season", "client-set19", "client-shared"):
        manifest = ROOT / f"{label}-manifest.tsv"
        if manifest.is_file():
            with manifest.open(encoding="utf-8", newline="") as log:
                for row in csv.DictReader(log, delimiter="\t"):
                    if row["status"] == "ok":
                        rel = row["path"].removeprefix("tft-client-19.1.0/")
                        recorded_sizes[rel] = int(row["bytes"])
    missing = []
    total = 0
    for rel in index:
        path = folder / rel
        try:
            length = path.stat().st_size
        except FileNotFoundError:
            missing.append(rel)
            continue
        expected = recorded_sizes.get(rel)
        if (expected is not None and length != expected) or (
            length == 0 and expected != 0 and rel != "fastcook.txt"
        ):
            missing.append(rel)
            continue
        total += length
    (ROOT / "client-missing.txt").write_text("\n".join(missing), encoding="utf-8")
    print(f"Client: {len(index) - len(missing)}/{len(index)} files, {total} bytes, "
          f"{len(missing)} missing or incomplete, source reports {published['bytes']} bytes")
    return int(bool(missing))

if __name__ == "__main__":
    result = {"data": data, "client": client, "tagged": tagged, "riot": riot, "verify": verify}[sys.argv[1]]()
    sys.exit(result or 0)
