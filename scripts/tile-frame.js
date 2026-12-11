import { MODULE_ID } from "./util.js";

/*
 * Рамка выделенного тайла (Foundry v14) для точной подгонки ассетов.
 *
 * 1. «Тонкая рамка тайлов» (настройка): вместо толстой линии прямо по краю тайла
 *    рисуется тонкая линия на несколько пикселей снаружи края, ручки (перемещение,
 *    поворот, масштаб) становятся меньше и полупрозрачными. Край ассета и стык
 *    с соседями остаются видны. Толщина считается в пикселях экрана, поэтому
 *    не растёт при приближении.
 * 2. «Скрыть рамку тайлов» (клавиша, по умолчанию B): пока клавиша зажата,
 *    рамка и ручки выделенных тайлов не рисуются. Работает и во время перетаскивания.
 *
 * Документы не меняются: это только отображение у текущего пользователя.
 * Foundry не экспортирует класс TileShapeControls, поэтому его прототип берётся
 * из первого отрисованного тайла. FA Nexus тоже оборачивает _refresh этого класса
 * (прячет ручку масштаба у своих зданий); обёртки вызывают друг друга по цепочке.
 */

export const THIN_SETTING = "thinTileFrame";
const HIDE_KEYBINDING = "hideTileFrame";

const LINE_PX = 1.5;   // толщина линии на экране
const GAP_PX = 2;      // зазор между краем тайла и линией
const HANDLE_SCALE = 0.7;
const HANDLE_ALPHA = 0.55;

let thin = true;
let hidden = false;
let patched = false;

export function registerTileFrame() {
  game.settings.register(MODULE_ID, THIN_SETTING, {
    name: "MAPLIB.Settings.ThinTileFrame.Name",
    hint: "MAPLIB.Settings.ThinTileFrame.Hint",
    scope: "user",
    config: true,
    type: Boolean,
    default: true,
    onChange: value => { thin = !!value; refreshAll(); }
  });

  game.keybindings.register(MODULE_ID, HIDE_KEYBINDING, {
    name: "MAPLIB.Keybindings.HideTileFrame.Name",
    hint: "MAPLIB.Keybindings.HideTileFrame.Hint",
    editable: [{ key: "KeyB" }],
    onDown: () => setHidden(true),
    onUp: () => setHidden(false),
    precedence: CONST.KEYBINDING_PRECEDENCE.NORMAL
  });

  Hooks.on("drawTile", tile => patchFrom(tile));
  Hooks.on("canvasReady", () => {
    const tile = canvas.tiles?.placeables?.[0];
    if (tile) patchFrom(tile);
  });
  // Толщина задаётся в пикселях экрана: при изменении масштаба перерисовываем.
  Hooks.on("canvasPan", () => { if (thin) refreshAll(); });
  window.addEventListener("blur", () => setHidden(false));
}

export function initTileFrame() {
  try { thin = !!game.settings.get(MODULE_ID, THIN_SETTING); } catch { thin = true; }
}

function setHidden(value) {
  if (hidden === value) return false;
  hidden = value;
  for (const controls of activeControls()) controls.alpha = hidden ? 0 : 1;
  return false;
}

/** Рамки выделенных тайлов и их копий, которые Foundry показывает при перетаскивании. */
function* activeControls() {
  const layer = canvas?.tiles;
  if (!layer) return;
  const tiles = [...(layer.controlled ?? []), ...(layer.preview?.children ?? [])];
  for (const tile of tiles) if (tile?.controls && !tile.controls.destroyed) yield tile.controls;
}

function refreshAll() {
  for (const controls of activeControls()) controls.refresh?.();
}

function patchFrom(tile) {
  if (patched) return;
  const controls = tile?.controls;
  if (!controls) return;
  const proto = Object.getPrototypeOf(controls);
  if (proto?.constructor?.name !== "TileShapeControls" || typeof proto._refresh !== "function") return;
  const original = proto._refresh;
  proto._refresh = function mapLibraryTileFrameRefresh(...args) {
    const result = original.apply(this, args);
    try { restyle(this); } catch (err) { console.warn(`${MODULE_ID} | tile frame restyle failed`, err); }
    return result;
  };
  patched = true;
  refreshAll();
}

function restyle(controls) {
  controls.alpha = hidden ? 0 : 1;
  const handles = controls.handles?.children ?? [];
  if (!thin) {
    for (const handle of handles) { handle.alpha = 1; handle.scale.set(1); }
    return;
  }
  for (const handle of handles) { handle.alpha = HANDLE_ALPHA; handle.scale.set(HANDLE_SCALE); }

  const border = controls.border;
  const corners = borderCorners(border);
  if (!corners) return;
  const scale = canvas.stage.scale.x || 1;
  const points = expandRect(corners, (GAP_PX + LINE_PX / 2) / scale);
  border.clear();
  border.lineStyle(LINE_PX * 2 / scale, 0x000000, 0.35).drawPolygon(points);
  border.lineStyle(LINE_PX / scale, 0xffffff, 1).drawPolygon(points);
}

/** Четыре угла рамки, которую только что нарисовала Foundry (прямоугольник или повёрнутый многоугольник). */
function borderCorners(border) {
  const shape = border?.geometry?.graphicsData?.[0]?.shape;
  if (!shape) return null;
  if (Array.isArray(shape.points) && shape.points.length >= 8) {
    const p = shape.points;
    return [[p[0], p[1]], [p[2], p[3]], [p[4], p[5]], [p[6], p[7]]];
  }
  if (Number.isFinite(shape.width) && Number.isFinite(shape.height)) {
    const { x, y, width: w, height: h } = shape;
    return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  }
  return null;
}

/** Раздвигает прямоугольник на offset наружу вдоль его собственных осей. */
function expandRect(corners, offset) {
  const cx = corners.reduce((s, p) => s + p[0], 0) / 4;
  const cy = corners.reduce((s, p) => s + p[1], 0) / 4;
  const unit = (a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    return [dx / len, dy / len];
  };
  const u = unit(corners[0], corners[1]);
  const v = unit(corners[0], corners[3]);
  return corners.flatMap(([x, y]) => {
    const su = Math.sign((x - cx) * u[0] + (y - cy) * u[1]);
    const sv = Math.sign((x - cx) * v[0] + (y - cy) * v[1]);
    return [x + offset * (su * u[0] + sv * v[0]), y + offset * (su * u[1] + sv * v[1])];
  });
}
