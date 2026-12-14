export function getCsrfToken() {
  const meta = document.querySelector('meta[name="csrf-token"]');
  return meta ? meta.getAttribute("content") || "" : "";
}

export async function apiFetch(url, options) {
  const csrf = getCsrfToken();
  const headers = {
    "Content-Type": "application/json",
    ...(csrf ? { "X-CSRFToken": csrf } : {}),
    ...(options && options.headers ? options.headers : {}),
  };
  const res = await fetch(url, {
    cache: "no-store",
    ...options,
    headers,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error((data && data.error) || "요청 처리 중 오류가 발생했습니다.");
  }
  return data;
}
