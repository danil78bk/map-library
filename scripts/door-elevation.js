import { MODULE_ID } from "./util.js";

/*
 * Высота дверей зданий FA Nexus.
 *
 * В Foundry v14 у стен нет своей высоты. Картинку двери (DoorMesh) модуль Wall Height
 * ставит на нижнюю границу стены + 0.001, а если граница не задана — Foundry ставит
 * её на верх уровня сцены (например 999). Двери, созданные Building Tools, границы не
 * имеют, поэтому рисуются поверх лестниц, крыш и всего остального. Изменить дверь
 * вручную FA Nexus не даёт (стены здания защищены от правок).
 *
 * Правило: если стена-дверь создана зданием Nexus и нижняя граница Wall Height у неё
 * не задана, дверь рисуется на высоте тайла этого здания + 0.001. Здание на высоте 5
 * → дверь тоже на 5, и лестница на 10 её закрывает. Меняется только отображение;
 * документы не трогаются, так что правило переживает пересборку здания в Nexus.
 *
 * Связь «дверь → здание» Nexus хранит во флаге сцены fa-nexus.compositionRegistry
 * (relationships с type "generated-by" и generator "building").
 */

export const DOOR_SETTING = "nexusDoorElevation";
const NEXUS_ID = "fa-nexus";
const TARGET = "foundry.canvas.containers.DoorMesh.prototype.elevation";

let enabled = true;
/** sceneId → { registry, owners: Map<wallUuid, ownerTileId> } */
const ownerCache = new Map();

export function registerDoorElevation() {
  game.settings.register(MODULE_ID, DOOR_SETTING, {
    name: "MAPLIB.Settings.NexusDoorElevation.Name",
    hint: "MAPLIB.Settings.NexusDoorElevation.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    onChange: value => { enabled = !!value; resort(); }
  });

  Hooks.on("updateScene", (scene, changes) => {
    if (foundry.utils.hasProperty(changes, `flags.${NEXUS_ID}`)) { ownerCache.delete(scene.id); resort(); }
  });
  // Здание подняли или опустили — двери должны пересортироваться вместе с ним.
  Hooks.on("updateTile", (tile, changes) => { if ("elevation" in changes) resort(); });
  Hooks.on("canvasTearDown", () => ownerCache.clear());
}

export function initDoorElevation() {
  try { enabled = !!game.settings.get(MODULE_ID, DOOR_SETTING); } catch { enabled = true; }
  if (!game.modules.get(NEXUS_ID)?.active) return;
  wrapElevation();
  resort();
}

function wrapElevation() {
  if (globalThis.libWrapper) {
    libWrapper.register(MODULE_ID, TARGET, function (wrapped, ...args) {
      const value = nexusDoorElevation(this);
      return value ?? wrapped(...args);
    }, "MIXED");
    return;
  }
  // Без libWrapper: оборачиваем геттер вручную, сеттер оставляем как есть.
  const proto = foundry.canvas.containers.DoorMesh.prototype;
  let owner = proto, descriptor;
  while (owner && !(descriptor = Object.getOwnPropertyDescriptor(owner, "elevation"))) owner = Object.getPrototypeOf(owner);
  if (!descriptor?.get) return;
  Object.defineProperty(proto, "elevation", {
    configurable: true,
    get() { return nexusDoorElevation(this) ?? descriptor.get.call(this); },
    set(value) { descriptor.set?.call(this, value); }
  });
}

/** Высота для двери здания Nexus или undefined, если правило к ней не относится. */
function nexusDoorElevation(mesh) {
  if (!enabled) return undefined;
  const wall = mesh?.object?.document;
  const scene = wall?.parent;
  if (!wall || !scene) return undefined;
  // Нижнюю границу задали вручную через Wall Height — решает Wall Height.
  if (Number.isFinite(wall.flags?.["wall-height"]?.bottom)) return undefined;
  const ownerId = ownersFor(scene).get(wall.uuid);
  if (!ownerId) return undefined;
  const elevation = scene.tiles.get(ownerId)?.elevation;
  return Number.isFinite(elevation) ? elevation + 0.001 : undefined;
}

function ownersFor(scene) {
  const registry = scene.flags?.[NEXUS_ID]?.compositionRegistry ?? null;
  const cached = ownerCache.get(scene.id);
  if (cached && cached.registry === registry) return cached.owners;
  const owners = new Map();
  for (const rel of Array.isArray(registry?.relationships) ? registry.relationships : []) {
    if (rel?.type !== "generated-by" || rel?.generator !== "building") continue;
    const dependent = String(rel.dependentUuid ?? "").trim();
    const ownerId = String(rel.ownerUuid ?? "").trim().split(".").pop();
    if (dependent.includes(".Wall.") && ownerId) owners.set(dependent, ownerId);
  }
  ownerCache.set(scene.id, { registry, owners });
  return owners;
}

function resort() {
  if (!canvas?.ready) return;
  canvas.primary.sortDirty = true;
}
