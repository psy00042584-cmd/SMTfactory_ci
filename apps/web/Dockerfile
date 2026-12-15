FROM nginx:stable-alpine

# 기본 conf.d 설정 제거 후 커스텀 nginx.conf 복사 (프로젝트 루트 기준 빌드)
RUN rm -f /etc/nginx/conf.d/default.conf
COPY nginx.conf /etc/nginx/nginx.conf

# 정적 파일 복사 (nginx.conf의 /static/, /public/ 경로와 일치)
COPY public/ /usr/share/nginx/html/public/

# 포트 지정
EXPOSE 80

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/health || exit 1
