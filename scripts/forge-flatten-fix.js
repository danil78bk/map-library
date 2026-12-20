import { MODULE_ID } from "./util.js";

/*
 * Ссылки на объединённые картинки FA Nexus на The Forge.
 *
 * У каждого аккаунта Forge своя папка ассетов, и ссылка на файл начинается с ID
 * аккаунта: https://assets.forge-vtt.com/<ID>/путь. После объединения Nexus сам
 * собирает такую ссылку и берёт ID у того, кто вошёл в Forge в этом браузере.
 * Если второй мастер со своим аккаунтом сохраняет объединение в общую папку
 * владельца сервера, файл лежит у владельца, а в ссылке стоит ID мастера — 404.
 *
 * Правило: когда этот клиент создал объединённый тайл (или сменил ему картинку),
 * модуль проверяет ссылку. Если файл по ней не открывается, но по тому же пути
 * лежит у владельца сервера, ссылка переписывается на владельца. Рабочие ссылки
 * не трогаются, так что объединения в собственную папку мастера остаются как есть.
 */

export const FORGE_FIX_SETTING = "forgeFlattenLinkFix";
const NEXUS_ID = "fa-nexus";
const FORGE_ASSETS = "https://assets.forge-vtt.com/";
/** Nexus дописывает документы после создания тайла; ждём, пока он закончит. */
const SETTLE_MS = 1500;
/** CDN Forge может отдать свежий файл не сразу. */
const RETRIES = 4;
const RETRY_MS = 1500;

let enabled = true;
const pending = new Set();

export function registerForgeFlattenFix() {
  game.settings.register(MODULE_ID, FORGE_FIX_SETTING, {
    name: "MAPLIB.Settings.ForgeFlattenFix.Name",
    hint: "MAPLIB.Settings.ForgeFlattenFix.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    onChange: value => { enabled = !!value; }
  });
}

export function initForgeFlattenFix() {
  try { enabled = !!game.settings.get(MODULE_ID, FORGE_FIX_SETTING); } catch { enabled = true; }
  if (!isOnForge() || !game.modules.get(NEXUS_ID)?.active) return;

  Hooks.on("createTile", (tile, options, userId) => {
    if (userId === game.user.id) schedule(tile);
  });
  Hooks.on("updateTile", (tile, changes, options, userId) => {
    if (userId !== game.user.id || options?.[MODULE_ID]?.forgeLinkFix) return;
    if (foundry.utils.hasProperty(changes, "texture.src")) schedule(tile);
  });
}

function isOnForge() {
  return !!globalThis.ForgeVTT?.usingTheForge || /forge-vtt\.com$/i.test(location.hostname);
}

function schedule(tile) {
  if (!enabled || !tile?.flags?.[NEXUS_ID]?.flattened) return;
  const key = tile.uuid;
  if (pending.has(key)) return;
  pending.add(key);
  setTimeout(() => {
    fixTile(tile).catch(err => console.warn(`${MODULE_ID} | forge link fix failed`, err))
      .finally(() => pending.delete(key));
  }, SETTLE_MS);
}

/** ID аккаунта Forge из ссылки, или null для не-Forge ссылок. */
function accountOf(url) {
  if (typeof url !== "string" || !url.startsWith(FORGE_ASSETS)) return null;
  return url.slice(FORGE_ASSETS.length).split("/")[0] || null;
}

async function ownerAccount() {
  let status = globalThis.ForgeAPI?.lastStatus;
  if (!status?.ownerUserId) {
    try { status = await globalThis.ForgeAPI?.status?.(); } catch { /* нет ответа — правило не сработает */ }
  }
  return status?.ownerUserId || null;
}

async function reachable(url) {
  try {
    const res = await fetch(url, { method: "HEAD", cache: "no-store" });
    return res.ok;
  } catch {
    return false;
  }
}

async function fixTile(tile) {
  if (!enabled || !tile.parent?.tiles?.has(tile.id)) return;
  const src = tile.texture?.src;
  const account = accountOf(src);
  if (!account) return;
  const owner = await ownerAccount();
  if (!owner || owner === account) return;
  if (await reachable(src)) return;

  const fixed = FORGE_ASSETS + owner + src.slice(FORGE_ASSETS.length + account.length);
  let found = false;
  for (let i = 0; i < RETRIES && !found; i++) {
    if (i) await new Promise(r => setTimeout(r, RETRY_MS));
    found = await reachable(fixed);
  }
  if (!found) return;

  // Тот же адрес мог попасть и в данные объединения (filePath, куски) — меняем точные совпадения.
  const flattened = tile.flags[NEXUS_ID].flattened;
  const rewritten = JSON.parse(JSON.stringify(flattened, (k, v) => (v === src ? fixed : v)));
  const update = { _id: tile.id, "texture.src": fixed };
  for (const [k, v] of Object.entries(rewritten)) {
    if (k === "composition") continue;
    if (JSON.stringify(v) !== JSON.stringify(flattened[k])) update[`flags.${NEXUS_ID}.flattened.${k}`] = v;
  }

  await tile.parent.updateEmbeddedDocuments("Tile", [update], {
    isUndo: true,
    faNexusSceneGroupCommand: true,
    [MODULE_ID]: { forgeLinkFix: true }
  });
  ui.notifications.info(game.i18n.localize("MAPLIB.ForgeFlattenFix.Fixed"));
  console.log(`${MODULE_ID} | forge link fix: ${tile.parent.name} / ${tile.id}`);
}
