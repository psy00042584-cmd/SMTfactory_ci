-- ============================================================================
-- PQMS (Process Quality Monitoring System) MySQL 스키마 및 초기 데이터 스크립트
-- 대상 DB: MySQL 8.0+ / MariaDB 10.6+ (InnoDB, utf8mb4)
-- 규칙: 모든 테이블/컬럼명은 소문자 기준이며 백틱 인용 없이 대소문자를 구별하지 않도록 작성
--       (Linux MySQL 환경에서는 my.cnf [mysqld] lower_case_table_names=1 권장)
--       created_at / updated_at 은 1/1000초(밀리초) 저장을 위해 DATETIME(3) 사용
-- ============================================================================

CREATE DATABASE IF NOT EXISTS pqms
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

-- 관리자(root) 계정으로 데이터베이스 및 전용 사용자 생성 시 참고:
-- CREATE USER IF NOT EXISTS 'pqms'@'localhost' IDENTIFIED BY '<YOUR_PASSWORD>';
-- CREATE USER IF NOT EXISTS 'pqms'@'127.0.0.1' IDENTIFIED BY '<YOUR_PASSWORD>';
-- GRANT ALL PRIVILEGES ON pqms.* TO 'pqms'@'localhost';
-- GRANT ALL PRIVILEGES ON pqms.* TO 'pqms'@'127.0.0.1';
-- FLUSH PRIVILEGES;

USE pqms;

