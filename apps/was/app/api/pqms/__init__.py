from __future__ import annotations

from flask import Blueprint

from .actions import register_actions_route
from .dashboard import register_dashboard_route
from .settings import register_settings_route
from .snapshot import register_snapshot_route
from .tick import register_tick_route

pqms_api = Blueprint("pqms_api", __name__, url_prefix="/api/pqms")

register_dashboard_route(pqms_api)
register_tick_route(pqms_api)
register_settings_route(pqms_api)
register_snapshot_route(pqms_api)
register_actions_route(pqms_api)


def register_pqms_routes(target_app) -> None:
    if target_app is None:
        return
    if "pqms_api" not in target_app.blueprints:
        target_app.register_blueprint(pqms_api)
