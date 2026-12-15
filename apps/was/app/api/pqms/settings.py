from __future__ import annotations

from flask import Blueprint, jsonify, request

from app.db import PqmsDatabaseError, get_store
from app.domain import validate_settings_input


def register_settings_route(bp: Blueprint) -> None:
    @bp.post("/settings")
    def api_settings():
        body = request.get_json(silent=True)
        if not isinstance(body, dict):
            return jsonify({"error": "요청 JSON 형식이 올바르지 않습니다."}), 400

        raw_test = body.get("test_interval")
        raw_refresh = body.get("refresh_interval")
        raw_cnt = body.get("chart_x_cnt")

        if isinstance(raw_test, bool) or isinstance(raw_refresh, bool) or isinstance(raw_cnt, bool):
            return jsonify({"error": "설정 값은 정수여야 합니다."}), 400

        try:
            t_int = int(raw_test)
            r_int = int(raw_refresh)
            cnt = int(raw_cnt)
        except (TypeError, ValueError):
            return jsonify({"error": "설정 값은 정수여야 합니다."}), 400

        check = validate_settings_input(t_int, r_int, cnt)
        if not check["valid"]:
            return jsonify({"error": check["message"]}), 400

        try:
            settings = get_store().save_settings(t_int, r_int, cnt)
            return jsonify({"settings": settings}), 200
        except PqmsDatabaseError as exc:
            return jsonify({"error": str(exc)}), 500
        except Exception:
            return jsonify({"error": "MySQL 저장소에 설정을 저장하지 못했습니다."}), 500
