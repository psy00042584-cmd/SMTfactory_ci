from __future__ import annotations

import inspect
import mimetypes
import os
import secrets
import sys
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Optional

from flask import Flask, render_template_string, send_from_directory

from .db import PqmsDatabaseError, get_store
from .domain import ALLOWED_CHART_COUNTS, DEFAULT_APP_SETTINGS
from .routes import register_routes

BASE_DIR = Path(__file__).resolve().parent.parent
APP_DIR = BASE_DIR / "app"
PUBLIC_DIR = BASE_DIR / "public"
PAGES_DIR = APP_DIR / "pages"
DATA_DIR = BASE_DIR / "data"


def _load_or_create_secret_key() -> str:
    env_secret = os.environ.get("FLASK_SECRET_KEY") or os.environ.get("SECRET_KEY")
    if env_secret:
        return env_secret

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    secret_file = DATA_DIR / ".secret_key"
    if secret_file.is_file():
        existing = secret_file.read_text(encoding="utf-8").strip()
        if existing:
            return existing

    generated = secrets.token_hex(32)
    secret_file.write_text(generated, encoding="utf-8")
    try:
        os.chmod(secret_file, 0o600)
    except OSError:
        pass
    return generated


def _is_flask_like(obj: Any) -> bool:
    return obj is not None and callable(getattr(obj, "run", None)) and hasattr(obj, "url_map")


def _try_call_factory(fn: Any) -> Optional[Any]:
    if not callable(fn):
        return None
    try:
        sig = inspect.signature(fn)
    except (TypeError, ValueError):
        sig = None

    candidates = [()]
    if sig is not None:
        param_names = list(sig.parameters.keys())
        if len(param_names) >= 1:
            first_param = sig.parameters[param_names[0]]
            if first_param.default is inspect.Parameter.empty:
                candidates = [(str(BASE_DIR),), ("app",), (str(APP_DIR),)]
            else:
                candidates = [(), (str(BASE_DIR),), ("app",)]

    for args in candidates:
        try:
            result = fn(*args)
            if _is_flask_like(result):
                return result
        except Exception:
            continue
    return None


def _patch_jinja_super_macros_for_windows() -> None:
    if os.sep == "/":
        return
    try:
        from jinja_super_macros.registry import MacroRegistry
    except Exception:
        return

    orig_register = getattr(MacroRegistry, "register_from_template", None)
    if orig_register is not None and not getattr(orig_register, "_pqms_posix_patched", False):

        def _posix_register_from_template(self, template: str, *args: Any, **kwargs: Any):
            if isinstance(template, str):
                template = template.replace("\\", "/")
            return orig_register(self, template, *args, **kwargs)

        _posix_register_from_template._pqms_posix_patched = True  # type: ignore[attr-defined]
        MacroRegistry.register_from_template = _posix_register_from_template


def _patch_jinjapy_utf8() -> None:
    import builtins

    for mod_name in ("jinjapy", "flask_file_routes"):
        try:
            __import__(mod_name)
        except Exception:
            pass

    orig_open = builtins.open

    def _utf8_open(file: Any, mode: str = "r", buffering: int = -1, encoding: Optional[str] = None, *args: Any, **kwargs: Any):
        if "b" not in mode and encoding is None:
            encoding = "utf-8"
        return orig_open(file, mode, buffering, encoding, *args, **kwargs)

    for name, mod in list(sys.modules.items()):
        if mod is None:
            continue
        if (
            name == "jinjapy"
            or name.startswith("jinjapy.")
            or name == "flask_file_routes"
            or name.startswith("flask_file_routes.")
        ):
            try:
                setattr(mod, "open", _utf8_open)
            except Exception:
                pass


def _instantiate_hyperflask() -> Any:
    _patch_jinja_super_macros_for_windows()
    _patch_jinjapy_utf8()

    try:
        import hyperflask.factory as hf_factory
    except Exception:
        hf_factory = None

    if hf_factory is not None:
        existing = getattr(hf_factory, "app", None)
        if _is_flask_like(existing):
            return existing

        for attr_name in ("create_app", "init_app", "make_app", "build_app", "factory"):
            candidate_app = _try_call_factory(getattr(hf_factory, attr_name, None))
            if candidate_app is not None:
                if getattr(hf_factory, "app", None) is None:
                    hf_factory.app = candidate_app
                return candidate_app

    app = None
    try:
        from hyperflask import Hyperflask

        try:
            sig = inspect.signature(Hyperflask.__init__)
            params = sig.parameters
            accepts_kwargs = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values())
        except (TypeError, ValueError):
            params = {}
            accepts_kwargs = True

        kwargs: dict[str, Any] = {}
        if accepts_kwargs or "static_folder" in params:
            kwargs["static_folder"] = str(PUBLIC_DIR)
        if "pages_folder" in params:
            kwargs["pages_folder"] = str(PAGES_DIR)
        elif "pages_dir" in params:
            kwargs["pages_dir"] = str(PAGES_DIR)

        attempts = [
            ("app", kwargs),
            ("app", {}),
            (__name__, kwargs),
            (__name__, {}),
        ]
        for import_name, call_kwargs in attempts:
            try:
                candidate = Hyperflask(import_name, **call_kwargs)
                if _is_flask_like(candidate):
                    app = candidate
                    break
            except TypeError:
                continue
            except Exception as exc:
                print(f"[PQMS] Hyperflask init fallback ({type(exc).__name__}): {exc}")
                break
    except Exception as exc:
        print(f"[PQMS] Hyperflask import fallback ({type(exc).__name__}): {exc}")

    if app is None:
        app = Flask("app", static_folder=str(PUBLIC_DIR))

    if hf_factory is not None and getattr(hf_factory, "app", None) is None:
        try:
            hf_factory.app = app
        except Exception:
            pass

    return app


