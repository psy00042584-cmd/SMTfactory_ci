from __future__ import annotations

import os
import re
import threading
import time
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional, Sequence, Tuple

try:
    import pymysql
    from pymysql.cursors import DictCursor
except ModuleNotFoundError as exc:  # pragma: no cover - surfaced clearly at runtime
    pymysql = None  # type: ignore[assignment]
    DictCursor = None  # type: ignore[assignment,misc]
    _PYMYSQL_IMPORT_ERROR: Optional[Exception] = exc
else:
    _PYMYSQL_IMPORT_ERROR = None

from .domain import (
    ALLOWED_CHART_COUNTS,
    ANALYTE_ORDER,
    DEFAULT_APP_SETTINGS,
    INITIAL_CODE_GROUPS,
    INITIAL_CODE_MASTERS,
    INITIAL_PROC_TEST_SPECS,
    PROCESS_ORDER,
    SEED_TIMESTAMP_UTC,
    generate_tick_samples,
    now_utc_iso,
    utc_iso_from_ms,
    validate_settings_input,
)

SPEC_SEED_VERSION = "2026-12-13-v6"
SETTINGS_UNIT_VERSION = "millisecond-v1"
MAX_STORED_RESULTS = 4000
_PROJECT_ROOT = Path(__file__).resolve().parent.parent
_SAFE_DB_NAME_RE = re.compile(r"^[A-Za-z0-9_]{1,64}$")


class PqmsDatabaseError(Exception):
    pass


@dataclass(frozen=True)
class MySqlConfig:
    host: str
    port: int
    database: str
    user: str
    password: str
    charset: str = "utf8mb4"


def _load_dotenv_file(env_path: Optional[Path] = None) -> None:
    target = env_path if env_path is not None else (_PROJECT_ROOT / ".env")
    if not target.is_file():
        return

    for raw_line in target.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:].strip()
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if not key:
            continue
        if len(value) >= 2 and (
            (value[0] == '"' and value[-1] == '"')
            or (value[0] == "'" and value[-1] == "'")
        ):
            value = value[1:-1]
        os.environ.setdefault(key, value)


def load_mysql_config() -> MySqlConfig:
    _load_dotenv_file()

    host = (os.environ.get("MYSQL_HOST") or "localhost").strip() or "localhost"
    port_raw = (os.environ.get("MYSQL_PORT") or "3306").strip() or "3306"
    try:
        port = int(port_raw)
        if port <= 0 or port > 65535:
            raise ValueError("port out of range")
    except ValueError as exc:
        raise PqmsDatabaseError("MYSQL_PORT 환경변수는 1~65535 범위의 정수여야 합니다.") from exc

    database = (os.environ.get("MYSQL_DATABASE") or "pqms").strip() or "pqms"
    if not _SAFE_DB_NAME_RE.fullmatch(database):
        raise PqmsDatabaseError("MYSQL_DATABASE 이름이 올바르지 않습니다. (영문, 숫자, 밑줄만 허용)")

    user = (os.environ.get("MYSQL_USER") or "pqms").strip() or "pqms"
    password = os.environ.get("MYSQL_PASSWORD", "")
    charset = (os.environ.get("MYSQL_CHARSET") or "utf8mb4").strip() or "utf8mb4"

    return MySqlConfig(
        host=host,
        port=port,
        database=database,
        user=user,
        password=password,
        charset=charset,
    )


