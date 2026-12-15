#!/usr/bin/env python3
"""Servidor do site de damas brasileiras.

Sem dependências: só a biblioteca padrão do Python. A engine (Soberana,
GPL-3.0) roda como processo separado e conversa por UCI via pipe — o site
não incorpora o código dela.

Variáveis de ambiente:
  PORT           porta HTTP (padrão 8765; Cloud Run injeta a dele)
  HOST           interface (padrão 0.0.0.0)
  ENGINE_PATH    caminho do binário da engine
  ENGINE_THREADS threads padrão da engine (padrão 2)
  MAX_MOVETIME_MS teto de tempo por análise (padrão 15000)
  ACCESS_TOKEN   se definido, exige ?token=... ou header X-Access-Token
"""
import ipaddress
import json
import os
import re
import socket
import subprocess
import threading
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
PORT = int(os.environ.get("PORT", "8765"))
HOST = os.environ.get("HOST", "0.0.0.0")
MAX_MOVETIME_MS = int(os.environ.get("MAX_MOVETIME_MS", "15000"))
DEFAULT_THREADS = int(os.environ.get("ENGINE_THREADS", "2"))
ACCESS_TOKEN = os.environ.get("ACCESS_TOKEN", "")
ENGINE_SEMAPHORE = threading.BoundedSemaphore(int(os.environ.get("ENGINE_CONCURRENCY", "2")))


def find_engine() -> str | None:
    candidates = [
        os.environ.get("ENGINE_PATH", ""),
        str(ROOT / "engine" / "soberana"),
        "/usr/local/bin/soberana",
        str(ROOT.parent / "soberana" / "src" / "soberana"),
    ]
    for c in candidates:
        if c and Path(c).is_file() and os.access(c, os.X_OK):
            return c
    return None


ENGINE = find_engine()
MOVE_RE = re.compile(r"^[a-h][1-8](?:[-x:][a-h][1-8])+$")
FEN_RE = re.compile(r"^[A-Za-z0-9:,\-/ ]{1,300}$")
INFO_RE = re.compile(
    r"info depth (\d+) seldepth (\d+) multipv (\d+) score (cp|mate) (-?\d+)"
    r"(?: nodes (\d+) nps (\d+) hashfull \d+ time (\d+))? pv (.+)"
)


def run_engine(fen: str, moves: list[str], movetime_ms: int, depth: int,
               threads: int, multipv: int) -> dict:
    if not ENGINE:
        raise RuntimeError("Engine não encontrada no servidor (defina ENGINE_PATH).")
    if not FEN_RE.match(fen):
        raise ValueError("FEN inválida")
    for m in moves:
        if not MOVE_RE.match(m):
            raise ValueError(f"Lance inválido: {m}")
    movetime_ms = max(50, min(movetime_ms, MAX_MOVETIME_MS))
    threads = max(1, min(threads, 8))
    multipv = max(1, min(multipv, 5))

    commands = [
        "uci",
        f"setoption name Threads value {threads}",
        "setoption name Hash value 128",
        f"setoption name MultiPV value {multipv}",
        "ucinewgame",
        f"position fen {fen}" + (f" moves {' '.join(moves)}" if moves else ""),
        f"go depth {depth}" if depth else f"go movetime {movetime_ms}",
    ]
    with ENGINE_SEMAPHORE:
        proc = subprocess.Popen(
            [ENGINE], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, bufsize=0, cwd=str(Path(ENGINE).parent),
        )
        try:
            # Mantém o stdin aberto até o bestmove: fechar antes faz a engine
            # encerrar a busca no meio (quit implícito).
            proc.stdin.write(("\n".join(commands) + "\n").encode())
            proc.stdin.flush()
            lines: list[str] = []
            bestmove = None
            import select, time
            # A engine pode passar do movetime em finais com mate provado;
            # mandamos "stop" no prazo e esperamos o bestmove.
            soft = time.monotonic() + (movetime_ms / 1000 + 2 if not depth else 30)
            hard = soft + 10
            stopped = False
            buffer = ""
            while True:
                now = time.monotonic()
                if now > hard:
                    proc.kill()
                    raise RuntimeError("Engine não respondeu a tempo")
                if not stopped and now >= soft:
                    stopped = True
                    try:
                        proc.stdin.write(b"stop\n")
                        proc.stdin.flush()
                    except BrokenPipeError:
                        pass
                wait = max(0.05, min(soft, hard) - now) if not stopped else max(0.05, hard - now)
                ready, _, _ = select.select([proc.stdout], [], [], wait)
                if not ready:
                    if not stopped:
                        stopped = True
                        try:
                            proc.stdin.write(b"stop\n")
                            proc.stdin.flush()
                        except BrokenPipeError:
                            pass
                        continue
                    proc.kill()
                    raise RuntimeError("Engine não respondeu a tempo")
                data = os.read(proc.stdout.fileno(), 65536)
                if not data:
                    break
                buffer += data.decode("utf-8", "replace")
                while "\n" in buffer:
                    line, buffer = buffer.split("\n", 1)
                    line = line.strip()
                    if not line:
                        continue
                    lines.append(line)
                    if line.startswith("bestmove"):
                        bestmove = line.split()[1] if len(line.split()) > 1 else None
                if bestmove is not None:
                    break
            try:
                proc.stdin.write(b"quit\n")
                proc.stdin.flush()
            except BrokenPipeError:
                pass
            proc.wait(timeout=5)
        finally:
            if proc.poll() is None:
                proc.kill()

    infos: dict[int, dict] = {}
    for line in lines:
        m = INFO_RE.match(line)
        if not m:
            continue
        depth_i, seldepth, mpv, kind, score, nodes, nps, time_ms, pv = m.groups()
        infos[int(mpv)] = {
            "depth": int(depth_i), "seldepth": int(seldepth), "multipv": int(mpv),
            "scoreType": kind, "score": int(score),
            "nodes": int(nodes) if nodes else None,
            "nps": int(nps) if nps else None,
            "timeMs": int(time_ms) if time_ms else None,
            "pv": pv.split(),
        }
    return {
        "bestmove": None if bestmove in (None, "none") else bestmove,
        "lines": [infos[k] for k in sorted(infos)],
        "engine": "Soberana 2.0",
    }


