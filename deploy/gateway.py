#!/usr/bin/env python3
"""Serve the game page, the asset stream and the game socket on one port.

The hosted preview publishes a single port per chat, but the browser client
needs three endpoints: the page itself, the `.nx` asset WebSocket (8765) and the
WebSocket-to-TCP game proxy (8080). This gateway puts all three behind one port
so a preview URL can be played:

  * plain HTTP requests are forwarded to the page server (web/server.py, 8000)
  * a WebSocket whose first message is JSON goes to the asset server
  * any other WebSocket goes to the game proxy

`/` redirects to `/web/mobile/?preview=1`: the page then points both of its
sockets at this origin instead of the loopback addresses in config.json.

Usage:
    deploy/gateway.py [--port 3000] [--http-port 8000]
"""

import argparse
import asyncio
import http.client
import importlib.util
import sys
from pathlib import Path

import websockets

ROOT = Path(__file__).resolve().parent.parent
CLIENT = ROOT / "web-client"


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


assets_server = load("assets_server", CLIENT / "web/assets_server.py")
ws_proxy = load("ws_proxy", CLIENT / "web/ws_proxy.py")


class Peek:
    """A socket that replays the message used to route the connection."""

    def __init__(self, websocket, first):
        self._websocket = websocket
        self._first = first

    def __getattr__(self, name):
        return getattr(self._websocket, name)

    async def recv(self):
        if self._first is not None:
            message, self._first = self._first, None
            return message
        return await self._websocket.recv()

    def __aiter__(self):
        return self

    async def __anext__(self):
        try:
            return await self.recv()
        except websockets.exceptions.ConnectionClosed:
            raise StopAsyncIteration


def fetch(path, http_port):
    """Forward one plain HTTP request to the page server (blocking)."""
    connection = http.client.HTTPConnection("127.0.0.1", http_port, timeout=60)
    try:
        connection.request("GET", path, headers={"Accept": "*/*"})
        response = connection.getresponse()
        body = response.read()
        headers = [
            (key, value)
            for key, value in response.getheaders()
            if key.lower() not in ("transfer-encoding", "content-length", "connection")
        ]
        return response.status, headers, body
    finally:
        connection.close()


def main():
    parser = argparse.ArgumentParser(description="Single-port gateway for the browser client")
    parser.add_argument("--port", type=int, default=3000)
    parser.add_argument("--http-port", type=int, default=8000)
    args = parser.parse_args()

    assets = assets_server.AssetServer(str(CLIENT))
    game_proxy = ws_proxy.MapleStoryProxy()

    async def process_request(path, headers):
        if headers.get("Upgrade", "").lower() == "websocket":
            return None
        if path == "/":
            # A preview link has no path, and the page server would answer with a
            # directory listing; send it to the game instead. preview=1 tells the
            # page that its sockets answer on this origin, which is the whole
            # point of the gateway, so the switch travels with the redirect.
            return 302, [("Location", "/web/mobile/?preview=1")], b""
        status, response_headers, body = await asyncio.to_thread(fetch, path, args.http_port)
        return status, response_headers, body

    async def handler(websocket, path):
        first = await websocket.recv()
        socket = Peek(websocket, first)
        if isinstance(first, str) and first.lstrip().startswith("{"):
            async for message in socket:
                await assets.handle_message(socket, message)
        else:
            await game_proxy.handle_client(socket)

    async def serve():
        print(f"[gateway] page server: 127.0.0.1:{args.http_port}")
        async with websockets.serve(
            handler,
            "0.0.0.0",
            args.port,
            process_request=process_request,
            max_size=50 * 1024 * 1024,
            compression=None,
        ):
            print(f"[gateway] listening on 0.0.0.0:{args.port}")
            await asyncio.Future()

    try:
        asyncio.run(serve())
    except KeyboardInterrupt:
        print("\n[gateway] stopped")


if __name__ == "__main__":
    main()
