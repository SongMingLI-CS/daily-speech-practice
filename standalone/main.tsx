import { createRoot } from "react-dom/client";
import { Studio } from "../src/practice/studio";
const section = location.hash.slice(1);
if (document.documentElement.dataset.practicePwa) {
  const indicate = (status: string) => {
    document.documentElement.dataset.offlineState = status;
    window.dispatchEvent(new Event("practice-install-state"));
  };
  if (!window.isSecureContext || !("serviceWorker" in navigator)) indicate("unavailable");
  else {
    indicate("loading");
    const deadline = setTimeout(() => indicate("unavailable"), 18000);
    navigator.serviceWorker
      .register("./worker.js", { scope: "./", updateViaCache: "none" })
      .then(async (registration) => {
        if (registration.waiting) indicate("update");
        const active = await navigator.serviceWorker.ready;
        clearTimeout(deadline);
        if (active.scope !== registration.scope) throw new Error("Unexpected worker");
        const waiting = () => indicate(registration.waiting ? "update" : "ready");
        waiting();
        registration.addEventListener("updatefound", () =>
          registration.installing?.addEventListener("statechange", waiting),
        );
      })
      .catch(() => {
        clearTimeout(deadline);
        indicate("unavailable");
      });
  }
}
createRoot(document.getElementById("app")!).render(
  <Studio initial={section === "records" || section === "settings" ? section : "today"} />,
);
