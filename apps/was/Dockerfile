FROM python:3.12-slim

# 파이썬 컨테이너 권장 환경변수 (.pyc 미생성, 즉시 로그 출력, UTF-8 고정)
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONUTF8=1

WORKDIR /app

# 의존성 설치 (Flask/Hyperflask는 WSGI 앱이므로 gunicorn 포함)
COPY requirements.txt .
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r requirements.txt

# WAS 실행에 필요한 애플리케이션 파일 복사
COPY app/ ./app/
COPY run.py init_db.py config.yml ./

# non-root 실행 사용자 및 런타임 data 디렉터리 준비
RUN groupadd -r appuser && useradd -r -g appuser appuser && \
    mkdir -p /app/data && chown -R appuser:appuser /app

USER appuser

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=3)" || exit 1

# WSGI 프로덕션 서버로 실행 (--preload 미사용: worker별 DB 커넥션 분리)
CMD ["gunicorn", "--bind", "0.0.0.0:8000", "--workers", "2", "--threads", "4", "--access-logfile", "-", "--error-logfile", "-", "run:create_app()"]
