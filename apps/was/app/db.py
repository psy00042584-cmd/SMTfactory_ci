from __future__ import annotations

import os
import re
import threading
import time
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime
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
    INITIAL_CODE_ITEMS,
    INITIAL_PROC_TEST_SPECS,
    PROCESS_ORDER,
    SEED_TIMESTAMP_UTC,
    generate_tick_samples,
    mysql_dt3_from_iso,
    now_utc_iso,
    utc_iso_from_db_dt,
    utc_iso_from_ms,
    validate_settings_input,
)

SPEC_SEED_VERSION = "2026-12-13-v7"
SETTINGS_UNIT_VERSION = "millisecond-v1"
SCHEMA_MODEL_VERSION = "v2-code-item-pk-dt3"
INDEX_VERSION = "2026-12-13-proc-atom-id-desc"
MAX_STORED_RESULTS = 4000
_PROJECT_ROOT = Path(__file__).resolve().parent.parent
_SAFE_DB_NAME_RE = re.compile(r"^[A-Za-z0-9_]{1,64}$")
_SAFE_IDENT_RE = re.compile(r"^[A-Za-z0-9_]{1,64}$")
_DATETIME_FIELD_NAMES = frozenset({"created_at", "updated_at"})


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


def _normalize_row(row: Dict[str, Any]) -> Dict[str, Any]:
    """Normalize MySQL column keys to lowercase and DATETIME(3) values to ISO-8601 UTC strings."""
    normalized: Dict[str, Any] = {}
    for raw_key, val in row.items():
        key = str(raw_key).lower()
        if isinstance(val, datetime) or (key in _DATETIME_FIELD_NAMES and val is not None):
            normalized[key] = utc_iso_from_db_dt(val)
        else:
            normalized[key] = val
    return normalized


