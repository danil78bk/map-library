export const MODULE_ID = "map-library";

/** Три вида карты. Порядок = порядок колонок в браузере. */
export const VARIANTS = ["source", "merged", "ready"];

const INDEX_FIELDS = [`flags.${MODULE_ID}`, "background.src", "thumb", "folder", "width", "height"];

const { DialogV2 } = foundry.applications.api;
const t = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));
export const variantLabel = v => t(`MAPLIB.Variant.${v}`);

/* ================================================================== */
/*  Хранилище (компендиум)                                            */
/* ================================================================== */

export function getLibraryPack() {
  const pack = game.packs.get(game.settings.get(MODULE_ID, "packId"));
  return pack?.documentName === "Scene" ? pack : null;
}

/** Компендиумы сцен, которые могут быть хранилищем (не системные). */
export function candidatePacks() {
  return game.packs.filter(p => p.documentName === "Scene" && p.metadata.packageType !== "system");
}

/**
 * Найти хранилище: из настройки мира, иначе автоопределение по имени,
 * иначе спросить у пользователя. Выбор запоминается в мире.
 */
export async function ensureLibraryPack({ interactive = true, forceChoose = false } = {}) {
  let pack = forceChoose ? null : getLibraryPack();
  if (pack) return pack;

  const candidates = candidatePacks();
  if (!forceChoose) {
    const auto = candidates.filter(p =>
      /map.?library|библиотек/i.test(`${p.metadata.label} ${p.metadata.name} ${p.metadata.packageName}`)
    );
    if (auto.length === 1) pack = auto[0];
  }
  if (!pack && interactive && candidates.length) pack = await choosePackDialog(candidates);
  if (!pack) {
    if (interactive) ui.notifications.warn(t("MAPLIB.Warn.NoPack"));
    return null;
  }
  if (game.user.isGM) await game.settings.set(MODULE_ID, "packId", pack.collection);
  return pack;
}

async function choosePackDialog(candidates) {
  const current = game.settings.get(MODULE_ID, "packId");
  const options = candidates
    .map(p => {
      const sel = p.collection === current ? "selected" : "";
      return `<option value="${p.collection}" ${sel}>${p.metadata.label} (${p.collection})</option>`;
    })
    .join("");
  const result = await DialogV2.prompt({
    window: { title: t("MAPLIB.ChoosePack.Title"), icon: "fa-solid fa-box-archive" },
    content: `<p>${t("MAPLIB.ChoosePack.Hint")}</p>
      <div class="form-group"><select name="pack">${options}</select></div>`,
    ok: { label: t("MAPLIB.Common.Select"), callback: (_e, button) => readForm(button.form) },
    rejectClose: false
  });
  return result?.pack ? game.packs.get(result.pack) : null;
}

/** Модульные компендиумы по умолчанию заблокированы — предложить разблокировать. */
async function ensureUnlocked(pack) {
  if (!pack.locked) return true;
  const ok = await DialogV2.confirm({
    window: { title: t("MAPLIB.Unlock.Title") },
    content: `<p>${t("MAPLIB.Unlock.Content", { pack: pack.metadata.label })}</p>`,
    rejectClose: false
  });
  if (!ok) return false;
  await pack.configure({ locked: false });
  return true;
}

/* ================================================================== */
/*  Чтение библиотеки                                                 */
/* ================================================================== */

/**
 * Сгруппировать содержимое компендиума по картам.
 * @returns {Promise<Array<{mapId,title,tags,notes,thumb,updatedAt,variants:Object,loose:boolean}>>}
 */
export async function listMaps(pack) {
  const index = await pack.getIndex({ fields: INDEX_FIELDS });
  const maps = new Map();

  for (const entry of index) {
    const f = foundry.utils.getProperty(entry, `flags.${MODULE_ID}`) ?? {};
    // Сцены без наших флагов (например, перенесённые руками) — показываем отдельными карточками.
    const mapId = f.mapId ?? `loose-${entry._id}`;
    const variant = VARIANTS.includes(f.variant) ? f.variant : "source";

    let map = maps.get(mapId);
    if (!map) {
      map = { mapId, title: f.title ?? entry.name, tags: new Set(), notes: "", thumb: null,
              updatedAt: 0, variants: {}, loose: !f.mapId };
      maps.set(mapId, map);
    }
    (f.tags ?? []).forEach(tag => map.tags.add(tag));
    if (f.notes) map.notes = f.notes;
    map.variants[variant] = {
      id: entry._id,
      name: entry.name,
      version: f.version ?? 0,
      updatedAt: f.updatedAt ?? 0,
      thumb: f.thumb ?? entry.thumb ?? entry.background?.src ?? null,
      size: entry.width && entry.height ? `${entry.width}×${entry.height}` : ""
    };
    map.updatedAt = Math.max(map.updatedAt, f.updatedAt ?? 0);
  }

  // Превью карты: игровая > объединённая > исходник.
  for (const map of maps.values()) {
    map.thumb = ["ready", "merged", "source"].map(v => map.variants[v]?.thumb).find(Boolean) ?? null;
    map.tags = [...map.tags].sort();
  }
  return [...maps.values()].sort((a, b) => a.title.localeCompare(b.title));
}

