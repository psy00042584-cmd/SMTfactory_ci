from __future__ import annotations

from flask import Blueprint, jsonify

from app.db import PqmsDatabaseError, get_store


def register_snapshot_route(bp: Blueprint) -> None:
    @bp.get("/snapshot")
    def api_snapshot():
        try:
            return jsonify(get_store().get_snapshot()), 200
        except PqmsDatabaseError as exc:
            return jsonify({"error": str(exc)}), 500
        except Exception:
            return jsonify({"error": "MySQL 스냅샷 조회 중 오류가 발생했습니다."}), 500
