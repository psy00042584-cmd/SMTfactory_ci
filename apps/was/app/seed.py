from __future__ import annotations

from typing import Any, Dict, List

DEFAULT_APP_SETTINGS = {
    "test_interval": 5000,     # 1/1000s units -> 5000 = 5s
    "refresh_interval": 5000,  # 1/1000s units -> 5000 = 5s
    "chart_x_cnt": 10,
}

SEED_TIMESTAMP_UTC = "2026-12-11T00:00:00.000Z"

INITIAL_CODE_GROUPS: List[Dict[str, str]] = [
    {"code_group": "PROC", "code_group_name": "공정", "remarks": "제조 공정"},
    {"code_group": "ATOM", "code_group_name": "감시 대상", "remarks": "공정 품질 감시 대상(원소)"},
    {"code_group": "SPTY", "code_group_name": "규격타입", "remarks": "공정별 합부 판정을 위한 규격 타입"},
]

INITIAL_CODE_ITEMS: List[Dict[str, str]] = [
    {"code": "PROC001", "code_name": "원료 투입 공정", "code_group": "PROC", "remarks": "원료(LOX)를 공장에 투입"},
    {"code": "PROC002", "code_name": "메탄 제거 공정", "code_group": "PROC", "remarks": "폭발성이 있어서 공정 초기 단계에서 제거"},
    {"code": "PROC003", "code_name": "수분 제거 공정", "code_group": "PROC", "remarks": "산소를 물로 만들어서 제거"},
    {"code": "PROC004", "code_name": "Kr 분리 정제 공정", "code_group": "PROC", "remarks": "Xe, Kr를 분리하여 Kr을 정제"},
    {"code": "PROC005", "code_name": "Xe 분리 정제 공정", "code_group": "PROC", "remarks": "Xe, Kr를 분리하여 Xe을 정제"},
    {"code": "ATOM001", "code_name": "Xe", "code_group": "ATOM", "remarks": "제논, 비활성 희귀 가스"},
    {"code": "ATOM002", "code_name": "Kr", "code_group": "ATOM", "remarks": "크립톤, 비활성 희귀 가스"},
    {"code": "ATOM003", "code_name": "O₂", "code_group": "ATOM", "remarks": "산소"},
    {"code": "ATOM004", "code_name": "THC", "code_group": "ATOM", "remarks": "메탄, 에탄, 프로판, 부탄 등의 가스"},
    {"code": "SPTY001", "code_name": "규격 없음", "code_group": "SPTY", "remarks": "판정이 필요 없는 초기 공정에 사용"},
    {"code": "SPTY002", "code_name": "범위", "code_group": "SPTY", "remarks": "LSL - USL 범위일 경우 합격"},
    {"code": "SPTY003", "code_name": "상한이하", "code_group": "SPTY", "remarks": "USL 이하일 경우 합격"},
    {"code": "SPTY004", "code_name": "하한이상", "code_group": "SPTY", "remarks": "LSL 이상일 경우 합격"},
]

INITIAL_PROC_TEST_SPECS: List[Dict[str, Any]] = [
    {"proc_test_spec_id": 1, "proc_code": "PROC001", "atom_code": "ATOM001", "random_min": 455, "random_max": 545, "spectype_code": "SPTY001", "lsl": None, "usl": None},
    {"proc_test_spec_id": 2, "proc_code": "PROC001", "atom_code": "ATOM002", "random_min": 182, "random_max": 218, "spectype_code": "SPTY001", "lsl": None, "usl": None},
    {"proc_test_spec_id": 3, "proc_code": "PROC001", "atom_code": "ATOM003", "random_min": 7280, "random_max": 8720, "spectype_code": "SPTY001", "lsl": None, "usl": None},
    {"proc_test_spec_id": 4, "proc_code": "PROC001", "atom_code": "ATOM004", "random_min": 1183, "random_max": 1417, "spectype_code": "SPTY001", "lsl": None, "usl": None},
    {"proc_test_spec_id": 5, "proc_code": "PROC002", "atom_code": "ATOM001", "random_min": 523, "random_max": 626, "spectype_code": "SPTY001", "lsl": None, "usl": None},
    {"proc_test_spec_id": 6, "proc_code": "PROC002", "atom_code": "ATOM002", "random_min": 209, "random_max": 251, "spectype_code": "SPTY001", "lsl": None, "usl": None},
    {"proc_test_spec_id": 7, "proc_code": "PROC002", "atom_code": "ATOM003", "random_min": 8368, "random_max": 10023, "spectype_code": "SPTY001", "lsl": None, "usl": None},
    {"proc_test_spec_id": 8, "proc_code": "PROC002", "atom_code": "ATOM004", "random_min": 0, "random_max": 108, "spectype_code": "SPTY003", "lsl": None, "usl": 105},
    {"proc_test_spec_id": 9, "proc_code": "PROC003", "atom_code": "ATOM001", "random_min": 6500, "random_max": 7786, "spectype_code": "SPTY001", "lsl": None, "usl": None},
    {"proc_test_spec_id": 10, "proc_code": "PROC003", "atom_code": "ATOM002", "random_min": 2600, "random_max": 3114, "spectype_code": "SPTY001", "lsl": None, "usl": None},
    {"proc_test_spec_id": 11, "proc_code": "PROC003", "atom_code": "ATOM003", "random_min": 0, "random_max": 108, "spectype_code": "SPTY003", "lsl": None, "usl": 105},
    {"proc_test_spec_id": 12, "proc_code": "PROC003", "atom_code": "ATOM004", "random_min": 0, "random_max": 98, "spectype_code": "SPTY003", "lsl": None, "usl": 95},
    {"proc_test_spec_id": 13, "proc_code": "PROC004", "atom_code": "ATOM001", "random_min": 0, "random_max": 108, "spectype_code": "SPTY003", "lsl": None, "usl": 105},
    {"proc_test_spec_id": 14, "proc_code": "PROC004", "atom_code": "ATOM002", "random_min": 9100, "random_max": 10900, "spectype_code": "SPTY001", "lsl": None, "usl": None},
    {"proc_test_spec_id": 15, "proc_code": "PROC004", "atom_code": "ATOM003", "random_min": 0, "random_max": 98, "spectype_code": "SPTY003", "lsl": None, "usl": 95},
    {"proc_test_spec_id": 16, "proc_code": "PROC004", "atom_code": "ATOM004", "random_min": 0, "random_max": 87, "spectype_code": "SPTY003", "lsl": None, "usl": 84},
    {"proc_test_spec_id": 17, "proc_code": "PROC005", "atom_code": "ATOM001", "random_min": 9100, "random_max": 10900, "spectype_code": "SPTY001", "lsl": None, "usl": None},
    {"proc_test_spec_id": 18, "proc_code": "PROC005", "atom_code": "ATOM002", "random_min": 0, "random_max": 108, "spectype_code": "SPTY003", "lsl": None, "usl": 105},
    {"proc_test_spec_id": 19, "proc_code": "PROC005", "atom_code": "ATOM003", "random_min": 0, "random_max": 98, "spectype_code": "SPTY003", "lsl": None, "usl": 95},
    {"proc_test_spec_id": 20, "proc_code": "PROC005", "atom_code": "ATOM004", "random_min": 0, "random_max": 87, "spectype_code": "SPTY003", "lsl": None, "usl": 84},
]
