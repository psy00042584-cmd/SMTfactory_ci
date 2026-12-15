from __future__ import annotations

import math
import random
import time
from datetime import datetime, timezone
from typing import Any, Dict, List

from .seed import (  # noqa: F401 - re-exported for clean compatibility
    DEFAULT_APP_SETTINGS,
    INITIAL_CODE_GROUPS,
    INITIAL_CODE_ITEMS,
    INITIAL_PROC_TEST_SPECS,
    SEED_TIMESTAMP_UTC,
)

ALLOWED_CHART_COUNTS = (5, 10, 20, 30, 40, 50)
PROCESS_ORDER = ("PROC001", "PROC002", "PROC003", "PROC004", "PROC005")
ANALYTE_ORDER = ("ATOM004", "ATOM003", "ATOM001", "ATOM002")  # THC, O2, Xe, Kr


def format_millisecond_duration(milliseconds: int) -> str:
    seconds = milliseconds / 1000.0
    if seconds.is_integer():
        return f"{int(seconds)}초"
    return f"{seconds:.3f}".rstrip("0").rstrip(".") + "초"


def validate_settings_input(
    test_interval: Any, refresh_interval: Any, chart_x_cnt: Any
) -> Dict[str, Any]:
    if not isinstance(test_interval, int) or isinstance(test_interval, bool) or test_interval < 1:
        return {
            "valid": False,
            "field": "test_interval",
            "message": "측정주기는 1(0.001초) 이상의 정수여야 합니다. 저장이 차단되었습니다.",
        }
    if (
        not isinstance(refresh_interval, int)
        or isinstance(refresh_interval, bool)
        or refresh_interval < 1
    ):
        return {
            "valid": False,
            "field": "refresh_interval",
            "message": "조회주기는 1(0.001초) 이상의 정수여야 합니다. 저장이 차단되었습니다.",
        }
    if refresh_interval < test_interval:
        return {
            "valid": False,
            "field": "refresh_interval",
            "message": (
                f"조회주기({refresh_interval}, {format_millisecond_duration(refresh_interval)})는 "
                f"측정주기({test_interval}, {format_millisecond_duration(test_interval)}) 이상이어야 합니다. "
                "저장이 차단되었습니다."
            ),
        }
    if (
        not isinstance(chart_x_cnt, int)
        or isinstance(chart_x_cnt, bool)
        or chart_x_cnt not in ALLOWED_CHART_COUNTS
    ):
        return {
            "valid": False,
            "field": "chart_x_cnt",
            "message": "표시값 개수는 5, 10, 20, 30, 40, 50 중 하나여야 합니다.",
        }
    return {"valid": True}


def sample_spec_value(spec: Dict[str, Any]) -> int:
    lo = min(int(spec["random_min"]), int(spec["random_max"]))
    hi = max(int(spec["random_min"]), int(spec["random_max"]))
    usl_raw = spec.get("usl")
    if spec.get("spectype_code") == "SPTY003" and usl_raw is not None:
        usl = float(usl_raw)
        if usl > 0:
            warn_start = math.ceil(0.75 * usl)
            normal_max = min(hi, warn_start - 1)
            warn_min = max(lo, warn_start)
            warn_max = min(hi, math.floor(usl))
            danger_min = max(lo, math.floor(usl) + 1)

            has_normal = lo <= normal_max
            has_warn = warn_min <= warn_max
            has_danger = danger_min <= hi

            if has_normal and (has_warn or has_danger):
                r = random.random()
                if r < 0.0015 and has_danger:
                    return random.randint(danger_min, hi)
                if r < 0.008 and has_warn:
                    return random.randint(warn_min, warn_max)
                return random.randint(lo, normal_max)
    return random.randint(lo, hi)


def generate_tick_samples(specs: List[Dict[str, Any]], timestamp_iso: str) -> List[Dict[str, Any]]:
    samples: List[Dict[str, Any]] = []
    for spec in specs:
        samples.append(
            {
                "proc_code": spec["proc_code"],
                "atom_code": spec["atom_code"],
                "result": sample_spec_value(spec),
                "created_at": timestamp_iso,
            }
        )
    return samples


def utc_iso_from_ms(epoch_ms: int) -> str:
    dt = datetime.fromtimestamp(epoch_ms / 1000.0, tz=timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{dt.microsecond // 1000:03d}Z"


def now_utc_iso() -> str:
    return utc_iso_from_ms(int(time.time() * 1000))


def _parse_utc_datetime(val: Any) -> datetime:
    if isinstance(val, datetime):
        if val.tzinfo is not None:
            return val.astimezone(timezone.utc)
        return val.replace(tzinfo=timezone.utc)
    if isinstance(val, str):
        raw = val.strip()
        if raw.endswith("Z") or raw.endswith("z"):
            raw = raw[:-1] + "+00:00"
        dt = datetime.fromisoformat(raw)
        if dt.tzinfo is not None:
            return dt.astimezone(timezone.utc)
        return dt.replace(tzinfo=timezone.utc)
    raise TypeError(f"Unsupported datetime value: {type(val).__name__}")


def mysql_dt3_from_iso(val: Any) -> str:
    """Format datetime or ISO-8601 string into UTC 'YYYY-MM-DD HH:MM:SS.mmm' for MySQL DATETIME(3)."""
    dt = _parse_utc_datetime(val)
    return dt.strftime("%Y-%m-%d %H:%M:%S.") + f"{dt.microsecond // 1000:03d}"


def utc_iso_from_db_dt(val: Any) -> Any:
    """Normalize MySQL DATETIME(3) (datetime obj or string) to ISO-8601 UTC 'YYYY-MM-DDTHH:MM:SS.mmmZ'."""
    if val is None:
        return None
    if isinstance(val, (datetime, str)):
        try:
            dt = _parse_utc_datetime(val)
            return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{dt.microsecond // 1000:03d}Z"
        except Exception:
            return val
    return val
