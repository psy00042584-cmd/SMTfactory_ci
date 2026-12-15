from __future__ import annotations

from flask import jsonify

from .api.pqms import pqms_api, register_pqms_routes


def register_routes(target_app) -> None:
    register_pqms_routes(target_app)
    if target_app is not None and "pqms_health" not in target_app.view_functions:

        @target_app.get("/health", endpoint="pqms_health")
        def pqms_health():
            return jsonify({"status": "ok"}), 200


try:
    import hyperflask.factory as _hf_factory
except ModuleNotFoundError:
    _hf_factory = None

_factory_app = getattr(_hf_factory, "app", None) if _hf_factory is not None else None
if _factory_app is not None:
    register_routes(_factory_app)

__all__ = ["pqms_api", "register_routes"]