def _ensure_static_serving(app: Any) -> None:
    mimetypes.add_type("application/javascript", ".js")
    mimetypes.add_type("application/javascript", ".mjs")
    mimetypes.add_type("text/css", ".css")

    current_static = Path(app.static_folder) if getattr(app, "static_folder", None) else None
    if current_static is None or not (current_static / "globals.css").is_file():
        app.static_folder = str(PUBLIC_DIR)

    existing_rules = {rule.rule for rule in app.url_map.iter_rules()}
    for asset_name in ("globals.css", "app.js"):
        root_rule = f"/{asset_name}"
        if root_rule not in existing_rules:
            app.add_url_rule(
                root_rule,
                endpoint=f"pqms_public_{asset_name.replace('.', '_')}",
                view_func=lambda fname=asset_name: send_from_directory(PUBLIC_DIR, fname),
                methods=["GET"],
            )

    if "/js/<path:filename>" not in existing_rules:
        app.add_url_rule(
            "/js/<path:filename>",
            endpoint="pqms_public_js_modules",
            view_func=lambda filename: send_from_directory(PUBLIC_DIR / "js", filename),
            methods=["GET"],
        )


def _render_jpy_fallback(jpy_path: Path) -> str:
    raw = jpy_path.read_text(encoding="utf-8")
    template_body = raw
    if raw.startswith("---"):
        parts = raw.split("---", 2)
        if len(parts) == 3:
            template_body = parts[2].lstrip("\r\n")

    try:
        dashboard = get_store().get_dashboard()
        settings = dashboard["settings"]
    except PqmsDatabaseError:
        settings = dict(DEFAULT_APP_SETTINGS)

    page_obj = SimpleNamespace(
        title="PQMS — 공정 품질 감시 시스템 (Hyperflask)",
        settings=settings,
        allowed_counts=ALLOWED_CHART_COUNTS,
    )
    return render_template_string(
        template_body,
        page=page_obj,
        title=page_obj.title,
        settings=page_obj.settings,
        allowed_counts=page_obj.allowed_counts,
        static_url=lambda filename: f"/static/{filename.lstrip('/')}",
    )


def _ensure_root_page(app: Any) -> None:
    if any(rule.rule == "/" for rule in app.url_map.iter_rules()):
        return

    try:
        from flask_file_routes import FileRoutes

        try:
            fr_sig = inspect.signature(FileRoutes.__init__)
            fr_params = fr_sig.parameters
        except (TypeError, ValueError):
            fr_params = {}

        fr_kwargs: dict[str, Any] = {}
        if "pages_folder" in fr_params:
            fr_kwargs["pages_folder"] = str(PAGES_DIR)
        elif "pages_dir" in fr_params:
            fr_kwargs["pages_dir"] = str(PAGES_DIR)
        elif "folder" in fr_params:
            fr_kwargs["folder"] = str(PAGES_DIR)
        elif "root_dir" in fr_params:
            fr_kwargs["root_dir"] = str(PAGES_DIR)

        FileRoutes(app, **fr_kwargs)
    except Exception:
        pass

    if any(rule.rule == "/" for rule in app.url_map.iter_rules()):
        return

    index_jpy = PAGES_DIR / "index.jpy"

    @app.get("/")
    def pqms_index_fallback():
        return _render_jpy_fallback(index_jpy)


def create_pqms_app() -> Any:
    os.chdir(BASE_DIR)
    secret_key = _load_or_create_secret_key()
    os.environ.setdefault("FLASK_SECRET_KEY", secret_key)

    app = _instantiate_hyperflask()

    if not app.config.get("SECRET_KEY"):
        app.config["SECRET_KEY"] = secret_key
    app.config.setdefault("SEND_FILE_MAX_AGE_DEFAULT", 0)

    _ensure_static_serving(app)
    register_routes(app)
    _ensure_root_page(app)
    _patch_jinjapy_utf8()

    # Pre-initialize MySQL database tables and seed rows cleanly before serving traffic.
    try:
        get_store()
    except PqmsDatabaseError as exc:
        print(f"[PQMS Warning] MySQL 초기화 대기 중: {exc}", file=sys.stderr)
    return app
