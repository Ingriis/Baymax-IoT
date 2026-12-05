"""Servidor de desarrollo para probar Baymax desde un único origen local."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

HOST = "127.0.0.1"
PORT = 8081
ORIGIN = f"http://{HOST}:{PORT}"
AWS = "https://vehiculo-iot-ingrid.duckdns.org"
VOICE = "http://127.0.0.1:8001/voice/interpret"
ROOT = Path(__file__).resolve().parent / "frontend"
IOT_READS = {"/vehicles/1", "/vehicles/1/commands", "/health/database"}
IOT_WRITE = "/dev/iot/vehicles/1/movements"


class DevHandler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript"}

    def local_request(self):
        if (self.headers.get("Host") != f"{HOST}:{PORT}" or
                self.headers.get("Origin", ORIGIN) != ORIGIN):
            self.send_error(403)
            return False
        return True

    def do_GET(self):
        if not self.local_request():
            return
        if self.path.startswith("/dev/iot/"):
            path = self.path.removeprefix("/dev/iot")
            if path not in IOT_READS:
                self.send_error(404)
                return
            self.forward(Request(AWS + path), timeout=5)
        else:
            super().do_GET()

    def do_POST(self):
        if not self.local_request():
            return
        headers = {"Content-Type": self.headers.get("Content-Type", "")}
        if self.path == IOT_WRITE:
            if self.headers.get("Origin") != ORIGIN or headers["Content-Type"] != "application/json":
                self.send_error(403)
                return
            target = AWS + self.path.removeprefix("/dev/iot")
            limit, timeout = 512, 5
        elif self.path == "/dev/voice/interpret":
            if self.headers.get("Origin") != ORIGIN:
                self.send_error(403)
                return
            target = VOICE
            headers["Authorization"] = self.headers.get("Authorization", "")
            limit, timeout = 2065536, 31
        else:
            self.send_error(404)
            return
        length = self.headers.get("Content-Length", "")
        if not length.isascii() or not length.isdecimal() or len(length) > 8:
            self.send_error(411)
            return
        if int(length) > limit:
            self.send_error(413)
            return
        data = self.rfile.read(int(length))
        self.forward(Request(target, data=data, headers=headers, method="POST"), timeout=timeout)

    def forward(self, request, timeout):
        try:
            response = urlopen(request, timeout=timeout)
        except HTTPError as error:
            response = error
        except (URLError, TimeoutError):
            self.send_error(502, "Servicio de destino no disponible")
            return
        with response:
            body = response.read(1_000_001)
            if len(body) > 1_000_000:
                self.send_error(502, "Respuesta demasiado grande")
                return
            self.send_response(response.status)
            self.send_header("Content-Type", response.headers.get("Content-Type", "application/json"))
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)


if __name__ == "__main__":
    with ThreadingHTTPServer((HOST, PORT), partial(DevHandler, directory=str(ROOT))) as server:
        print(f"Baymax desarrollo: {ORIGIN}", flush=True)
        server.serve_forever()
