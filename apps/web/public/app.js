import { mountPqmsDashboard } from "./js/components/PqmsDashboard.js";

if (document.readyState === "loading") {
  window.addEventListener("DOMContentLoaded", () => mountPqmsDashboard());
} else {
  mountPqmsDashboard();
}
