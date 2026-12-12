#!/usr/bin/env bash
set -Eeuo pipefail

SOURCE_REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
INFRA_DIR="${SOURCE_REPO_ROOT}/infra"
GITOPS_REPO_DIR="${GITOPS_REPO_DIR:-$(dirname "${SOURCE_REPO_ROOT}")/devops_tf_k8s_cd}"
K8S_SOURCE_DIR="${GITOPS_REPO_DIR}/k8s"
SOURCE_KUSTOMIZATION="${K8S_SOURCE_DIR}/overlays/dev/kustomization.yaml"
APP_NAMESPACE="${APP_NAMESPACE:-ai-cp2-13}"
IMAGE_TAG="${IMAGE_TAG:-k8s-auto}"
PYTHON_CMD="${PYTHON_CMD:-python3}"
if ! command -v "${PYTHON_CMD}" >/dev/null 2>&1 && [[ "${PYTHON_CMD}" == python3 ]]; then
  PYTHON_CMD=python
fi

for command_name in terraform aws kubectl "${PYTHON_CMD}"; do
  if ! command -v "${command_name}" >/dev/null 2>&1; then
    echo "[ERROR] 필수 명령을 찾을 수 없습니다: ${command_name}" >&2
    exit 1
  fi
done

[[ -d "${INFRA_DIR}" ]] || { echo "[ERROR] Terraform 디렉터리가 없습니다: ${INFRA_DIR}" >&2; exit 1; }
[[ -f "${SOURCE_KUSTOMIZATION}" ]] || { echo "[ERROR] Kustomize 파일이 없습니다: ${SOURCE_KUSTOMIZATION}" >&2; exit 1; }

AWS_REGION="$(terraform -chdir="${INFRA_DIR}" output -raw aws_region)"
CLUSTER_NAME="$(terraform -chdir="${INFRA_DIR}" output -raw cluster_name)"
WEB_REPO="$(terraform -chdir="${INFRA_DIR}" output -raw web_ecr_repository_url)"
WAS_REPO="$(terraform -chdir="${INFRA_DIR}" output -raw was_ecr_repository_url)"
: "${AWS_REGION:?}" "${CLUSTER_NAME:?}" "${WEB_REPO:?}" "${WAS_REPO:?}"

aws eks update-kubeconfig --region "${AWS_REGION}" --name "${CLUSTER_NAME}" >/dev/null

TEMP_ROOT="$(mktemp -d)"
trap 'rm -rf -- "${TEMP_ROOT}"' EXIT
TEMP_K8S_DIR="${TEMP_ROOT}/k8s"
TEMP_KUSTOMIZE_DIR="${TEMP_K8S_DIR}/overlays/dev"
cp -R "${K8S_SOURCE_DIR}" "${TEMP_K8S_DIR}"

# 원본 CD 저장소는 수정하지 않고 임시 overlay의 ECR 주소와 태그를 갱신한다.
"${PYTHON_CMD}" - "${TEMP_KUSTOMIZE_DIR}/kustomization.yaml" "${WEB_REPO}" "${WAS_REPO}" "${IMAGE_TAG}" <<'PY'
import pathlib, re, sys
path = pathlib.Path(sys.argv[1])
text = path.read_text(encoding='utf-8-sig')
for name, repo in [('WEB_IMAGE', sys.argv[2]), ('WAS_IMAGE', sys.argv[3])]:
    pattern = rf'(?m)^([ \t]*- name:[ \t]*{name}[ \t]*\n)([ \t]*newName:[ \t]*)[^\n]+\n([ \t]*newTag:[ \t]*)[^\n]+'
    text, count = re.subn(pattern, lambda m: m[1]+m[2]+repo+'\n'+m[3]+sys.argv[4], text)
    if count != 1:
        sys.exit(f'[ERROR] {name} 이미지 설정을 정확히 하나 찾을 수 없습니다.')
if 'CHANGE_ME' in text:
    sys.exit('[ERROR] CHANGE_ME remains after temporary patch.')
path.write_text(text, encoding='utf-8')
PY

echo "[INFO] Applying Kustomize overlay."
echo "       Source : ${SOURCE_KUSTOMIZATION}"
echo "       WEB    : ${WEB_REPO}:${IMAGE_TAG}"
echo "       WAS    : ${WAS_REPO}:${IMAGE_TAG}"
kubectl apply -k "${TEMP_KUSTOMIZE_DIR}"
kubectl rollout status deployment/was -n "${APP_NAMESPACE}" --timeout=20m
kubectl rollout status deployment/web -n "${APP_NAMESPACE}" --timeout=20m

echo
kubectl get pods,svc,ingress,hpa,pdb -n "${APP_NAMESPACE}"
echo
echo "[OK] Kubernetes deployment completed."
echo "GitOps Repository: ${GITOPS_REPO_DIR}"
echo "WEB_IMAGE=${WEB_REPO}:${IMAGE_TAG}"
echo "WAS_IMAGE=${WAS_REPO}:${IMAGE_TAG}"