-- 1. 코드 그룹
CREATE TABLE IF NOT EXISTS code_group (
  code_group VARCHAR(32) NOT NULL PRIMARY KEY,
  code_group_name VARCHAR(100) NOT NULL,
  remarks VARCHAR(255) NOT NULL DEFAULT '',
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. 코드 항목 (code_item)
CREATE TABLE IF NOT EXISTS code_item (
  code VARCHAR(32) NOT NULL PRIMARY KEY,
  code_name VARCHAR(100) NOT NULL,
  code_group VARCHAR(32) NOT NULL,
  remarks VARCHAR(255) NOT NULL DEFAULT '',
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  CONSTRAINT fk_code_item_group
    FOREIGN KEY (code_group) REFERENCES code_group (code_group)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. 공정별 감시 물질 규격 테이블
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
  CONSTRAINT fk_spec_proc FOREIGN KEY (proc_code) REFERENCES code_item (code),
  CONSTRAINT fk_spec_atom FOREIGN KEY (atom_code) REFERENCES code_item (code),
  CONSTRAINT fk_spec_type FOREIGN KEY (spectype_code) REFERENCES code_item (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. 실시간 측정 결과 테이블 (최신 N건 역순 조회용 DESC 복합 인덱스)
CREATE TABLE IF NOT EXISTS test_result (
  proc_result_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  proc_code VARCHAR(32) NOT NULL,
  atom_code VARCHAR(32) NOT NULL,
  result INT NOT NULL,
  created_at DATETIME(3) NOT NULL,
  KEY idx_test_result_proc_atom_id (proc_code, atom_code, proc_result_id DESC),
  KEY idx_test_result_created_id (created_at DESC, proc_result_id DESC),
  CONSTRAINT fk_result_proc FOREIGN KEY (proc_code) REFERENCES code_item (code),
  CONSTRAINT fk_result_atom FOREIGN KEY (atom_code) REFERENCES code_item (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. 앱 동작 주기 설정 테이블 (단일 행 유지)
CREATE TABLE IF NOT EXISTS app_settings (
  app_settings_id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  test_interval INT NOT NULL,
  refresh_interval INT NOT NULL,
  chart_x_cnt INT NOT NULL,
  updated_at DATETIME(3) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. 시스템 메타 테이블
CREATE TABLE IF NOT EXISTS pqms_meta (
  meta_key VARCHAR(64) NOT NULL PRIMARY KEY,
  meta_value TEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- 초기 마스터 및 규격 데이터 적재 (재실행 안전 Upsert)
-- ============================================================================

INSERT INTO code_group (code_group, code_group_name, remarks, created_at, updated_at)
VALUES
  ('PROC', '공정', '제조 공정', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  ('ATOM', '감시 대상', '공정 품질 감시 대상(원소)', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  ('SPTY', '규격타입', '공정별 합부 판정을 위한 규격 타입', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000')
ON DUPLICATE KEY UPDATE
  code_group_name = VALUES(code_group_name),
  remarks = VALUES(remarks),
  updated_at = VALUES(updated_at);

INSERT INTO code_item (code, code_name, code_group, remarks, created_at, updated_at)
VALUES
  ('PROC001', '원료 투입 공정', 'PROC', '원료(LOX)를 공장에 투입', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  ('PROC002', '메탄 제거 공정', 'PROC', '폭발성이 있어서 공정 초기 단계에서 제거', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  ('PROC003', '수분 제거 공정', 'PROC', '산소를 물로 만들어서 제거', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  ('PROC004', 'Kr 분리 정제 공정', 'PROC', 'Xe, Kr를 분리하여 Kr을 정제', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  ('PROC005', 'Xe 분리 정제 공정', 'PROC', 'Xe, Kr를 분리하여 Xe을 정제', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  ('ATOM001', 'Xe', 'ATOM', '제논, 비활성 희귀 가스', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  ('ATOM002', 'Kr', 'ATOM', '크립톤, 비활성 희귀 가스', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  ('ATOM003', 'O₂', 'ATOM', '산소', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  ('ATOM004', 'THC', 'ATOM', '메탄, 에탄, 프로판, 부탄 등의 가스', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  ('SPTY001', '규격 없음', 'SPTY', '판정이 필요 없는 초기 공정에 사용', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  ('SPTY002', '범위', 'SPTY', 'LSL - USL 범위일 경우 합격', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  ('SPTY003', '상한이하', 'SPTY', 'USL 이하일 경우 합격', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  ('SPTY004', '하한이상', 'SPTY', 'LSL 이상일 경우 합격', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000')
ON DUPLICATE KEY UPDATE
  code_name = VALUES(code_name),
  code_group = VALUES(code_group),
  remarks = VALUES(remarks),
  updated_at = VALUES(updated_at);

INSERT INTO proc_test_spec
  (proc_test_spec_id, proc_code, atom_code, random_min, random_max, spectype_code, lsl, usl, remarks, created_at, updated_at)
VALUES
  (1,  'PROC001', 'ATOM001', 455,  545,   'SPTY001', NULL, NULL, '', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  (2,  'PROC001', 'ATOM002', 182,  218,   'SPTY001', NULL, NULL, '', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  (3,  'PROC001', 'ATOM003', 7280, 8720,  'SPTY001', NULL, NULL, '', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  (4,  'PROC001', 'ATOM004', 1183, 1417,  'SPTY001', NULL, NULL, '', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  (5,  'PROC002', 'ATOM001', 523,  626,   'SPTY001', NULL, NULL, '', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  (6,  'PROC002', 'ATOM002', 209,  251,   'SPTY001', NULL, NULL, '', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  (7,  'PROC002', 'ATOM003', 8368, 10023, 'SPTY001', NULL, NULL, '', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  (8,  'PROC002', 'ATOM004', 0,    108,   'SPTY003', NULL, 105,  '', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  (9,  'PROC003', 'ATOM001', 6500, 7786,  'SPTY001', NULL, NULL, '', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  (10, 'PROC003', 'ATOM002', 2600, 3114,  'SPTY001', NULL, NULL, '', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  (11, 'PROC003', 'ATOM003', 0,    108,   'SPTY003', NULL, 105,  '', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  (12, 'PROC003', 'ATOM004', 0,    98,    'SPTY003', NULL, 95,   '', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  (13, 'PROC004', 'ATOM001', 0,    108,   'SPTY003', NULL, 105,  '', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  (14, 'PROC004', 'ATOM002', 9100, 10900, 'SPTY001', NULL, NULL, '', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  (15, 'PROC004', 'ATOM003', 0,    98,    'SPTY003', NULL, 95,   '', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  (16, 'PROC004', 'ATOM004', 0,    87,    'SPTY003', NULL, 84,   '', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  (17, 'PROC005', 'ATOM001', 9100, 10900, 'SPTY001', NULL, NULL, '', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  (18, 'PROC005', 'ATOM002', 0,    108,   'SPTY003', NULL, 105,  '', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  (19, 'PROC005', 'ATOM003', 0,    98,    'SPTY003', NULL, 95,   '', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000'),
  (20, 'PROC005', 'ATOM004', 0,    87,    'SPTY003', NULL, 84,   '', '2026-12-11 00:00:00.000', '2026-12-11 00:00:00.000')
ON DUPLICATE KEY UPDATE
  random_min = VALUES(random_min),
  random_max = VALUES(random_max),
  spectype_code = VALUES(spectype_code),
  lsl = VALUES(lsl),
  usl = VALUES(usl),
  remarks = VALUES(remarks),
  updated_at = VALUES(updated_at);

INSERT INTO app_settings (test_interval, refresh_interval, chart_x_cnt, updated_at)
SELECT 5000, 5000, 10, '2026-12-11 00:00:00.000'
WHERE NOT EXISTS (SELECT 1 FROM app_settings);

INSERT INTO pqms_meta (meta_key, meta_value)
VALUES
  ('settings_unit_version', 'millisecond-v1'),
  ('spec_seed_version', '2026-12-13-v7'),
  ('schema_model_version', 'v2-code-item-pk-dt3'),
  ('index_version', '2026-12-13-proc-atom-id-desc')
ON DUPLICATE KEY UPDATE
  meta_value = VALUES(meta_value);
