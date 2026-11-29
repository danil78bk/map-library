export const MODULE_ID = "map-library";

export const DialogV2 = foundry.applications.api.DialogV2;

export const t = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));

export function esc(str) {
  return String(str ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/** Прочитать поля формы в простой объект (без зависимости от пути FormDataExtended в разных версиях). */
export function readForm(form) {
  const out = {};
  for (const el of form?.elements ?? []) {
    if (!el.name) continue;
    out[el.name] = el.type === "checkbox" ? el.checked : el.value;
  }
  return out;
}

/** Модульные компендиумы по умолчанию заблокированы — предложить разблокировать. */
export async function ensureUnlocked(pack) {
  if (!pack.locked) return true;
  const ok = await DialogV2.confirm({
    window: { title: t("MAPLIB.Unlock.Title") },
    content: `<p>${t("MAPLIB.Unlock.Content", { pack: esc(pack.metadata.label) })}</p>`,
    rejectClose: false
  });
  if (!ok) return false;
  await pack.configure({ locked: false });
  return true;
}

export function pickFile(accept) {
  return new Promise(resolve => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null));
    input.click();
  });
}
