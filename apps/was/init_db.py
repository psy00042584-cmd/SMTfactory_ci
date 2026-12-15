from __future__ import annotations

import argparse
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from app.db import PqmsDatabaseError, get_store


def main() -> None:
    parser = argparse.ArgumentParser(description="PQMS MySQL 테이블 생성 및 초기 데이터 초기화 스크립트")
    parser.add_argument(
        "--reset",
        action="store_true",
        help="기존 설정/측정 데이터를 초기화하고 초기 규격 및 샘플 10틱(200건)을 다시 생성합니다.",
    )
    args = parser.parse_args()

    try:
        if args.reset:
            store = PqmsMySqlStore()
            store.recreate_database_schema()
            store.ensure_initialized()
        else:
            store = get_store()
        snap = store.get_snapshot()
    except PqmsDatabaseError as exc:
        print(f"[PQMS MySQL 초기화 실패] {exc}", file=sys.stderr)
        print("1) .env 파일(또는 환경변수 MYSQL_HOST/PORT/DATABASE/USER/PASSWORD)을 확인하세요.", file=sys.stderr)
        print("2) MySQL 서버가 실행 중인지와 pqms 데이터베이스/계정 권한을 확인하세요.", file=sys.stderr)
        sys.exit(1)

    print("[PQMS MySQL 초기화 완료]")
    print(f" - code_group: {len(snap['codeGroups'])}건")
    print(f" - code_item: {len(snap['codeItems'])}건")
    print(f" - proc_test_spec: {len(snap['specs'])}건")
    print(f" - app_settings: {len(snap['settingsRows'])}행")
    print(f" - test_result: {snap['resultsCount']}건")

    lctn = (snap.get("dbInfo") or {}).get("lowerCaseTableNames")
    if lctn == 0:
        print(
            "[안내] 현재 MySQL 서버의 lower_case_table_names=0 입니다. "
            "모든 테이블·컬럼은 소문자 및 utf8mb4_unicode_ci로 생성되었으나, "
            "MySQL 서버 자체 설정(lower_case_table_names)은 서버 초기화 옵션으로만 변경 가능합니다."
        )


if __name__ == "__main__":
    main()
