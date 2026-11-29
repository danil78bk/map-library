/**
 * Папки библиотеки.
 *
 * В компендиуме два вида папок:
 *  - папки пользователя (любой вложенности) — всё, у чего нет флага mapId;
 *  - папка карты (флаг mapId) — всегда самый нижний уровень, в ней лежат сцены-виды.
 *
 * Папки пользователя можно создавать пустыми, переименовывать, перемещать и
 * удалять. Их же можно вести и обычным интерфейсом компендиума Foundry —
 * модуль подхватит любую папку без флага mapId.
 */
import { MODULE_ID, DialogV2, t, esc, readForm, ensureUnlocked } from "./util.js";

/** Максимальная глубина вложенности папок в Foundry (уровень 1 = корень). */
const MAX_DEPTH = () => CONST.FOLDER_MAX_DEPTH ?? 4;

export const isMapFolder = f => !!f?.flags?.[MODULE_ID]?.mapId;
const parentOf = f => f?._source?.folder ?? null;

/**
 * Дерево папок пользователя.
 * @returns {{nodes: Map<string, object>, list: object[]}}  list — обход в глубину, по алфавиту.
 * Узел: { id, name, parentId, depth (0 = корень), ancestors: id[], path: name[], children, height }
 */
export function folderTree(pack) {
  const nodes = new Map();
  for (const f of pack.folders ?? []) {
    if (isMapFolder(f)) continue;
    nodes.set(f.id, { id: f.id, name: f.name, parentId: parentOf(f), children: [] });
  }
  const roots = [];
  for (const n of nodes.values()) {
    const parent = n.parentId ? nodes.get(n.parentId) : null;
    if (parent) parent.children.push(n);
    else { n.parentId = null; roots.push(n); }
  }

  const list = [];
  const walk = (arr, depth, ancestors, path) => {
    arr.sort((a, b) => a.name.localeCompare(b.name));
    for (const n of arr) {
      Object.assign(n, { depth, ancestors, path: [...path, n.name] });
      list.push(n);
      walk(n.children, depth + 1, [...ancestors, n.id], n.path);
    }
  };
  walk(roots, 0, [], []);

  // Высота поддерева (сам узел = 1) — нужна для проверки глубины при перемещении.
  const height = n => 1 + Math.max(0, ...n.children.map(height));
  for (const n of list) n.height = height(n);
  return { nodes, list };
}

/**
 * Можно ли положить в узел `n` что-то, что займёт ещё `levels` уровней.
 * Карта = 1 уровень (её папка). Новая папка = 2 (папка + карты в ней).
 */
export function canHold(n, levels) {
  const depth = n ? n.depth + 1 : 0; // глубина узла в терминах Foundry
  return depth + levels <= MAX_DEPTH();
}

/** Папка пользователя, к которой относится сцена/папка компендиума с id `folderId`. */
export function userFolderOf(pack, tree, folderId) {
  if (!folderId) return null;
  if (tree.nodes.has(folderId)) return folderId;
  const f = pack.folders?.get(folderId);
  if (isMapFolder(f)) {
    const p = parentOf(f);
    return tree.nodes.has(p) ? p : null;
  }
  return null;
}

/**
 * <option>-ы для выбора папки.
 * @param {number} levels       сколько уровней нужно разместить внутри выбранной папки
 * @param {object} [exclude]    узел, который нельзя выбрать вместе с его потомками
 */
export function folderOptionsHTML(tree, selectedId, { levels = 1, exclude = null } = {}) {
  const pad = depth => "   ".repeat(depth);
  let html = `<option value="">${esc(t("MAPLIB.Folder.Root"))}</option>`;
  for (const n of tree.list) {
    if (exclude && (n.id === exclude.id || n.ancestors.includes(exclude.id))) continue;
    const disabled = canHold(n, levels) ? "" : "disabled";
    const selected = n.id === selectedId ? "selected" : "";
    html += `<option value="${n.id}" ${selected} ${disabled}>${pad(n.depth)}${esc(n.name)}</option>`;
  }
  return html;
}

/* ------------------------------------------------------------------ */
/*  Папки карт                                                         */
/* ------------------------------------------------------------------ */

/** Создать/переименовать/переместить папку карты так, чтобы она лежала в `parentId`. */
export async function ensureMapFolder(pack, mapId, title, parentId = null) {
  if (!pack.folders) return null; // очень старые версии без папок в компендиумах
  let folder = pack.folders.find(f => f.flags?.[MODULE_ID]?.mapId === mapId);
  if (folder) {
    const changes = {};
    if (folder.name !== title) changes.name = title;
    if (parentOf(folder) !== parentId) changes.folder = parentId;
    if (Object.keys(changes).length) await folder.update(changes);
    return folder;
  }
  return Folder.implementation.create(
    { name: title, type: "Scene", folder: parentId, flags: { [MODULE_ID]: { mapId } } },
    { pack: pack.collection }
  );
}

/** Удалить папку карты, если в ней не осталось сцен. */
export async function removeEmptyMapFolder(pack, folderId) {
  const folder = folderId ? pack.folders?.get(folderId) : null;
  if (!isMapFolder(folder)) return;
  const index = await pack.getIndex({ fields: ["folder"] });
  if (!index.some(e => e.folder === folder.id)) await folder.delete();
}

/* ------------------------------------------------------------------ */
/*  Создание / изменение / удаление папок пользователя                 */
/* ------------------------------------------------------------------ */