/* ================================================================== */
/*  Сохранение сцены в библиотеку                                     */
/* ================================================================== */

/** Диалог «Сохранить в библиотеку» для сцены мира. */
export async function saveSceneDialog(scene) {
  if (!game.user.isGM) return;
  const pack = await ensureLibraryPack();
  if (!pack) return;

  const maps = (await listMaps(pack)).filter(m => !m.loose);
  const f = scene.flags?.[MODULE_ID] ?? {};
  const knownMap = maps.find(m => m.mapId === f.mapId);

  const mapOptions = [`<option value="">${t("MAPLIB.Save.NewMap")}</option>`]
    .concat(maps.map(m => `<option value="${m.mapId}" ${m.mapId === knownMap?.mapId ? "selected" : ""}>${esc(m.title)}</option>`))
    .join("");
  const guessVariant = f.variant ?? guessVariantFromScene(scene);
  const variantOptions = VARIANTS
    .map(v => `<option value="${v}" ${v === guessVariant ? "selected" : ""}>${variantLabel(v)}</option>`)
    .join("");

  const content = `
    <div class="map-library-save">
      <div class="form-group"><label>${t("MAPLIB.Save.Map")}</label><select name="mapId">${mapOptions}</select></div>
      <div class="form-group"><label>${t("MAPLIB.Save.Title")}</label>
        <input type="text" name="title" value="${esc(knownMap?.title ?? f.title ?? scene.name)}"></div>
      <div class="form-group"><label>${t("MAPLIB.Save.Variant")}</label><select name="variant">${variantOptions}</select></div>
      <div class="form-group"><label>${t("MAPLIB.Save.Tags")}</label>
        <input type="text" name="tags" value="${esc((f.tags ?? knownMap?.tags ?? []).join(", "))}" placeholder="${esc(t("MAPLIB.Save.TagsPlaceholder"))}"></div>
      <div class="form-group stacked"><label>${t("MAPLIB.Save.Notes")}</label>
        <textarea name="notes" rows="3">${esc(f.notes ?? knownMap?.notes ?? "")}</textarea></div>
      <p class="hint">${t("MAPLIB.Save.Hint")}</p>
    </div>`;

  const data = await DialogV2.prompt({
    window: { title: t("MAPLIB.Save.WindowTitle", { scene: scene.name }), icon: "fa-solid fa-book-atlas" },
    position: { width: 480 },
    content,
    ok: { label: t("MAPLIB.Save.Button"), icon: "fa-solid fa-floppy-disk", callback: (_e, b) => readForm(b.form) },
    rejectClose: false
  });
  if (!data) return;

  const existingMap = maps.find(m => m.mapId === data.mapId);
  return saveSceneToLibrary(scene, {
    pack,
    mapId: data.mapId || null,
    title: (data.title || existingMap?.title || scene.name).trim(),
    variant: data.variant,
    tags: String(data.tags ?? "").split(",").map(s => s.trim()).filter(Boolean),
    notes: data.notes ?? ""
  });
}

/** Эвристика: если в сцене есть тайлы Nexus-флэттена — скорее всего это объединённая версия. */
function guessVariantFromScene(scene) {
  const flattened = scene.tiles.some(tile => {
    const nexus = tile.flags?.["fa-nexus"];
    return nexus && JSON.stringify(nexus).toLowerCase().includes("flatten");
  });
  return flattened ? "merged" : "source";
}

/**
 * Сохранить (или перезаписать) вариант карты в библиотеке.
 * Если вариант с таким mapId уже есть — создаётся новая запись, старая удаляется.
 */
