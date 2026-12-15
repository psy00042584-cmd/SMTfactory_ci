from __future__ import annotations

from flask import Blueprint, jsonify

from app.db import PqmsDatabaseError, get_store


def register_tick_route(bp: Blueprint) -> None:
    @bp.post("/tick")
    def api_tick():
        try:
            payload = get_store().append_tick()
            return jsonify(payload), 201
        except PqmsDatabaseError as exc:
            return jsonify({"error": str(exc)}), 500
        except Exception:
            return jsonify({"error": "MySQL 저장소에 측정 결과를 기록하는 중 오류가 발생했습니다."}), 500