class PqmsMySqlStore:
    def __init__(self, config: Optional[MySqlConfig] = None) -> None:
        self.config = config if config is not None else load_mysql_config()
        self._lock = threading.Lock()
        self._conn: Any = None
        self._initialized = False
        self._table_map: Dict[str, str] = {}

    def _require_driver(self) -> None:
        if pymysql is None or DictCursor is None:
            raise PqmsDatabaseError(
                "PyMySQL 드라이버가 설치되지 않았습니다. 'pip install -r requirements.txt' 또는 'uv sync'를 실행하세요."
            ) from _PYMYSQL_IMPORT_ERROR

    def _resolve_existing_database_name(self, admin_conn: Any) -> Optional[str]:
        with admin_conn.cursor() as cur:
            cur.execute(
                """
                SELECT schema_name AS raw_schema_name
                FROM information_schema.schemata
                WHERE LOWER(schema_name) = LOWER(%s)
                LIMIT 1
                """,
                (self.config.database,),
            )
            row = cur.fetchone()
            if row:
                norm = _normalize_row(dict(row))
                raw_name = str(norm.get("raw_schema_name") or "").strip()
                if raw_name and _SAFE_DB_NAME_RE.fullmatch(raw_name):
                    return raw_name
        return None

    def _connect_raw(self, include_database: bool = True, database_override: Optional[str] = None) -> Any:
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
            kwargs["database"] = database_override or self.config.database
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
            if err_code == 1049:  # Unknown database (or case mismatch on Linux lower_case_table_names=0)
                try:
                    admin_conn = self._connect_raw(include_database=False)
                    try:
                        matched_db = self._resolve_existing_database_name(admin_conn)
                        if matched_db is None:
                            target_db = self.config.database.lower()
                            if not _SAFE_DB_NAME_RE.fullmatch(target_db):
                                raise PqmsDatabaseError("MYSQL_DATABASE 이름이 올바르지 않습니다.")
                            with admin_conn.cursor() as cur:
                                cur.execute(
                                    f"CREATE DATABASE IF NOT EXISTS {target_db} "
                                    "CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
                                )
                            admin_conn.commit()
                            matched_db = target_db
                    finally:
                        admin_conn.close()
                    self.config = MySqlConfig(
                        host=self.config.host,
                        port=self.config.port,
                        database=matched_db,
                        user=self.config.user,
                        password=self.config.password,
                        charset=self.config.charset,
                    )
                    self._conn = self._connect_raw(include_database=True, database_override=matched_db)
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
            return _normalize_row(dict(row)) if row is not None else None

    def _fetchall(self, sql: str, params: Optional[Sequence[Any]] = None) -> List[Dict[str, Any]]:
        conn = self._ensure_connection()
        with conn.cursor() as cur:
            cur.execute(sql, tuple(params) if params is not None else ())
            return [_normalize_row(dict(r)) for r in cur.fetchall()]

    def close(self) -> None:
        with self._lock:
            if self._conn is not None:
                try:
                    self._conn.close()
                finally:
                    self._conn = None

    def _refresh_table_map(self) -> Dict[str, str]:
        table_rows = self._fetchall(
            """
            SELECT
              table_name AS raw_table_name,
              LOWER(table_name) AS lower_table_name
            FROM information_schema.tables
            WHERE LOWER(table_schema) = LOWER(%s)
            """,
            (self.config.database,),
        )
        mapping: Dict[str, str] = {}
        for r in table_rows:
            raw_name = str(r.get("raw_table_name") or "").strip()
            lower_name = str(r.get("lower_table_name") or "").strip().lower()
            if raw_name and lower_name and _SAFE_IDENT_RE.fullmatch(raw_name):
                mapping[lower_name] = raw_name
        self._table_map = mapping
        return mapping

    def _tbl(self, logical_name: str) -> str:
        key = logical_name.strip().lower()
        resolved = self._table_map.get(key, key)
        if not _SAFE_IDENT_RE.fullmatch(resolved):
            raise PqmsDatabaseError(f"허용되지 않은 테이블 식별자입니다: {logical_name}")
        return resolved

    def _get_meta(self, key: str) -> Optional[str]:
        meta_tbl = self._tbl("pqms_meta")
        row = self._fetchone(f"SELECT meta_value FROM {meta_tbl} WHERE meta_key = %s", (key,))
        return str(row["meta_value"]) if row else None

    def _set_meta(self, key: str, value: str) -> None:
        meta_tbl = self._tbl("pqms_meta")
        self._execute(
            f"""
            INSERT INTO {meta_tbl} (meta_key, meta_value) VALUES (%s, %s)
            ON DUPLICATE KEY UPDATE meta_value = VALUES(meta_value)
            """,
            (key, value),
        )

    def _migrate_legacy_schema_if_needed(self) -> Optional[Dict[str, Any]]:
        table_map = self._refresh_table_map()
        existing_tables = set(table_map.keys())

        col_rows = self._fetchall(
            """
            SELECT
              LOWER(table_name) AS table_name,
              LOWER(column_name) AS column_name,
              LOWER(data_type) AS data_type,
              datetime_precision
            FROM information_schema.columns
            WHERE LOWER(table_schema) = LOWER(%s)
            """,
            (self.config.database,),
        )
        cols_by_table: Dict[str, Dict[str, Dict[str, Any]]] = {}
        for r in col_rows:
            tname = str(r["table_name"]).lower()
            cname = str(r["column_name"]).lower()
            cols_by_table.setdefault(tname, {})[cname] = r

        needs_migration = "code_master" in existing_tables

        if not needs_migration and "proc_test_spec" in existing_tables:
            spec_cols = cols_by_table.get("proc_test_spec", {})
            if "proc_test_spec_id" not in spec_cols:
                needs_migration = True
            else:
                for dt_col in ("created_at", "updated_at"):
                    meta = spec_cols.get(dt_col)
                    if not meta or meta["data_type"] != "datetime" or int(meta.get("datetime_precision") or 0) < 3:
                        needs_migration = True

        if not needs_migration and "test_result" in existing_tables:
            res_cols = cols_by_table.get("test_result", {})
            if "proc_result_id" not in res_cols:
                needs_migration = True
            else:
                meta = res_cols.get("created_at")
                if not meta or meta["data_type"] != "datetime" or int(meta.get("datetime_precision") or 0) < 3:
                    needs_migration = True

        if not needs_migration and "app_settings" in existing_tables:
            set_cols = cols_by_table.get("app_settings", {})
            if "app_settings_id" not in set_cols:
                needs_migration = True
            else:
                meta = set_cols.get("updated_at")
                if not meta or meta["data_type"] != "datetime" or int(meta.get("datetime_precision") or 0) < 3:
                    needs_migration = True

        for tname in ("code_group", "code_item"):
            if not needs_migration and tname in existing_tables:
                tcols = cols_by_table.get(tname, {})
                for dt_col in ("created_at", "updated_at"):
                    meta = tcols.get(dt_col)
                    if not meta or meta["data_type"] != "datetime" or int(meta.get("datetime_precision") or 0) < 3:
                        needs_migration = True

        if not needs_migration:
            return None

        preserved_settings: Optional[Dict[str, Any]] = None
        if "app_settings" in existing_tables:
            set_cols = cols_by_table.get("app_settings", {})
            order_col = "app_settings_id" if "app_settings_id" in set_cols else "id"
            settings_tbl = self._tbl("app_settings")
            try:
                row = self._fetchone(
                    f"""
                    SELECT test_interval, refresh_interval, chart_x_cnt, updated_at
                    FROM {settings_tbl}
                    ORDER BY updated_at DESC, {order_col} DESC
                    LIMIT 1
                    """
                )
                if row is not None:
                    check = validate_settings_input(
                        int(row["test_interval"]),
                        int(row["refresh_interval"]),
                        int(row["chart_x_cnt"]),
                    )
                    if check["valid"]:
                        preserved_settings = {
                            "test_interval": int(row["test_interval"]),
                            "refresh_interval": int(row["refresh_interval"]),
                            "chart_x_cnt": int(row["chart_x_cnt"]),
                            "updated_at": utc_iso_from_db_dt(row["updated_at"]) or now_utc_iso(),
                        }
            except Exception:
                preserved_settings = None

        self._execute("SET FOREIGN_KEY_CHECKS = 0")
        try:
            for drop_lower in (
                "test_result",
                "proc_test_spec",
                "app_settings",
                "code_master",
                "code_item",
                "code_group",
            ):
                actual_tbl = table_map.get(drop_lower)
                if actual_tbl and _SAFE_IDENT_RE.fullmatch(actual_tbl):
                    self._execute(f"DROP TABLE IF EXISTS {actual_tbl}")
        finally:
            self._execute("SET FOREIGN_KEY_CHECKS = 1")

        self._refresh_table_map()
        return preserved_settings

    def _create_schema(self) -> None:
        existing = self._refresh_table_map()
        ddl_by_table: Tuple[Tuple[str, str], ...] = (
            (
                "code_group",
                """
                CREATE TABLE IF NOT EXISTS code_group (
                  code_group VARCHAR(32) NOT NULL PRIMARY KEY,
                  code_group_name VARCHAR(100) NOT NULL,
                  remarks VARCHAR(255) NOT NULL DEFAULT '',
                  created_at DATETIME(3) NOT NULL,
                  updated_at DATETIME(3) NOT NULL
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
                """,
            ),
            (
                "code_item",
                f"""
                CREATE TABLE IF NOT EXISTS code_item (
                  code VARCHAR(32) NOT NULL PRIMARY KEY,
                  code_name VARCHAR(100) NOT NULL,
                  code_group VARCHAR(32) NOT NULL,
                  remarks VARCHAR(255) NOT NULL DEFAULT '',
                  created_at DATETIME(3) NOT NULL,
                  updated_at DATETIME(3) NOT NULL,
                  CONSTRAINT fk_code_item_group
                    FOREIGN KEY (code_group) REFERENCES {self._tbl("code_group")}(code_group)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
                """,
            ),
            (
                "proc_test_spec",
                f"""
                CREATE TABLE IF NOT EXISTS proc_test_spec (
                  proc_test_spec_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
                  proc_code VARCHAR(32) NOT NULL,
                  atom_code VARCHAR(32) NOT NULL,
                  random_min INT NOT NULL,
                  random_max INT NOT NULL,
                  spectype_code VARCHAR(32) NOT NULL,
                  lsl INT NULL,
                  usl INT NULL,
                  remarks VARCHAR(255) NOT NULL DEFAULT '',
                  created_at DATETIME(3) NOT NULL,
                  updated_at DATETIME(3) NOT NULL,
                  UNIQUE KEY uq_proc_atom (proc_code, atom_code),
                  CONSTRAINT fk_spec_proc FOREIGN KEY (proc_code) REFERENCES {self._tbl("code_item")}(code),
                  CONSTRAINT fk_spec_atom FOREIGN KEY (atom_code) REFERENCES {self._tbl("code_item")}(code),
                  CONSTRAINT fk_spec_type FOREIGN KEY (spectype_code) REFERENCES {self._tbl("code_item")}(code)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
                """,
            ),
            (
                "test_result",
                f"""
                CREATE TABLE IF NOT EXISTS test_result (
                  proc_result_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
                  proc_code VARCHAR(32) NOT NULL,
                  atom_code VARCHAR(32) NOT NULL,
                  result INT NOT NULL,
                  created_at DATETIME(3) NOT NULL,
                  KEY idx_test_result_proc_atom_id (proc_code, atom_code, proc_result_id DESC),
                  KEY idx_test_result_created_id (created_at DESC, proc_result_id DESC),
                  CONSTRAINT fk_result_proc FOREIGN KEY (proc_code) REFERENCES {self._tbl("code_item")}(code),
                  CONSTRAINT fk_result_atom FOREIGN KEY (atom_code) REFERENCES {self._tbl("code_item")}(code)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
                """,
            ),
            (
                "app_settings",
                """
                CREATE TABLE IF NOT EXISTS app_settings (
                  app_settings_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
                  test_interval INT NOT NULL,
                  refresh_interval INT NOT NULL,
                  chart_x_cnt INT NOT NULL,
                  updated_at DATETIME(3) NOT NULL
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
                """,
            ),
            (
                "pqms_meta",
                """
                CREATE TABLE IF NOT EXISTS pqms_meta (
                  meta_key VARCHAR(64) NOT NULL PRIMARY KEY,
                  meta_value TEXT NOT NULL
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
                """,
            ),
        )
        with self._transaction():
            for table_key, stmt in ddl_by_table:
                if table_key not in existing:
                    self._execute(stmt)
                    existing[table_key] = table_key
                    self._table_map[table_key] = table_key
        self._refresh_table_map()

    def _ensure_test_result_indexes(self) -> None:
        result_tbl = self._tbl("test_result")
        stat_rows = self._fetchall(
            """
            SELECT
              index_name AS raw_index_name,
              LOWER(index_name) AS lower_index_name,
              seq_in_index,
              LOWER(column_name) AS column_name,
              UPPER(COALESCE(collation, 'A')) AS collation
            FROM information_schema.statistics
            WHERE LOWER(table_schema) = LOWER(%s)
              AND LOWER(table_name) = LOWER(%s)
            ORDER BY seq_in_index ASC
            """,
            (self.config.database, result_tbl),
        )

        indexes: Dict[str, List[Tuple[str, str]]] = {}
        raw_index_names: Dict[str, str] = {}
        for r in stat_rows:
            idx_lower = str(r["lower_index_name"]).lower()
            raw_idx = str(r["raw_index_name"])
            raw_index_names[idx_lower] = raw_idx
            indexes.setdefault(idx_lower, []).append(
                (str(r["column_name"]).lower(), str(r["collation"]).upper())
            )

        current_idx_ver = self._get_meta("index_version")

        if "idx_test_result_proc_atom_created_id" in raw_index_names:
            raw_old = raw_index_names["idx_test_result_proc_atom_created_id"]
            if _SAFE_IDENT_RE.fullmatch(raw_old):
                self._execute(f"DROP INDEX {raw_old} ON {result_tbl}")

        proc_atom_cols = indexes.get("idx_test_result_proc_atom_id")
        proc_atom_exact_desc = proc_atom_cols == [
            ("proc_code", "A"),
            ("atom_code", "A"),
            ("proc_result_id", "D"),
        ]
        proc_atom_col_names_ok = (
            proc_atom_cols is not None
            and [c for c, _ in proc_atom_cols] == ["proc_code", "atom_code", "proc_result_id"]
        )
        if not proc_atom_exact_desc and (not proc_atom_col_names_ok or current_idx_ver != INDEX_VERSION):
            if "idx_test_result_proc_atom_id" in raw_index_names:
                raw_idx = raw_index_names["idx_test_result_proc_atom_id"]
                if _SAFE_IDENT_RE.fullmatch(raw_idx):
                    self._execute(f"DROP INDEX {raw_idx} ON {result_tbl}")
            self._execute(
                f"CREATE INDEX idx_test_result_proc_atom_id ON {result_tbl} (proc_code, atom_code, proc_result_id DESC)"
            )

        created_id_cols = indexes.get("idx_test_result_created_id")
        created_id_exact_desc = created_id_cols == [
            ("created_at", "D"),
            ("proc_result_id", "D"),
        ]
        created_id_names_ok = (
            created_id_cols is not None
            and [c for c, _ in created_id_cols] == ["created_at", "proc_result_id"]
        )
        if not created_id_exact_desc and (not created_id_names_ok or current_idx_ver != INDEX_VERSION):
            if "idx_test_result_created_id" in raw_index_names:
                raw_idx = raw_index_names["idx_test_result_created_id"]
                if _SAFE_IDENT_RE.fullmatch(raw_idx):
                    self._execute(f"DROP INDEX {raw_idx} ON {result_tbl}")
            self._execute(
                f"CREATE INDEX idx_test_result_created_id ON {result_tbl} (created_at DESC, proc_result_id DESC)"
            )

        if current_idx_ver != INDEX_VERSION:
            self._set_meta("index_version", INDEX_VERSION)

    def _seed_items_and_specs(self) -> None:
        seed_dt3 = mysql_dt3_from_iso(SEED_TIMESTAMP_UTC)
        group_tbl = self._tbl("code_group")
        item_tbl = self._tbl("code_item")
        spec_tbl = self._tbl("proc_test_spec")

        for g in INITIAL_CODE_GROUPS:
            self._execute(
                f"""
                INSERT INTO {group_tbl} (code_group, code_group_name, remarks, created_at, updated_at)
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
                    seed_dt3,
                    seed_dt3,
                ),
            )

        for m in INITIAL_CODE_ITEMS:
            self._execute(
                f"""
                INSERT INTO {item_tbl} (code, code_name, code_group, remarks, created_at, updated_at)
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
                    seed_dt3,
                    seed_dt3,
                ),
            )

        for s in INITIAL_PROC_TEST_SPECS:
            self._execute(
                f"""
                INSERT INTO {spec_tbl} (
                  proc_test_spec_id, proc_code, atom_code, random_min, random_max, spectype_code, lsl, usl, remarks, created_at, updated_at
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
                    s["proc_test_spec_id"],
                    s["proc_code"],
                    s["atom_code"],
                    s["random_min"],
                    s["random_max"],
                    s["spectype_code"],
                    s["lsl"],
                    s["usl"],
                    "",
                    seed_dt3,
                    seed_dt3,
                ),
            )

    def _read_specs_internal(self) -> List[Dict[str, Any]]:
        spec_tbl = self._tbl("proc_test_spec")
        return self._fetchall(
            f"""
            SELECT proc_test_spec_id, proc_code, atom_code, random_min, random_max, spectype_code, lsl, usl, remarks, created_at, updated_at
            FROM {spec_tbl}
            ORDER BY proc_test_spec_id ASC
            """
        )

    def _read_settings_internal(self) -> Dict[str, Any]:
        settings_tbl = self._tbl("app_settings")
        rows = self._fetchall(
            f"""
            SELECT app_settings_id, test_interval, refresh_interval, chart_x_cnt, updated_at
            FROM {settings_tbl}
            ORDER BY updated_at DESC, app_settings_id DESC
            """
        )
        if not rows:
            now_iso = now_utc_iso()
            last_id = self._execute(
                f"""
                INSERT INTO {settings_tbl} (test_interval, refresh_interval, chart_x_cnt, updated_at)
                VALUES (%s, %s, %s, %s)
                """,
                (
                    DEFAULT_APP_SETTINGS["test_interval"],
                    DEFAULT_APP_SETTINGS["refresh_interval"],
                    DEFAULT_APP_SETTINGS["chart_x_cnt"],
                    mysql_dt3_from_iso(now_iso),
                ),
            )
            return {
                "app_settings_id": last_id,
                **DEFAULT_APP_SETTINGS,
                "updated_at": now_iso,
            }

        latest = rows[0]
        check = validate_settings_input(
            latest["test_interval"], latest["refresh_interval"], latest["chart_x_cnt"]
        )
        if not check["valid"]:
            now_iso = now_utc_iso()
            self._execute(
                f"""
                UPDATE {settings_tbl}
                SET test_interval = %s, refresh_interval = %s, chart_x_cnt = %s, updated_at = %s
                WHERE app_settings_id = %s
                """,
                (
                    DEFAULT_APP_SETTINGS["test_interval"],
                    DEFAULT_APP_SETTINGS["refresh_interval"],
                    DEFAULT_APP_SETTINGS["chart_x_cnt"],
                    mysql_dt3_from_iso(now_iso),
                    latest["app_settings_id"],
                ),
            )
            return {
                "app_settings_id": int(latest["app_settings_id"]),
                **DEFAULT_APP_SETTINGS,
                "updated_at": now_iso,
            }
        return latest

    def _seed_initial_ticks(self, specs: List[Dict[str, Any]], settings: Dict[str, Any]) -> None:
        result_tbl = self._tbl("test_result")
        interval_ms = int(settings["test_interval"])
        now_ms = int(time.time() * 1000)
        count = int(settings["chart_x_cnt"])
        for i in range(count - 1, -1, -1):
            tick_iso = utc_iso_from_ms(now_ms - i * interval_ms)
            tick_dt3 = mysql_dt3_from_iso(tick_iso)
            for row in generate_tick_samples(specs, tick_iso):
                self._execute(
                    f"""
                    INSERT INTO {result_tbl} (proc_code, atom_code, result, created_at)
                    VALUES (%s, %s, %s, %s)
                    """,
                    (row["proc_code"], row["atom_code"], row["result"], tick_dt3),
                )

    def ensure_initialized(self) -> None:
        with self._lock:
            self._ensure_initialized_unlocked()

    def _ensure_initialized_unlocked(self) -> None:
        if self._initialized:
            return
        preserved_settings = self._migrate_legacy_schema_if_needed()
        self._create_schema()
        settings_tbl = self._tbl("app_settings")
        group_tbl = self._tbl("code_group")
        spec_tbl = self._tbl("proc_test_spec")
        result_tbl = self._tbl("test_result")

        with self._transaction():
            self._ensure_test_result_indexes()

            if preserved_settings is not None:
                cnt_row = self._fetchone(f"SELECT COUNT(*) AS cnt FROM {settings_tbl}")
                if not cnt_row or int(cnt_row["cnt"]) == 0:
                    self._execute(
                        f"""
                        INSERT INTO {settings_tbl} (test_interval, refresh_interval, chart_x_cnt, updated_at)
                        VALUES (%s, %s, %s, %s)
                        """,
                        (
                            preserved_settings["test_interval"],
                            preserved_settings["refresh_interval"],
                            preserved_settings["chart_x_cnt"],
                            mysql_dt3_from_iso(preserved_settings["updated_at"]),
                        ),
                    )

            group_row = self._fetchone(f"SELECT COUNT(*) AS cnt FROM {group_tbl}")
            spec_row = self._fetchone(f"SELECT COUNT(*) AS cnt FROM {spec_tbl}")
            group_cnt = int(group_row["cnt"]) if group_row else 0
            spec_cnt = int(spec_row["cnt"]) if spec_row else 0
            current_ver = self._get_meta("spec_seed_version")
            current_model_ver = self._get_meta("schema_model_version")

            if self._get_meta("settings_unit_version") != SETTINGS_UNIT_VERSION:
                cnt_row = self._fetchone(f"SELECT COUNT(*) AS cnt FROM {settings_tbl}")
                if cnt_row and int(cnt_row["cnt"]) > 0:
                    self._execute(
                        f"""
                        UPDATE {settings_tbl}
                        SET test_interval = %s, refresh_interval = %s, updated_at = %s
                        """,
                        (
                            DEFAULT_APP_SETTINGS["test_interval"],
                            DEFAULT_APP_SETTINGS["refresh_interval"],
                            mysql_dt3_from_iso(now_utc_iso()),
                        ),
                    )
                self._set_meta("settings_unit_version", SETTINGS_UNIT_VERSION)

            if (
                group_cnt == 0
                or spec_cnt == 0
                or current_ver != SPEC_SEED_VERSION
                or current_model_ver != SCHEMA_MODEL_VERSION
            ):
                self._seed_items_and_specs()
                settings = self._read_settings_internal()
                self._execute(f"DELETE FROM {result_tbl}")
                self._seed_initial_ticks(INITIAL_PROC_TEST_SPECS, settings)
                self._set_meta("spec_seed_version", SPEC_SEED_VERSION)
                self._set_meta("schema_model_version", SCHEMA_MODEL_VERSION)
                self._set_meta("seeded", "true")
            else:
                settings = self._read_settings_internal()
                if self._get_meta("seeded") != "true":
                    specs = self._read_specs_internal()
                    result_row = self._fetchone(f"SELECT COUNT(*) AS cnt FROM {result_tbl}")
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
            item_tbl = self._tbl("code_item")
            result_tbl = self._tbl("test_result")

            code_items = self._fetchall(
                f"""
                SELECT code, code_name, code_group, remarks, created_at, updated_at
                FROM {item_tbl}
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
                        f"""
                        SELECT proc_result_id, proc_code, atom_code, result, created_at
                        FROM {result_tbl}
                        WHERE proc_code = %s AND atom_code = %s
                        ORDER BY proc_result_id DESC
                        LIMIT %s
                        """,
                        (proc_code, atom_code, count),
                    )
                    rows.reverse()
                    by_atom[atom_code] = rows
                series_by_proc[proc_code] = by_atom

            latest_row = self._fetchone(
                f"""
                SELECT created_at
                FROM {result_tbl}
                ORDER BY created_at DESC, proc_result_id DESC
                LIMIT 1
                """
            )

            return {
                "settings": settings,
                "specs": specs,
                "codeItems": code_items,
                "seriesByProc": series_by_proc,
                "latestTimestamp": latest_row["created_at"] if latest_row else None,
            }

    def append_tick(self, timestamp_iso: Optional[str] = None) -> Dict[str, Any]:
        ts = utc_iso_from_db_dt(timestamp_iso) if timestamp_iso else now_utc_iso()
        dt3_val = mysql_dt3_from_iso(ts)
        with self._lock:
            self._ensure_initialized_unlocked()
            self._assert_readable()
            result_tbl = self._tbl("test_result")
            with self._transaction():
                specs = self._read_specs_internal()
                inserted: List[Dict[str, Any]] = []
                for row in generate_tick_samples(specs, ts):
                    last_id = self._execute(
                        f"""
                        INSERT INTO {result_tbl} (proc_code, atom_code, result, created_at)
                        VALUES (%s, %s, %s, %s)
                        """,
                        (row["proc_code"], row["atom_code"], row["result"], dt3_val),
                    )
                    inserted.append({"proc_result_id": last_id, **row})

                cutoff = self._fetchone(
                    f"SELECT proc_result_id FROM {result_tbl} ORDER BY proc_result_id DESC LIMIT 1 OFFSET %s",
                    (MAX_STORED_RESULTS,),
                )
                if cutoff is not None:
                    self._execute(
                        f"DELETE FROM {result_tbl} WHERE proc_result_id <= %s",
                        (int(cutoff["proc_result_id"]),),
                    )
            return {"batch": inserted, "latestTimestamp": ts}

    def save_settings(self, test_interval: int, refresh_interval: int, chart_x_cnt: int) -> Dict[str, Any]:
        check = validate_settings_input(test_interval, refresh_interval, chart_x_cnt)
        if not check["valid"]:
            raise ValueError(check.get("message") or "설정이 올바르지 않습니다.")

        now_iso = now_utc_iso()
        now_dt3 = mysql_dt3_from_iso(now_iso)
        with self._lock:
            self._ensure_initialized_unlocked()
            settings_tbl = self._tbl("app_settings")
            with self._transaction():
                existing = self._fetchall(
                    f"SELECT app_settings_id FROM {settings_tbl} ORDER BY updated_at DESC, app_settings_id DESC"
                )
                if existing:
                    keep_id = int(existing[0]["app_settings_id"])
                    self._execute(
                        f"""
                        UPDATE {settings_tbl}
                        SET test_interval = %s, refresh_interval = %s, chart_x_cnt = %s, updated_at = %s
                        WHERE app_settings_id = %s
                        """,
                        (test_interval, refresh_interval, chart_x_cnt, now_dt3, keep_id),
                    )
                    if len(existing) > 1:
                        self._execute(
                            f"DELETE FROM {settings_tbl} WHERE app_settings_id <> %s",
                            (keep_id,),
                        )
                    return {
                        "app_settings_id": keep_id,
                        "test_interval": test_interval,
                        "refresh_interval": refresh_interval,
                        "chart_x_cnt": chart_x_cnt,
                        "updated_at": now_iso,
                    }

                last_id = self._execute(
                    f"""
                    INSERT INTO {settings_tbl} (test_interval, refresh_interval, chart_x_cnt, updated_at)
                    VALUES (%s, %s, %s, %s)
                    """,
                    (test_interval, refresh_interval, chart_x_cnt, now_dt3),
                )
                return {
                    "app_settings_id": last_id,
                    "test_interval": test_interval,
                    "refresh_interval": refresh_interval,
                    "chart_x_cnt": chart_x_cnt,
                    "updated_at": now_iso,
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
            result_tbl = self._tbl("test_result")
            with self._transaction():
                self._execute(f"DELETE FROM {result_tbl}")
                self._set_meta("seeded", "true")

    def toggle_spec_error(self, enable: bool) -> List[Dict[str, Any]]:
        next_usl = 0 if enable else 105
        now_dt3 = mysql_dt3_from_iso(now_utc_iso())
        with self._lock:
            self._ensure_initialized_unlocked()
            spec_tbl = self._tbl("proc_test_spec")
            with self._transaction():
                self._execute(
                    f"""
                    UPDATE {spec_tbl}
                    SET usl = %s, updated_at = %s
                    WHERE proc_code = %s AND atom_code = %s
                    """,
                    (next_usl, now_dt3, "PROC002", "ATOM004"),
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
            settings_tbl = self._tbl("app_settings")
            result_tbl = self._tbl("test_result")
            with self._transaction():
                self._set_meta("simulate_read_error", "false")
                self._seed_items_and_specs()
                self._execute(f"DELETE FROM {settings_tbl}")
                settings = self._read_settings_internal()
                self._execute(f"DELETE FROM {result_tbl}")
                self._seed_initial_ticks(INITIAL_PROC_TEST_SPECS, settings)
                self._set_meta("spec_seed_version", SPEC_SEED_VERSION)
                self._set_meta("settings_unit_version", SETTINGS_UNIT_VERSION)
                self._set_meta("schema_model_version", SCHEMA_MODEL_VERSION)
                self._set_meta("index_version", INDEX_VERSION)
                self._set_meta("seeded", "true")
                return settings

    def recreate_tables(self) -> Dict[str, Any]:
        with self._lock:
            self._ensure_connection()
            table_map = self._refresh_table_map()
            self._execute("SET FOREIGN_KEY_CHECKS = 0")
            try:
                for drop_lower in (
                    "test_result",
                    "proc_test_spec",
                    "app_settings",
                    "code_master",
                    "code_item",
                    "code_group",
                    "pqms_meta",
                ):
                    actual_tbl = table_map.get(drop_lower) or drop_lower
                    if _SAFE_IDENT_RE.fullmatch(actual_tbl):
                        self._execute(f"DROP TABLE IF EXISTS {actual_tbl}")
            finally:
                self._execute("SET FOREIGN_KEY_CHECKS = 1")

            self._table_map = {}
            self._initialized = False
            self._ensure_initialized_unlocked()
            return self._read_settings_internal()

    def get_snapshot(self) -> Dict[str, Any]:
        with self._lock:
            self._ensure_initialized_unlocked()
            group_tbl = self._tbl("code_group")
            item_tbl = self._tbl("code_item")
            result_tbl = self._tbl("test_result")
            settings_tbl = self._tbl("app_settings")

            code_groups = self._fetchall(
                f"SELECT code_group, code_group_name, remarks, created_at, updated_at FROM {group_tbl} ORDER BY code_group ASC"
            )
            code_items = self._fetchall(
                f"SELECT code, code_name, code_group, remarks, created_at, updated_at FROM {item_tbl} ORDER BY code ASC"
            )
            specs = self._read_specs_internal()
            cnt_row = self._fetchone(f"SELECT COUNT(*) AS cnt FROM {result_tbl}")
            cnt = int(cnt_row["cnt"]) if cnt_row else 0
            latest_results = self._fetchall(
                f"SELECT proc_result_id, proc_code, atom_code, result, created_at FROM {result_tbl} ORDER BY created_at DESC, proc_result_id DESC LIMIT 20"
            )
            settings_rows = self._fetchall(
                f"SELECT app_settings_id, test_interval, refresh_interval, chart_x_cnt, updated_at FROM {settings_tbl} ORDER BY updated_at DESC, app_settings_id DESC"
            )
            var_row = self._fetchone("SHOW VARIABLES LIKE 'lower_case_table_names'")
            lower_case_val: Optional[int] = None
            if var_row is not None and "value" in var_row:
                try:
                    lower_case_val = int(var_row["value"])
                except (TypeError, ValueError):
                    lower_case_val = None

            return {
                "storageEngine": "hyperflask-mysql",
                "dbInfo": {
                    "host": self.config.host,
                    "port": self.config.port,
                    "database": self.config.database,
                    "user": self.config.user,
                    "lowerCaseTableNames": lower_case_val,
                },
                "codeGroups": code_groups,
                "codeItems": code_items,
                "specs": specs,
                "resultsCount": cnt,
                "latestResults": latest_results,
                "settingsRows": settings_rows,
            }


_STORE_LOCK = threading.Lock()
_DEFAULT_STORE: Optional[PqmsMySqlStore] = None


def get_store(
    config: Optional[MySqlConfig] = None,
    ensure_init: bool = True,
) -> PqmsMySqlStore:
    if config is not None:
        store = PqmsMySqlStore(config=config)
        if ensure_init:
            store.ensure_initialized()
        return store

    global _DEFAULT_STORE
    with _STORE_LOCK:
        if _DEFAULT_STORE is None:
            _DEFAULT_STORE = PqmsMySqlStore()
        if ensure_init:
            _DEFAULT_STORE.ensure_initialized()
        return _DEFAULT_STORE
