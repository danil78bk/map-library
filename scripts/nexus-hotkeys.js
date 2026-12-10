import { MODULE_ID } from "./util.js";

/*
 * Горячие клавиши для редакторов FA Nexus (текстуры, пути, здания и т.д.).
 *
 * FA Nexus 0.6 зашил клавиши в код: Ctrl+S — сохранить (Commit), S — привязка к сетке.
 * Пока открыто окно Tool Options редактора Nexus, этот модуль меняет их местами:
 *   S         → нажимает кнопку Commit в панели Nexus;
 *   G         → работает как прежняя S (тап — привязка к сетке, G + колесо — плотность сетки);
 *   Shift+G   → как Shift+S (привязка к стенам).
 * Кроме того, клавиши определяются по положению на клавиатуре, а не по букве,
 * поэтому Ctrl+Z, E и остальные клавиши Nexus работают и на русской раскладке.
 *
 * Сам Nexus не изменяется. Наш обработчик стоит на window в фазе перехвата и
 * регистрируется при загрузке модуля, а Nexus вешает свой только при запуске
 * редактора, поэтому наш срабатывает первым.
 */

export const SETTING = "nexusHotkeys";

const TOOL_OPTIONS_ID = "fa-nexus-tool-options";
const COMMIT_SELECTOR = `#${TOOL_OPTIONS_ID} [data-fa-nexus-editor-action="commit"]`;
const NON_TEXT_INPUT_TYPES = new Set(["checkbox", "radio", "range", "button", "submit", "reset", "color", "file", "image"]);

let enabled = true;
/** Отпускание этих клавиш тоже скрываем от Nexus и Foundry: их нажатие мы уже обработали. */
const swallowedKeyUps = new Set();
/** Клавиши, которые при нажатии выдали за S: их отпускание тоже должно выглядеть как S. */
const remappedKeyUps = new Set();

export function registerNexusHotkeysSetting() {
  game.settings.register(MODULE_ID, SETTING, {
    name: "MAPLIB.Settings.NexusHotkeys.Name",
    hint: "MAPLIB.Settings.NexusHotkeys.Hint",
    scope: "user",
    config: true,
    type: Boolean,
    default: true,
    onChange: value => { enabled = !!value; }
  });
}

export function initNexusHotkeys() {
  try { enabled = !!game.settings.get(MODULE_ID, SETTING); } catch { enabled = true; }
}

function nexusSessionOpen() {
  return !!document.getElementById(TOOL_OPTIONS_ID);
}

function isTextEntry(target) {
  const field = target?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]');
  if (!field) return false;
  if (field.tagName === "INPUT" && NON_TEXT_INPUT_TYPES.has(String(field.type || "text").toLowerCase())) return false;
  return true;
}

function inDialog(target) {
  return !!target?.closest?.("dialog, .application.dialog");
}

function hasModifiers(event) {
  return event.ctrlKey || event.metaKey || event.altKey;
}

/** Подменяет свойства на самом событии: Nexus увидит уже исправленные значения. */
function override(event, props) {
  for (const [key, value] of Object.entries(props)) {
    Object.defineProperty(event, key, { value, configurable: true });
  }
}

function swallow(event) {
  event.preventDefault();
  event.stopImmediatePropagation();
}

function commit() {
  const button = document.querySelector(COMMIT_SELECTOR);
  if (!button) return;
  if (button.disabled) {
    ui.notifications.info(game.i18n.localize("MAPLIB.NexusHotkeys.NothingToCommit"));
    return;
  }
  button.click();
}

/** На нелатинской раскладке event.key — другая буква; возвращаем латинскую по физической клавише. */
function fixLayout(event) {
  const match = /^Key([A-Z])$/.exec(event.code);
  if (!match) return;
  if (/^[a-z]$/i.test(event.key)) return;
  const letter = event.shiftKey ? match[1] : match[1].toLowerCase();
  override(event, { key: letter });
}

function onKeyDown(event) {
  if (!enabled || !nexusSessionOpen()) return;
  if (isTextEntry(event.target) || inDialog(event.target)) return;

  if (event.code === "KeyS" && !hasModifiers(event) && !event.shiftKey) {
    swallow(event);
    swallowedKeyUps.add(event.code);
    if (!event.repeat) commit();
    return;
  }

  if (event.code === "KeyG" && !hasModifiers(event)) {
    override(event, { key: event.shiftKey ? "S" : "s", code: "KeyS" });
    remappedKeyUps.add("KeyG");
    return;
  }

  fixLayout(event);
}

function onKeyUp(event) {
  if (swallowedKeyUps.delete(event.code)) {
    swallow(event);
    return;
  }
  if (remappedKeyUps.delete(event.code)) {
    override(event, { key: event.shiftKey ? "S" : "s", code: "KeyS" });
    return;
  }
  if (!enabled || !nexusSessionOpen()) return;
  if (isTextEntry(event.target) || inDialog(event.target)) return;
  fixLayout(event);
}

window.addEventListener("keydown", onKeyDown, { capture: true });
window.addEventListener("keyup", onKeyUp, { capture: true });
// Окно потеряло фокус посреди нажатия — отпускания не будет.
window.addEventListener("blur", () => { swallowedKeyUps.clear(); remappedKeyUps.clear(); });
