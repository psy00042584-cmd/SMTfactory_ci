from __future__ import annotations

from flask import Blueprint, jsonify, request

from app.db import PqmsDatabaseError, get_store


def register_actions_route(bp: Blueprint) -> None:
    @bp.post("/actions")
    def api_actions():
        body = request.get_json(silent=True)
        if not isinstance(body, dict):
            return jsonify({"error": "요청 JSON 형식이 올바르지 않습니다."}), 400

        action = body.get("action")
        try:
            if action == "recreateTables":
                raw_store = get_store(ensure_init=False)
                return jsonify({"settings": raw_store.recreate_tables()}), 200
            store = get_store()
            if action == "resetSettings":
                return jsonify({"settings": store.reset_settings()}), 200
            if action == "clearResults":
                store.clear_results()
                return jsonify({"ok": True}), 200
            if action == "resetAllData":
                return jsonify({"settings": store.reset_all_data()}), 200
            if action == "toggleSpecError":
                enable = body.get("enable")
                if not isinstance(enable, bool):
                    return jsonify({"error": "enable 값이 올바르지 않습니다."}), 400
                return jsonify({"specs": store.toggle_spec_error(enable)}), 200
            if action == "setSimulatedError":
                enabled = body.get("enabled")
                if not isinstance(enabled, bool):
                    return jsonify({"error": "enabled 값이 올바르지 않습니다."}), 400
                store.set_simulated_error(enabled)
                return jsonify({"ok": True}), 200
            return jsonify({"error": "지원하지 않는 작업입니다."}), 400
        except PqmsDatabaseError as exc:
            return jsonify({"error": str(exc)}), 500
        except Exception:
            return jsonify({"error": "MySQL 작업 처리 중 오류가 발생했습니다."}), 500