class PqmsMySqlStore:
    def __init__(self, config: Optional[MySqlConfig] = None) -> None:
        self.config = config if config is not None else load_mysql_config()
        self._lock = threading.Lock()
        self._conn: Any = None
        self._initialized = False

    def _require_driver(self) -> None:
        if pymysql is None or DictCursor is None:
            raise PqmsDatabaseError(
                "PyMySQL 드라이버가 설치되지 않았습니다. 'pip install -r requirements.txt' 또는 'uv sync'를 실행하세요."
            ) from _PYMYSQL_IMPORT_ERROR

    def _connect_raw(self, include_database: bool = True) -> Any:
        self._require_driver()
        kwargs: Dict[str, Any] = {
            "host": self.config.host,
            "port": self.config.port,
            "user": self.config.user,
            "password": self.config.password,
            "charset": self.config.charset,
            "autocommit": False,
            "cursorclass": DictCursor,
            "connect_timeout": 5,
            "read_timeout": 15,
            "write_timeout": 15,
        }
        if include_database:
            kwargs["database"] = self.config.database
        return pymysql.connect(**kwargs)

    def _ensure_connection(self) -> Any:
        self._require_driver()
        if self._conn is not None:
            try:
                self._conn.ping(reconnect=True)
                return self._conn
            except Exception:
                try:
                    self._conn.close()
                except Exception:
                    pass
                self._conn = None

        try:
            self._conn = self._connect_raw(include_database=True)
            return self._conn
        except pymysql.err.OperationalError as exc:
            err_code = exc.args[0] if exc.args else None
            if err_code == 1049:  # Unknown database
                try:
                    admin_conn = self._connect_raw(include_database=False)
                    try:
                        with admin_conn.cursor() as cur:
                            cur.execute(
                                f"CREATE DATABASE IF NOT EXISTS `{self.config.database}` "
                                "CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
                            )
                        admin_conn.commit()
                    finally:
                        admin_conn.close()
                    self._conn = self._connect_raw(include_database=True)
                    return self._conn
                except Exception as create_exc:
                    raise PqmsDatabaseError(
                        f"MySQL 데이터베이스 '{self.config.database}'가 없으며 자동 생성에 실패했습니다. "
                        "sql/mysql_init.sql을 먼저 실행해 DB와 권한을 설정하세요."
                    ) from create_exc
            if err_code == 1045:  # Access denied
                raise PqmsDatabaseError(
                    f"MySQL 인증 실패 ({self.config.user}@{self.config.host}:{self.config.port}/{self.config.database}). "
                    ".env 파일의 MYSQL_PASSWORD 및 DB 사용자 권한을 확인하세요."
                ) from exc
            raise PqmsDatabaseError(
                f"MySQL 서버 연결 실패 ({self.config.host}:{self.config.port}/{self.config.database}): "
                "서버 실행 상태 및 접속 정보를 확인하세요."
            ) from exc
        except Exception as exc:
            raise PqmsDatabaseError(
                f"MySQL 연결 중 오류가 발생했습니다 ({self.config.host}:{self.config.port})."
            ) from exc

    @contextmanager
    def _transaction(self) -> Iterator[Any]:
        conn = self._ensure_connection()
        try:
            yield conn
            conn.commit()
        except Exception:
            try:
                conn.rollback()
            except Exception:
                pass
            raise

    def _execute(self, sql: str, params: Optional[Sequence[Any]] = None) -> int:
        conn = self._ensure_connection()
        with conn.cursor() as cur:
            cur.execute(sql, tuple(params) if params is not None else ())
            return int(cur.lastrowid or 0)

    def _fetchone(self, sql: str, params: Optional[Sequence[Any]] = None) -> Optional[Dict[str, Any]]:
        conn = self._ensure_connection()
        with conn.cursor() as cur:
            cur.execute(sql, tuple(params) if params is not None else ())
            row = cur.fetchone()
            return dict(row) if row is not None else None

    def _fetchall(self, sql: str, params: Optional[Sequence[Any]] = None) -> List[Dict[str, Any]]:
        conn = self._ensure_connection()
        with conn.cursor() as cur:
            cur.execute(sql, tuple(params) if params is not None else ())
            return [dict(r) for r in cur.fetchall()]

    def close(self) -> None:
        with self._lock:
            if self._conn is not None:
                try:
                    self._conn.close()
                finally:
                    self._conn = None

    def _get_meta(self, key: str) -> Optional[str]:
        row = self._fetchone("SELECT meta_value FROM pqms_meta WHERE meta_key = %s", (key,))
        return str(row["meta_value"]) if row else None

    def _set_meta(self, key: str, value: str) -> None:
        self._execute(
            """
            INSERT INTO pqms_meta (meta_key, meta_value) VALUES (%s, %s)
            ON DUPLICATE KEY UPDATE meta_value = VALUES(meta_value)
            """,
            (key, value),
        )

    def _create_schema(self) -> None:
        ddl_statements: Tuple[str, ...] = (
            """
            CREATE TABLE IF NOT EXISTS code_group (
              code_group VARCHAR(32) NOT NULL PRIMARY KEY,
              code_group_name VARCHAR(100) NOT NULL,
              remarks VARCHAR(255) NOT NULL DEFAULT '',
              created_at VARCHAR(32) NOT NULL,
              updated_at VARCHAR(32) NOT NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            """,
            """
            CREATE TABLE IF NOT EXISTS code_master (
              code VARCHAR(32) NOT NULL PRIMARY KEY,
              code_name VARCHAR(100) NOT NULL,
              code_group VARCHAR(32) NOT NULL,
              remarks VARCHAR(255) NOT NULL DEFAULT '',
              created_at VARCHAR(32) NOT NULL,
              updated_at VARCHAR(32) NOT NULL,
              CONSTRAINT fk_code_master_group
                FOREIGN KEY (code_group) REFERENCES code_group(code_group)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            """,
            """
            CREATE TABLE IF NOT EXISTS proc_test_spec (
              id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
              proc_code VARCHAR(32) NOT NULL,
              atom_code VARCHAR(32) NOT NULL,
              random_min INT NOT NULL,
              random_max INT NOT NULL,
              spectype_code VARCHAR(32) NOT NULL,
              lsl INT NULL,
              usl INT NULL,
              remarks VARCHAR(255) NOT NULL DEFAULT '',
              created_at VARCHAR(32) NOT NULL,
              updated_at VARCHAR(32) NOT NULL,
              UNIQUE KEY uq_proc_atom (proc_code, atom_code),
              CONSTRAINT fk_spec_proc FOREIGN KEY (proc_code) REFERENCES code_master(code),
              CONSTRAINT fk_spec_atom FOREIGN KEY (atom_code) REFERENCES code_master(code),
              CONSTRAINT fk_spec_type FOREIGN KEY (spectype_code) REFERENCES code_master(code)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            """,
            """
            CREATE TABLE IF NOT EXISTS test_result (
              id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
              proc_code VARCHAR(32) NOT NULL,
              atom_code VARCHAR(32) NOT NULL,
              result INT NOT NULL,
              created_at VARCHAR(32) NOT NULL,
              KEY idx_test_result_proc_atom_created_id (proc_code, atom_code, created_at, id),
              KEY idx_test_result_created_id (created_at, id),
              CONSTRAINT fk_result_proc FOREIGN KEY (proc_code) REFERENCES code_master(code),
              CONSTRAINT fk_result_atom FOREIGN KEY (atom_code) REFERENCES code_master(code)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            """,
            """
            CREATE TABLE IF NOT EXISTS app_settings (
              id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
              test_interval INT NOT NULL,
              refresh_interval INT NOT NULL,
              chart_x_cnt INT NOT NULL,
              updated_at VARCHAR(32) NOT NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            """,
            """
            CREATE TABLE IF NOT EXISTS pqms_meta (
              meta_key VARCHAR(64) NOT NULL PRIMARY KEY,
              meta_value TEXT NOT NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            """,
        )
        with self._transaction():
            for stmt in ddl_statements:
                self._execute(stmt)

    def _seed_masters_and_specs(self) -> None:
        for g in INITIAL_CODE_GROUPS:
            self._execute(
                """
                INSERT INTO code_group (code_group, code_group_name, remarks, created_at, updated_at)
                VALUES (%s, %s, %s, %s, %s)
                ON DUPLICATE KEY UPDATE
                  code_group_name = VALUES(code_group_name),
                  remarks = VALUES(remarks),
                  updated_at = VALUES(updated_at)
                """,
                (
                    g["code_group"],
                    g["code_group_name"],
                    g["remarks"],
                    SEED_TIMESTAMP_UTC,
                    SEED_TIMESTAMP_UTC,
                ),
            )

        for m in INITIAL_CODE_MASTERS:
            self._execute(
                """
                INSERT INTO code_master (code, code_name, code_group, remarks, created_at, updated_at)
                VALUES (%s, %s, %s, %s, %s, %s)
                ON DUPLICATE KEY UPDATE
                  code_name = VALUES(code_name),
                  code_group = VALUES(code_group),
                  remarks = VALUES(remarks),
                  updated_at = VALUES(updated_at)
                """,
                (
                    m["code"],
                    m["code_name"],
                    m["code_group"],
                    m["remarks"],
                    SEED_TIMESTAMP_UTC,
                    SEED_TIMESTAMP_UTC,
                ),
            )

        for s in INITIAL_PROC_TEST_SPECS:
            self._execute(
                """
                INSERT INTO proc_test_spec (
                  id, proc_code, atom_code, random_min, random_max, spectype_code, lsl, usl, remarks, created_at, updated_at
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON DUPLICATE KEY UPDATE
                  random_min = VALUES(random_min),
                  random_max = VALUES(random_max),
                  spectype_code = VALUES(spectype_code),
                  lsl = VALUES(lsl),
                  usl = VALUES(usl),
                  remarks = VALUES(remarks),
                  updated_at = VALUES(updated_at)
                """,
                (
                    s["id"],
                    s["proc_code"],
                    s["atom_code"],
                    s["random_min"],
                    s["random_max"],
                    s["spectype_code"],
                    s["lsl"],
                    s["usl"],
                    "",
                    SEED_TIMESTAMP_UTC,
                    SEED_TIMESTAMP_UTC,
                ),
            )

    def _read_specs_internal(self) -> List[Dict[str, Any]]:
        return self._fetchall(
            """
            SELECT id, proc_code, atom_code, random_min, random_max, spectype_code, lsl, usl, remarks, created_at, updated_at
            FROM proc_test_spec
            ORDER BY id ASC
            """
        )

    def _read_settings_internal(self) -> Dict[str, Any]:
        rows = self._fetchall(
            """
            SELECT id, test_interval, refresh_interval, chart_x_cnt, updated_at
            FROM app_settings
            ORDER BY updated_at DESC, id DESC
            """
        )
        if not rows:
            now = now_utc_iso()
            last_id = self._execute(
                """
                INSERT INTO app_settings (test_interval, refresh_interval, chart_x_cnt, updated_at)
                VALUES (%s, %s, %s, %s)
                """,
                (
                    DEFAULT_APP_SETTINGS["test_interval"],
                    DEFAULT_APP_SETTINGS["refresh_interval"],
                    DEFAULT_APP_SETTINGS["chart_x_cnt"],
                    now,
                ),
            )
            return {
                "id": last_id,
                **DEFAULT_APP_SETTINGS,
                "updated_at": now,
            }

        latest = rows[0]
        check = validate_settings_input(
            latest["test_interval"], latest["refresh_interval"], latest["chart_x_cnt"]
        )
        if not check["valid"]:
            now = now_utc_iso()
            self._execute(
                """
                UPDATE app_settings
                SET test_interval = %s, refresh_interval = %s, chart_x_cnt = %s, updated_at = %s
                WHERE id = %s
                """,
                (
                    DEFAULT_APP_SETTINGS["test_interval"],
                    DEFAULT_APP_SETTINGS["refresh_interval"],
                    DEFAULT_APP_SETTINGS["chart_x_cnt"],
                    now,
                    latest["id"],
                ),
            )
            return {
                "id": int(latest["id"]),
                **DEFAULT_APP_SETTINGS,
                "updated_at": now,
            }
        return latest

    def _seed_initial_ticks(self, specs: List[Dict[str, Any]], settings: Dict[str, Any]) -> None:
        interval_ms = int(settings["test_interval"])
        now_ms = int(time.time() * 1000)
        count = int(settings["chart_x_cnt"])
        for i in range(count - 1, -1, -1):
            tick_iso = utc_iso_from_ms(now_ms - i * interval_ms)
            for row in generate_tick_samples(specs, tick_iso):
                self._execute(
                    """
                    INSERT INTO test_result (proc_code, atom_code, result, created_at)
                    VALUES (%s, %s, %s, %s)
                    """,
                    (row["proc_code"], row["atom_code"], row["result"], row["created_at"]),
                )

    def ensure_initialized(self) -> None:
        with self._lock:
            self._ensure_initialized_unlocked()

    def _ensure_initialized_unlocked(self) -> None:
        if self._initialized:
            return
        self._create_schema()
        with self._transaction():
            group_row = self._fetchone("SELECT COUNT(*) AS cnt FROM code_group")
            spec_row = self._fetchone("SELECT COUNT(*) AS cnt FROM proc_test_spec")
            group_cnt = int(group_row["cnt"]) if group_row else 0
            spec_cnt = int(spec_row["cnt"]) if spec_row else 0
            current_ver = self._get_meta("spec_seed_version")

            if self._get_meta("settings_unit_version") != SETTINGS_UNIT_VERSION:
                cnt_row = self._fetchone("SELECT COUNT(*) AS cnt FROM app_settings")
                if cnt_row and int(cnt_row["cnt"]) > 0:
                    self._execute(
                        """
                        UPDATE app_settings
                        SET test_interval = %s, refresh_interval = %s, updated_at = %s
                        """,
                        (
                            DEFAULT_APP_SETTINGS["test_interval"],
                            DEFAULT_APP_SETTINGS["refresh_interval"],
                            now_utc_iso(),
                        ),
                    )
                self._set_meta("settings_unit_version", SETTINGS_UNIT_VERSION)

            if group_cnt == 0 or spec_cnt == 0 or current_ver != SPEC_SEED_VERSION:
                self._seed_masters_and_specs()
                settings = self._read_settings_internal()
                self._execute("DELETE FROM test_result")
                self._seed_initial_ticks(INITIAL_PROC_TEST_SPECS, settings)
                self._set_meta("spec_seed_version", SPEC_SEED_VERSION)
                self._set_meta("seeded", "true")
            else:
                settings = self._read_settings_internal()
                if self._get_meta("seeded") != "true":
                    specs = self._read_specs_internal()
                    result_row = self._fetchone("SELECT COUNT(*) AS cnt FROM test_result")
                    if not result_row or int(result_row["cnt"]) == 0:
                        self._seed_initial_ticks(specs, settings)
                    self._set_meta("seeded", "true")
        self._initialized = True

    def _assert_readable(self) -> None:
        if self._get_meta("simulate_read_error") == "true":
            raise PqmsDatabaseError("MySQL 저장소 읽기 오류가 발생했습니다.")

    def get_dashboard(self, limit_override: Optional[int] = None) -> Dict[str, Any]:
        with self._lock:
            self._ensure_initialized_unlocked()
            self._assert_readable()

            settings = self._read_settings_internal()
            specs = self._read_specs_internal()
            code_masters = self._fetchall(
                """
                SELECT code, code_name, code_group, remarks, created_at, updated_at
                FROM code_master
                ORDER BY code ASC
                """
            )
            count = (
                limit_override
                if limit_override is not None and limit_override in ALLOWED_CHART_COUNTS
                else int(settings["chart_x_cnt"])
            )

            series_by_proc: Dict[str, Dict[str, List[Dict[str, Any]]]] = {}
            for proc_code in PROCESS_ORDER:
                by_atom: Dict[str, List[Dict[str, Any]]] = {}
                for atom_code in ANALYTE_ORDER:
                    rows = self._fetchall(
                        """
                        SELECT id, proc_code, atom_code, result, created_at
                        FROM test_result
                        WHERE proc_code = %s AND atom_code = %s
                        ORDER BY created_at DESC, id DESC
                        LIMIT %s
                        """,
                        (proc_code, atom_code, count),
                    )
                    rows.reverse()
                    by_atom[atom_code] = rows
                series_by_proc[proc_code] = by_atom

            latest_row = self._fetchone(
                """
                SELECT created_at
                FROM test_result
                ORDER BY created_at DESC, id DESC
                LIMIT 1
                """
            )

            return {
                "settings": settings,
                "specs": specs,
                "codeMasters": code_masters,
                "seriesByProc": series_by_proc,
                "latestTimestamp": str(latest_row["created_at"]) if latest_row else None,
            }

    def append_tick(self, timestamp_iso: Optional[str] = None) -> Dict[str, Any]:
        ts = timestamp_iso or now_utc_iso()
        with self._lock:
            self._ensure_initialized_unlocked()
            self._assert_readable()
            with self._transaction():
                specs = self._read_specs_internal()
                inserted: List[Dict[str, Any]] = []
                for row in generate_tick_samples(specs, ts):
                    last_id = self._execute(
                        """
                        INSERT INTO test_result (proc_code, atom_code, result, created_at)
                        VALUES (%s, %s, %s, %s)
                        """,
                        (row["proc_code"], row["atom_code"], row["result"], row["created_at"]),
                    )
                    inserted.append({"id": last_id, **row})

                cutoff = self._fetchone(
                    "SELECT id FROM test_result ORDER BY id DESC LIMIT 1 OFFSET %s",
                    (MAX_STORED_RESULTS,),
                )
                if cutoff is not None:
                    self._execute(
                        "DELETE FROM test_result WHERE id <= %s",
                        (int(cutoff["id"]),),
                    )
            return {"batch": inserted, "latestTimestamp": ts}

    def save_settings(self, test_interval: int, refresh_interval: int, chart_x_cnt: int) -> Dict[str, Any]:
        check = validate_settings_input(test_interval, refresh_interval, chart_x_cnt)
        if not check["valid"]:
            raise ValueError(check.get("message") or "설정이 올바르지 않습니다.")

        now = now_utc_iso()
        with self._lock:
            self._ensure_initialized_unlocked()
            with self._transaction():
                existing = self._fetchall(
                    "SELECT id FROM app_settings ORDER BY updated_at DESC, id DESC"
                )
                if existing:
                    keep_id = int(existing[0]["id"])
                    self._execute(
                        """
                        UPDATE app_settings
                        SET test_interval = %s, refresh_interval = %s, chart_x_cnt = %s, updated_at = %s
                        WHERE id = %s
                        """,
                        (test_interval, refresh_interval, chart_x_cnt, now, keep_id),
                    )
                    if len(existing) > 1:
                        self._execute("DELETE FROM app_settings WHERE id <> %s", (keep_id,))
                    return {
                        "id": keep_id,
                        "test_interval": test_interval,
                        "refresh_interval": refresh_interval,
                        "chart_x_cnt": chart_x_cnt,
                        "updated_at": now,
                    }

                last_id = self._execute(
                    """
                    INSERT INTO app_settings (test_interval, refresh_interval, chart_x_cnt, updated_at)
                    VALUES (%s, %s, %s, %s)
                    """,
                    (test_interval, refresh_interval, chart_x_cnt, now),
                )
                return {
                    "id": last_id,
                    "test_interval": test_interval,
                    "refresh_interval": refresh_interval,
                    "chart_x_cnt": chart_x_cnt,
                    "updated_at": now,
                }

    def reset_settings(self) -> Dict[str, Any]:
        return self.save_settings(
            DEFAULT_APP_SETTINGS["test_interval"],
            DEFAULT_APP_SETTINGS["refresh_interval"],
            DEFAULT_APP_SETTINGS["chart_x_cnt"],
        )

    def clear_results(self) -> None:
        with self._lock:
            self._ensure_initialized_unlocked()
            with self._transaction():
                self._execute("DELETE FROM test_result")
                self._set_meta("seeded", "true")

    def toggle_spec_error(self, enable: bool) -> List[Dict[str, Any]]:
        next_usl = 0 if enable else 105
        now = now_utc_iso()
        with self._lock:
            self._ensure_initialized_unlocked()
            with self._transaction():
                self._execute(
                    """
                    UPDATE proc_test_spec
                    SET usl = %s, updated_at = %s
                    WHERE proc_code = %s AND atom_code = %s
                    """,
                    (next_usl, now, "PROC002", "ATOM004"),
                )
                return self._read_specs_internal()

    def set_simulated_error(self, enabled: bool) -> None:
        with self._lock:
            self._ensure_initialized_unlocked()
            with self._transaction():
                self._set_meta("simulate_read_error", "true" if enabled else "false")

    def reset_all_data(self) -> Dict[str, Any]:
        with self._lock:
            self._ensure_initialized_unlocked()
            with self._transaction():
                self._set_meta("simulate_read_error", "false")
                self._seed_masters_and_specs()
                self._execute("DELETE FROM app_settings")
                settings = self._read_settings_internal()
                self._execute("DELETE FROM test_result")
                self._seed_initial_ticks(INITIAL_PROC_TEST_SPECS, settings)
                self._set_meta("spec_seed_version", SPEC_SEED_VERSION)
                self._set_meta("settings_unit_version", SETTINGS_UNIT_VERSION)
                self._set_meta("seeded", "true")
                return settings

    def get_snapshot(self) -> Dict[str, Any]:
        with self._lock:
            self._ensure_initialized_unlocked()
            code_groups = self._fetchall(
                "SELECT code_group, code_group_name, remarks, created_at, updated_at FROM code_group ORDER BY code_group ASC"
            )
            code_masters = self._fetchall(
                "SELECT code, code_name, code_group, remarks, created_at, updated_at FROM code_master ORDER BY code ASC"
            )
            specs = self._read_specs_internal()
            cnt_row = self._fetchone("SELECT COUNT(*) AS cnt FROM test_result")
            cnt = int(cnt_row["cnt"]) if cnt_row else 0
            latest_results = self._fetchall(
                "SELECT id, proc_code, atom_code, result, created_at FROM test_result ORDER BY created_at DESC, id DESC LIMIT 20"
            )
            settings_rows = self._fetchall(
                "SELECT id, test_interval, refresh_interval, chart_x_cnt, updated_at FROM app_settings ORDER BY updated_at DESC, id DESC"
            )
            return {
                "storageEngine": "hyperflask-mysql",
                "dbInfo": {
                    "host": self.config.host,
                    "port": self.config.port,
                    "database": self.config.database,
                    "user": self.config.user,
                },
                "codeGroups": code_groups,
                "codeMasters": code_masters,
                "specs": specs,
                "resultsCount": cnt,
                "latestResults": latest_results,
                "settingsRows": settings_rows,
            }


_STORE_LOCK = threading.Lock()
_DEFAULT_STORE: Optional[PqmsMySqlStore] = None


def get_store(config: Optional[MySqlConfig] = None) -> PqmsMySqlStore:
    if config is not None:
        store = PqmsMySqlStore(config=config)
        store.ensure_initialized()
        return store

    global _DEFAULT_STORE
    with _STORE_LOCK:
        if _DEFAULT_STORE is None:
            _DEFAULT_STORE = PqmsMySqlStore()
        _DEFAULT_STORE.ensure_initialized()
        return _DEFAULT_STORE
