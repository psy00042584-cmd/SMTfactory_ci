from __future__ import annotations

from flask import Blueprint, jsonify, request

from app.db import PqmsDatabaseError, get_store
from app.domain import ALLOWED_CHART_COUNTS
from app.load_sim import simulate_dashboard_get_cpu_load


def register_dashboard_route(bp: Blueprint) -> None:
    @bp.get("/dashboard")
    def api_dashboard():
        limit_raw = request.args.get("limit")
        limit_override = None
        if limit_raw is not None and limit_raw != "":
            try:
                parsed = int(limit_raw)
            except ValueError:
                return jsonify({"error": "표시값 개수 파라미터가 올바르지 않습니다."}), 400
            if parsed not in ALLOWED_CHART_COUNTS:
                return jsonify({"error": "표시값 개수 파라미터가 올바르지 않습니다."}), 400
            limit_override = parsed

        try:
            payload = get_store().get_dashboard(limit_override)
            simulate_dashboard_get_cpu_load()
            return jsonify(payload), 200
        except PqmsDatabaseError as exc:
            return jsonify({"error": str(exc)}), 500
        except Exception:
            return jsonify({"error": "MySQL 저장소에서 대시보드 데이터를 읽는 중 오류가 발생했습니다."}), 500