export async function saveSceneToLibrary(scene, { pack, mapId, title, variant, tags = [], notes = "" }) {
  pack ??= await ensureLibraryPack();
  if (!pack || !(await ensureUnlocked(pack))) return null;

  mapId ||= foundry.utils.randomID();
  const index = await pack.getIndex({ fields: INDEX_FIELDS });
  const previous = index.find(e => {
    const f = foundry.utils.getProperty(e, `flags.${MODULE_ID}`);
    return f?.mapId === mapId && f?.variant === variant;
  });
  const prevFlags = previous ? foundry.utils.getProperty(previous, `flags.${MODULE_ID}`) : null;

  ui.notifications.info(t("MAPLIB.Save.Progress", { title, variant: variantLabel(variant) }));

  const folder = await getOrCreateMapFolder(pack, mapId, title);
  const data = scene.toCompendium(pack, { clearFolder: true, clearOwnership: true, clearState: true });
  data.name = `${title} — ${variantLabel(variant)}`;
  data.folder = folder?.id ?? null;
  data.active = false;

  const thumb = await makeThumbnail(scene);
  foundry.utils.setProperty(data, `flags.${MODULE_ID}`, {
    mapId, title, variant, tags, notes,
    version: (prevFlags?.version ?? 0) + 1,
    updatedAt: Date.now(),
    sourceWorld: game.world.id,
    sourceScene: scene.uuid,
    thumb: thumb ?? prevFlags?.thumb ?? null
  });

  // Сначала создаём новую запись, потом удаляем старую — чтобы не потерять данные при ошибке.
  const created = await Scene.implementation.create(data, { pack: pack.collection });
  if (previous) await (await pack.getDocument(previous._id))?.delete();

  // Обновляем метаданные карты (название/теги/заметки) у остальных вариантов.
  await syncMapMeta(pack, mapId, { title, tags, notes }, created.id);

  // Помечаем исходную сцену мира, чтобы при следующем сохранении всё подставилось само.
  await scene.update({ [`flags.${MODULE_ID}`]: { mapId, title, variant, tags, notes } });

  ui.notifications.info(t("MAPLIB.Save.Done", { title, variant: variantLabel(variant) }));
  return created;
}

async function syncMapMeta(pack, mapId, { title, tags, notes }, skipId) {
  const index = await pack.getIndex({ fields: INDEX_FIELDS });
  const updates = index
    .filter(e => e._id !== skipId && foundry.utils.getProperty(e, `flags.${MODULE_ID}.mapId`) === mapId)
    .map(e => {
      const v = foundry.utils.getProperty(e, `flags.${MODULE_ID}.variant`);
      return {
        _id: e._id,
        name: `${title} — ${variantLabel(v)}`,
        [`flags.${MODULE_ID}.title`]: title,
        [`flags.${MODULE_ID}.tags`]: tags,
        [`flags.${MODULE_ID}.notes`]: notes
      };
    });
  if (updates.length) await Scene.implementation.updateDocuments(updates, { pack: pack.collection });
}

async function getOrCreateMapFolder(pack, mapId, title) {
  if (!pack.folders) return null; // очень старые версии без папок в компендиумах
  let folder = pack.folders.find(f => f.getFlag?.(MODULE_ID, "mapId") === mapId);
  if (folder) {
    if (folder.name !== title) await folder.update({ name: title });
    return folder;
  }
  return Folder.implementation.create(
    { name: title, type: "Scene", flags: { [MODULE_ID]: { mapId } } },
    { pack: pack.collection }
  );
}

/** Маленькое превью в webp, хранится прямо во флаге (data URL) — не зависит от файлов мира. */
async function makeThumbnail(scene) {
  if (!game.settings.get(MODULE_ID, "makeThumbs")) return null;
  try {
    const { thumb } = await scene.createThumbnail({ width: 400, height: 260, format: "image/webp", quality: 0.7 });
    return thumb ?? null;
  } catch (err) {
    console.warn(`${MODULE_ID} | thumbnail failed`, err);
    return null;
  }
}

/* ================================================================== */
/*  Импорт из библиотеки в мир                                        */
/* ================================================================== */

