from __future__ import annotations

import argparse
import os
import socket
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

os.chdir(BASE_DIR)


def find_available_port(host: str, preferred_port: int, max_tries: int = 20) -> int:
    for offset in range(max_tries):
        candidate = preferred_port + offset
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind((host, candidate))
                return candidate
            except OSError:
                continue
    return preferred_port


def create_app():
    from app.factory import create_pqms_app

    return create_pqms_app()


def main() -> None:
    parser = argparse.ArgumentParser(description="PQMS Hyperflask Full-Stack Launcher")
    parser.add_argument("--host", default=os.environ.get("FLASK_RUN_HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("FLASK_RUN_PORT", "8000")))
    parser.add_argument("--debug", action="store_true", default=False)
    parser.add_argument("--reload", action="store_true", default=False)
    args = parser.parse_args()

    try:
        app = create_app()
    except ModuleNotFoundError as exc:
        print("[PQMS Error] 'hyperflask' package is not installed.", file=sys.stderr)
        print("Install dependencies first:", file=sys.stderr)
        print("  uv sync && uv run python run.py --port 8000", file=sys.stderr)
        print("  OR: pip install -r requirements.txt && python run.py", file=sys.stderr)
        print(f"Detail: {exc}", file=sys.stderr)
        sys.exit(1)

    port = find_available_port(args.host, args.port)
    display_host = "127.0.0.1" if args.host in ("0.0.0.0", "::") else args.host
    print(f"PQMS Hyperflask server running at http://{display_host}:{port}")
    app.run(host=args.host, port=port, debug=args.debug, use_reloader=args.reload)


if __name__ == "__main__":
    main()
