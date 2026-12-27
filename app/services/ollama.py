"""One private, local-only Ollama server per I Compare worker."""

from contextlib import closing
from http.client import HTTPConnection
import json
import os
import shutil
import socket
import subprocess
from threading import Lock
from time import monotonic, sleep


HOST = "127.0.0.1"
MODEL = "qwen3:14b"
MAX_RESPONSE = 128 * 1024


class LocalOllama:
    def __init__(self):
        self.process = None
        self.port = None
        self.lock = Lock()

    def _request(self, path, data=None, timeout=3):
        # A direct socket ignores HTTP_PROXY, and HTTPConnection never follows redirects.
        body = json.dumps(data, ensure_ascii=False).encode() if data is not None else None
        with closing(HTTPConnection(HOST, self.port, timeout=timeout)) as conn:
            conn.request("POST" if body else "GET", path, body, {"Content-Type": "application/json"})
            with conn.getresponse() as response:
                if response.status != 200:
                    raise ValueError("Local Ollama request failed")
                raw = response.read(MAX_RESPONSE + 1)
                if len(raw) > MAX_RESPONSE:
                    raise ValueError("Response too large")
                return json.loads(raw)

    def start(self):
        if self.process is not None and self.process.poll() is None:
            return
        binary = shutil.which("ollama")
        if not binary:
            raise FileNotFoundError("Ollama is unavailable")
        # Leave other apps' Ollama settings and their default server untouched.
        with socket.socket() as sock:
            sock.bind((HOST, 0))
            self.port = sock.getsockname()[1]
        env = {key: os.environ[key] for key in ("PATH", "HOME", "TMPDIR") if key in os.environ}
        env.update(OLLAMA_HOST=f"{HOST}:{self.port}", OLLAMA_NO_CLOUD="1",
                   OLLAMA_NUM_PARALLEL="1", OLLAMA_MAX_LOADED_MODELS="1")
        self.process = subprocess.Popen(
            [binary, "serve"], env=env, stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        deadline = monotonic() + 10
        while self.process.poll() is None and monotonic() < deadline:
            try:
                self._request("/api/version", timeout=1)
                return
            except OSError:
                sleep(0.1)
        self.stop()
        raise OSError("Local Ollama did not start")

    def stop(self):
        if self.process is not None and self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait()
        self.process = None

    def chat(self, messages, schema, timeout):
        # Fail closed before sending any document material, including on older servers
        # that cannot confirm the cloud setting. Never use a remote alias or pull a model.
        self.start()
        try:
            if self._request("/api/status")["cloud"]["disabled"] is not True:
                raise ValueError("Cloud features must be disabled")
        except Exception:
            self.stop()
            raise
        models = self._request("/api/tags")["models"]
        if not any(m["name"] == MODEL and not m.get("remote_model") and not m.get("remote_host")
                   and m.get("details", {}).get("family") == "qwen3" for m in models):
            raise ValueError("Local model is missing")
        if self.process.poll() is not None:
            raise OSError("Local Ollama stopped")
        result = self._request("/api/chat", {
            "model": MODEL, "stream": False, "think": False, "keep_alive": "2m",
            "messages": messages, "format": schema,
            "options": {"temperature": 0, "num_ctx": 8192, "num_predict": 800},
        }, timeout=timeout)
        if (result.get("model") != MODEL or result.get("done") is not True
                or result.get("done_reason") != "stop" or result.get("error")
                or result["message"].get("role") != "assistant" or result["message"].get("tool_calls")):
            raise ValueError("Invalid local model response")
        return result


ollama = LocalOllama()