export async function importFromLibrary(pack, entryId, { view = true } = {}) {
  const source = await pack.getDocument(entryId);
  if (!source) return null;
  const f = source.flags?.[MODULE_ID] ?? {};

  const existing = f.mapId
    ? game.scenes.find(s => s.flags?.[MODULE_ID]?.mapId === f.mapId && s.flags?.[MODULE_ID]?.variant === f.variant)
    : null;

  let replace = false;
  if (existing) {
    const choice = await DialogV2.wait({
      window: { title: t("MAPLIB.Import.ExistsTitle") },
      content: `<p>${t("MAPLIB.Import.Exists", { scene: existing.name })}</p>`,
      buttons: [
        { action: "replace", label: t("MAPLIB.Import.Replace"), icon: "fa-solid fa-rotate", default: true },
        { action: "copy", label: t("MAPLIB.Import.Copy"), icon: "fa-solid fa-copy" },
        { action: "cancel", label: t("MAPLIB.Common.Cancel"), icon: "fa-solid fa-xmark" }
      ],
      rejectClose: false
    });
    if (!choice || choice === "cancel") return null;
    replace = choice === "replace";
  }

  const folder = await getWorldFolder();
  const scene = await game.scenes.importFromCompendium(pack, entryId, {
    folder: folder?.id ?? null,
    flags: { [MODULE_ID]: { ...f, thumb: null, importedVersion: f.version ?? 0 } }
  });

  if (replace && existing) {
    const wasActive = existing.active;
    await existing.delete();
    if (wasActive) await scene.activate();
  }

  ui.notifications.info(t("MAPLIB.Import.Done", { scene: scene.name }));
  if (view) await scene.view();
  return scene;
}

async function getWorldFolder() {
  const name = game.settings.get(MODULE_ID, "worldFolder");
  if (!name) return null;
  return game.folders.find(f => f.type === "Scene" && f.name === name)
    ?? Folder.implementation.create({ name, type: "Scene" });
}

/* ================================================================== */
/*  Удаление, бэкап                                                   */
/* ================================================================== */

export async function deleteFromLibrary(pack, entryId) {
  const doc = await pack.getDocument(entryId);
  if (!doc) return;
  const ok = await DialogV2.confirm({
    window: { title: t("MAPLIB.Delete.Title") },
    content: `<p>${t("MAPLIB.Delete.Content", { scene: doc.name })}</p>`,
    rejectClose: false
  });
  if (!ok || !(await ensureUnlocked(pack))) return;
  await doc.delete();
}

/** Выгрузить весь компендиум (сцены + папки) в JSON-файл. Картинки остаются в Assets Library. */
export async function exportLibraryJSON(pack) {
  const scenes = await pack.getDocuments();
  const payload = {
    module: MODULE_ID,
    format: 1,
    exportedAt: new Date().toISOString(),
    foundry: game.version,
    folders: (pack.folders?.contents ?? []).map(f => f.toObject()),
    scenes: scenes.map(s => s.toObject())
  };
  const save = foundry.utils.saveDataToFile ?? globalThis.saveDataToFile;
  const stamp = new Date().toISOString().slice(0, 10);
  save(JSON.stringify(payload, null, 1), "application/json", `map-library-${stamp}.json`);
}

/** Загрузить JSON-бэкап обратно. Записи с уже существующими id пропускаются. */
export async function importLibraryJSON(pack) {
  if (!(await ensureUnlocked(pack))) return;
  const file = await pickFile(".json");
  if (!file) return;
  const payload = JSON.parse(await file.text());
  if (payload.module !== MODULE_ID) return ui.notifications.error(t("MAPLIB.Backup.BadFile"));

  const index = await pack.getIndex();
  const folderIds = new Set(pack.folders?.map(f => f.id) ?? []);
  const newFolders = (payload.folders ?? []).filter(f => !folderIds.has(f._id));
  const newScenes = (payload.scenes ?? []).filter(s => !index.has(s._id));

  if (newFolders.length) await Folder.implementation.createDocuments(newFolders, { pack: pack.collection, keepId: true });
  if (newScenes.length) await Scene.implementation.createDocuments(newScenes, { pack: pack.collection, keepId: true });
  ui.notifications.info(t("MAPLIB.Backup.Imported", {
    scenes: newScenes.length,
    skipped: (payload.scenes?.length ?? 0) - newScenes.length
  }));
}

/* ================================================================== */
/*  Утилиты                                                           */
/* ================================================================== */

/** Прочитать поля формы в простой объект (без зависимости от пути FormDataExtended в разных версиях). */
export function readForm(form) {
  const out = {};
  for (const el of form?.elements ?? []) {
    if (!el.name) continue;
    out[el.name] = el.type === "checkbox" ? el.checked : el.value;
  }
  return out;
}

export function esc(str) {
  return String(str ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function pickFile(accept) {
  return new Promise(resolve => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null));
    input.click();
  });
}
