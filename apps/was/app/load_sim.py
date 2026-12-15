from __future__ import annotations

import hashlib
import os
import threading
from concurrent.futures import ThreadPoolExecutor
from typing import Optional

DEFAULT_GET_LOAD_ITERATIONS = 300000
MAX_GET_LOAD_ITERATIONS = 5000000
MAX_WORKERS = 8
_LOAD_SEED = b"pqms-dashboard-cpu-load-seed"
_LOAD_SALT = b"pqms-salt"

_POOL_LOCK = threading.Lock()
_LOAD_POOL: Optional[ThreadPoolExecutor] = None
_WORKER_COUNT = max(1, min(os.cpu_count() or 1, MAX_WORKERS))


def _get_load_pool() -> ThreadPoolExecutor:
    global _LOAD_POOL
    if _LOAD_POOL is None:
        with _POOL_LOCK:
            if _LOAD_POOL is None:
                _LOAD_POOL = ThreadPoolExecutor(
                    max_workers=_WORKER_COUNT,
                    thread_name_prefix="pqms-load",
                )
    return _LOAD_POOL


def resolve_dashboard_get_load_iterations(override_iterations: Optional[int] = None) -> int:
    if override_iterations is not None:
        return min(max(int(override_iterations), 0), MAX_GET_LOAD_ITERATIONS)
    raw = (os.environ.get("PQMS_GET_LOAD_ITERATIONS") or "").strip()
    if raw:
        try:
            val = int(raw)
            return min(max(val, 0), MAX_GET_LOAD_ITERATIONS)
        except ValueError:
            pass
    return DEFAULT_GET_LOAD_ITERATIONS


def _run_cpu_burn_chunk(iterations: int) -> int:
    # hashlib.pbkdf2_hmac releases the CPython GIL inside OpenSSL so multiple
    # threads run in parallel across all CPU cores.
    digest = hashlib.pbkdf2_hmac("sha256", _LOAD_SEED, _LOAD_SALT, iterations)
    return digest[0]


def simulate_dashboard_get_cpu_load(override_iterations: Optional[int] = None) -> int:
    """
    Deterministically executes heavy GIL-releasing PBKDF2-HMAC-SHA256 CPU work
    across available CPU cores on every GET /api/pqms/dashboard call
    (without measuring or throttling by CPU %). POST /api/pqms/tick is untouched.
    """
    iterations = resolve_dashboard_get_load_iterations(override_iterations)
    if iterations <= 0:
        return 0

    pool = _get_load_pool()
    results = list(pool.map(_run_cpu_burn_chunk, [iterations] * _WORKER_COUNT))
    return sum(results)