async function createUserFolder(pack, name, parentId) {
  const tree = folderTree(pack);
  const parent = parentId ? tree.nodes.get(parentId) : null;
  if (!canHold(parent, 2)) {
    ui.notifications.warn(t("MAPLIB.Folder.TooDeep", { max: MAX_DEPTH() }));
    return null;
  }
  return Folder.implementation.create(
    { name, type: "Scene", folder: parentId ?? null, flags: { [MODULE_ID]: { collection: true } } },
    { pack: pack.collection }
  );
}

/**
 * Если в форме заполнено «новая подпапка» — создать её внутри выбранной папки.
 * @returns {Promise<string|null|false>} id папки, null = корень, false = ошибка
 */
export async function resolveFolderChoice(pack, data) {
  const parentId = data.folderId || null;
  const name = String(data.newFolder ?? "").trim();
  if (!name) return parentId;
  const folder = await createUserFolder(pack, name, parentId);
  return folder ? folder.id : false;
}

export async function createFolderDialog(pack, parentId = null) {
  const tree = folderTree(pack);
  const data = await DialogV2.prompt({
    window: { title: t("MAPLIB.Folder.CreateTitle"), icon: "fa-solid fa-folder-plus" },
    position: { width: 420 },
    content: `<div class="map-library-save">
      <div class="form-group"><label>${t("MAPLIB.Folder.Name")}</label>
        <input type="text" name="name" autofocus></div>
      <div class="form-group"><label>${t("MAPLIB.Folder.Parent")}</label>
        <select name="parentId">${folderOptionsHTML(tree, parentId, { levels: 2 })}</select></div>
    </div>`,
    ok: { label: t("MAPLIB.Folder.Create"), icon: "fa-solid fa-folder-plus", callback: (_e, b) => readForm(b.form) },
    rejectClose: false
  });
  const name = data?.name?.trim();
  if (!name) return false;
  if (!(await ensureUnlocked(pack))) return false;
  return !!(await createUserFolder(pack, name, data.parentId || null));
}

/** Переименовать и/или переместить папку. */
export async function editFolderDialog(pack, folderId) {
  const tree = folderTree(pack);
  const node = tree.nodes.get(folderId);
  if (!node) return false;
  const data = await DialogV2.prompt({
    window: { title: t("MAPLIB.Folder.EditTitle", { name: node.name }), icon: "fa-solid fa-folder" },
    position: { width: 420 },
    content: `<div class="map-library-save">
      <div class="form-group"><label>${t("MAPLIB.Folder.Name")}</label>
        <input type="text" name="name" value="${esc(node.name)}" autofocus></div>
      <div class="form-group"><label>${t("MAPLIB.Folder.Parent")}</label>
        <select name="parentId">${folderOptionsHTML(tree, node.parentId, { levels: node.height + 1, exclude: node })}</select></div>
    </div>`,
    ok: { label: t("MAPLIB.Save.Button"), icon: "fa-solid fa-floppy-disk", callback: (_e, b) => readForm(b.form) },
    rejectClose: false
  });
  if (!data) return false;
  const name = data.name?.trim() || node.name;
  const parentId = data.parentId || null;
  const changes = {};
  if (name !== node.name) changes.name = name;
  if (parentId !== node.parentId) changes.folder = parentId;
  if (!Object.keys(changes).length) return false;
  if (!(await ensureUnlocked(pack))) return false;
  await pack.folders.get(folderId).update(changes);
  return true;
}

/** Удалить папку. Содержимое (карты и подпапки) переезжает на уровень выше. */
export async function deleteFolderDialog(pack, folderId) {
  const tree = folderTree(pack);
  const node = tree.nodes.get(folderId);
  if (!node) return false;

  const childFolders = pack.folders.filter(f => parentOf(f) === folderId);
  const index = await pack.getIndex({ fields: ["folder"] });
  const childScenes = index.filter(e => e.folder === folderId);
  const count = childFolders.length + childScenes.length;
  const parentName = node.parentId ? tree.nodes.get(node.parentId)?.name : t("MAPLIB.Folder.RootName");

  const ok = await DialogV2.confirm({
    window: { title: t("MAPLIB.Folder.Delete") },
    content: `<p>${count
      ? t("MAPLIB.Folder.DeleteMove", { name: esc(node.name), count, parent: esc(parentName) })
      : t("MAPLIB.Folder.DeleteEmpty", { name: esc(node.name) })}</p>`,
    rejectClose: false
  });
  if (!ok || !(await ensureUnlocked(pack))) return false;

  // Переносим содержимое явно, не полагаясь на поведение Folder#delete по умолчанию.
  if (childFolders.length) {
    await Folder.implementation.updateDocuments(
      childFolders.map(f => ({ _id: f.id, folder: node.parentId })), { pack: pack.collection });
  }
  if (childScenes.length) {
    await Scene.implementation.updateDocuments(
      childScenes.map(e => ({ _id: e._id, folder: node.parentId })), { pack: pack.collection });
  }
  await pack.folders.get(folderId)?.delete();
  return true;
}

/* ------------------------------------------------------------------ */
/*  Папки в мире при импорте                                           */
/* ------------------------------------------------------------------ */

/** Папка в мире: «<настройка>/<путь папок библиотеки>». Создаёт недостающие уровни. */
export async function worldFolderFor(path) {
  const findOrCreate = async (name, parentId) =>
    game.folders.find(f => f.type === "Scene" && f.name === name && (f._source.folder ?? null) === parentId)
    ?? Folder.implementation.create({ name, type: "Scene", folder: parentId });

  const rootName = game.settings.get(MODULE_ID, "worldFolder")?.trim();
  const names = [...(rootName ? [rootName] : []), ...path].slice(0, MAX_DEPTH());
  let folder = null;
  for (const name of names) folder = await findOrCreate(name, folder?.id ?? null);
  return folder;
}
