"""Filesystem, checkpoint and API helpers used during dataset construction."""
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import urllib.error
import urllib.parse
import urllib.request


def dump(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + ".tmp")
    temp.write_text(json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
                    encoding="utf-8")
    temp.replace(path)


def bind_config(directory, config):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / "config.json"
    if path.exists() and json.loads(path.read_text(encoding="utf-8")) != config:
        raise ValueError(f"Configuration changed; use a new output directory: {directory}")
    dump(path, config)


def file_hash(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def load_env(path):
    """Read dotenv without shell expansion, execution or printing credentials."""
    if not path or not Path(path).is_file():
        return
    for line in Path(path).read_text(encoding="utf-8-sig").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:]
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        key, value = key.strip(), value.strip()
        if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", key):
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]
            os.environ.setdefault(key, value)


def endpoint(base):
    parsed = urllib.parse.urlsplit(base)
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ValueError("API base URL must not contain credentials, query or fragment")
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("Invalid API base URL")
    return base.rstrip("/") + "/chat/completions"


def api_call(url, key, payload, timeout):
    req = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"),
                                 headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            result = json.load(response)
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403):
            raise PermissionError(f"API authentication/access rejected (HTTP {exc.code})") from None
        raise RuntimeError(f"API HTTP {exc.code}; response body omitted") from None
    except (urllib.error.URLError, TimeoutError):
        raise RuntimeError("API transport failure or timeout") from None
    content = result["choices"][0]["message"]["content"]
    return content, result.get("usage"), result.get("model"), result.get("id")


@contextmanager
def campaign_lock(directory):
    """OS-released lock: a crashed process cannot leave a stale lock behind."""
    path = Path(directory) / 'campaign.lock'
    path.parent.mkdir(parents=True, exist_ok=True)
    stream = path.open('a+b')
    locked = False
    try:
        stream.seek(0, os.SEEK_END)
        if not stream.tell():
            stream.write(b'0'); stream.flush()
        stream.seek(0)
        try:
            if os.name == 'nt':
                import msvcrt
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise RuntimeError('This campaign is already running; use its existing process or another output directory.') from None
        locked = True
        yield
    finally:
        if locked:
            stream.seek(0)
            if os.name == 'nt':
                import msvcrt
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl
                fcntl.flock(stream.fileno(), fcntl.LOCK_UN)
        stream.close()