def fetch_url(url: str) -> str:
    """Busca texto de uma URL pública (importação), com proteção anti-SSRF."""
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError("URL inválida")
    host = parsed.hostname
    # Lidraughts: link da partida -> endpoint de exportação PDN.
    if host.endswith("lidraughts.org"):
        m = re.match(r"^/([A-Za-z0-9]{8})(?:/|$)", parsed.path)
        if m and "/game/export/" not in parsed.path:
            url = f"https://lidraughts.org/game/export/{m.group(1)}"
            parsed = urllib.parse.urlparse(url)
            host = parsed.hostname
    infos = socket.getaddrinfo(host, 443 if parsed.scheme == "https" else 80)
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
            raise ValueError("URL aponta para rede privada")
    req = urllib.request.Request(url, headers={"User-Agent": "DamasBrasileiras/1.0 (+import)"})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = resp.read(2_000_001)
    except urllib.error.HTTPError as e:
        body = e.read(500).decode("utf-8", "replace")
        raise RuntimeError(f"O site respondeu {e.code}: {body.strip()[:200]}") from e
    if len(data) > 2_000_000:
        raise ValueError("Arquivo grande demais (limite 2 MB)")
    return data.decode("utf-8", "replace")


class Handler(BaseHTTPRequestHandler):
    server_version = "DamasBrasileiras/1.0"

    def log_message(self, fmt, *args):  # logs enxutos
        print(f"{self.address_string()} {fmt % args}", flush=True)

    def _authorized(self) -> bool:
        if not ACCESS_TOKEN:
            return True
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        return qs.get("token", [""])[0] == ACCESS_TOKEN or \
            self.headers.get("X-Access-Token") == ACCESS_TOKEN

    def _send(self, code: int, body: bytes, content_type: str):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, code: int, obj: dict):
        self._send(code, json.dumps(obj, ensure_ascii=False).encode(), "application/json; charset=utf-8")

    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        if path == "/api/health":
            return self._json(200, {"ok": True, "engine": bool(ENGINE), "enginePath": ENGINE})
        if not self._authorized():
            return self._send(401, b"Acesso restrito: informe o token.", "text/plain; charset=utf-8")
        if path in ("/", "/index.html"):
            path = "/index.html"
        file = (STATIC / path.lstrip("/")).resolve()
        if STATIC.resolve() not in file.parents and file != STATIC.resolve():
            return self._send(404, b"404", "text/plain")
        if not file.is_file():
            return self._send(404, b"404", "text/plain")
        types = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
                 ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml",
                 ".png": "image/png", ".ico": "image/x-icon"}
        self._send(200, file.read_bytes(), types.get(file.suffix, "application/octet-stream"))

    def do_POST(self):
        path = urllib.parse.urlparse(self.path).path
        if not self._authorized():
            return self._json(401, {"error": "Acesso restrito: informe o token."})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length > 2_000_000:
                return self._json(413, {"error": "Corpo grande demais"})
            payload = json.loads(self.rfile.read(length) or b"{}")
        except Exception:
            return self._json(400, {"error": "JSON inválido"})
        try:
            if path == "/api/engine":
                result = run_engine(
                    fen=str(payload.get("fen", "")),
                    moves=[str(m) for m in payload.get("moves", [])][:500],
                    movetime_ms=int(payload.get("movetimeMs", 1000)),
                    depth=int(payload.get("depth", 0)),
                    threads=int(payload.get("threads", DEFAULT_THREADS)),
                    multipv=int(payload.get("multipv", 1)),
                )
                return self._json(200, result)
            if path == "/api/fetch":
                text = fetch_url(str(payload.get("url", "")))
                return self._json(200, {"text": text})
            return self._json(404, {"error": "Rota não encontrada"})
        except (ValueError, RuntimeError) as e:
            return self._json(400, {"error": str(e)})
        except Exception as e:  # não vaza stack para o cliente
            print("erro interno:", repr(e), flush=True)
            return self._json(500, {"error": "Erro interno do servidor"})


if __name__ == "__main__":
    print(f"Damas Brasileiras em http://{HOST}:{PORT}  engine={ENGINE}", flush=True)
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
