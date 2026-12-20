import { MODULE_ID, saveSceneDialog, importFromLibrary, ensureLibraryPack } from "./library.js";
import { MapLibraryBrowser } from "./browser.js";
import { registerNexusHotkeysSetting, initNexusHotkeys } from "./nexus-hotkeys.js";
import { registerTileFrame, initTileFrame } from "./tile-frame.js";
import { registerDoorElevation, initDoorElevation } from "./door-elevation.js";
import { registerForgeFlattenFix, initForgeFlattenFix } from "./forge-flatten-fix.js";

let browser = null;
function openBrowser() {
  browser ??= new MapLibraryBrowser();
  browser.render({ force: true });
  return browser;
}

Hooks.once("init", () => {
  // Какой компендиум (тип Scene) служит хранилищем. Выбирается один раз в каждом мире.
  game.settings.register(MODULE_ID, "packId", {
    scope: "world",
    config: false,
    type: String,
    default: ""
  });

  game.settings.register(MODULE_ID, "worldFolder", {
    name: "MAPLIB.Settings.WorldFolder.Name",
    hint: "MAPLIB.Settings.WorldFolder.Hint",
    scope: "world",
    config: true,
    type: String,
    default: "Map Library"
  });

  game.settings.register(MODULE_ID, "makeThumbs", {
    name: "MAPLIB.Settings.MakeThumbs.Name",
    hint: "MAPLIB.Settings.MakeThumbs.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });

  // Галочка «подменять клавиши в редакторах FA Nexus» (своя у каждого пользователя).
  registerNexusHotkeysSetting();

  // Тонкая рамка выделенного тайла и клавиша, скрывающая её.
  registerTileFrame();

  // Двери зданий FA Nexus рисуются на высоте своего здания.
  registerDoorElevation();
  registerForgeFlattenFix();

  game.settings.registerMenu(MODULE_ID, "browserMenu", {
    name: "MAPLIB.Browser.Title",
    label: "MAPLIB.Browser.Open",
    icon: "fa-solid fa-map",
    restricted: true,
    type: class extends foundry.applications.api.ApplicationV2 {
      render() { openBrowser(); return this; }
    }
  });
});

Hooks.once("ready", () => {
  initNexusHotkeys();
  initTileFrame();
  initDoorElevation();
  initForgeFlattenFix();
  game.modules.get(MODULE_ID).api = {
    open: openBrowser,
    saveScene: (scene = canvas.scene) => saveSceneDialog(scene),
    importFromLibrary,
    ensureLibraryPack
  };
});

/* ---------- Кнопка в шапке вкладки «Сцены» ---------- */

Hooks.on("renderSceneDirectory", (app, html) => {
  if (!game.user.isGM) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  const actions = root?.querySelector(".header-actions") ?? root?.querySelector(".directory-header");
  if (!actions || actions.querySelector(".map-library-open")) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "map-library-open";
  btn.innerHTML = `<i class="fa-solid fa-book-atlas"></i> ${game.i18n.localize("MAPLIB.Browser.Title")}`;
  btn.addEventListener("click", ev => { ev.preventDefault(); openBrowser(); });
  actions.append(btn);
});

/* ---------- Контекстное меню сцены: «Сохранить в библиотеку» ---------- */

function entryIdFrom(li) {
  const el = li instanceof HTMLElement ? li : li?.[0];
  return el?.dataset.entryId ?? el?.dataset.documentId ?? el?.dataset.sceneId;
}

function addSaveOption(_app, options) {
  if (!game.user.isGM) return;
  if (options.some(o => o.name === "MAPLIB.Context.Save")) return;
  options.push({
    name: "MAPLIB.Context.Save",
    icon: '<i class="fa-solid fa-book-atlas"></i>',
    condition: () => game.user.isGM,
    callback: li => {
      const scene = game.scenes.get(entryIdFrom(li));
      if (scene) saveSceneDialog(scene);
    }
  });
}

// v13+: get{DocumentName}ContextOptions; v12: get{App}EntryContext. Регистрируем оба.
Hooks.on("getSceneContextOptions", addSaveOption);
Hooks.on("getSceneDirectoryEntryContext", addSaveOption);
Hooks.on("getSceneNavigationContext", addSaveOption);
