import {
  MODULE_ID, VARIANTS, variantLabel, ensureLibraryPack, listMaps, importFromLibrary,
  deleteFromLibrary, exportLibraryJSON, importLibraryJSON, saveSceneDialog
} from "./library.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class MapLibraryBrowser extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "map-library-browser",
    classes: ["map-library"],
    tag: "div",
    window: { title: "MAPLIB.Browser.Title", icon: "fa-solid fa-book-atlas", resizable: true },
    position: { width: 900, height: 720 },
    actions: {
      import: MapLibraryBrowser.#onImport,
      delete: MapLibraryBrowser.#onDelete,
      saveCurrent: MapLibraryBrowser.#onSaveCurrent,
      refresh: MapLibraryBrowser.#onRefresh,
      choosePack: MapLibraryBrowser.#onChoosePack,
      exportJson: MapLibraryBrowser.#onExport,
      importJson: MapLibraryBrowser.#onImportJson
    }
  };

  static PARTS = {
    main: { template: `modules/${MODULE_ID}/templates/browser.hbs`, scrollable: [".ml-list"] }
  };

  /** @type {CompendiumCollection|null} */
  pack = null;
  #filter = { text: "", tag: "" };

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    this.pack = await ensureLibraryPack({ interactive: true });
    if (!this.pack) return { ...context, noPack: true };

    const maps = await listMaps(this.pack);
    const allTags = [...new Set(maps.flatMap(m => m.tags))].sort();
    return {
      ...context,
      packLabel: this.pack.metadata.label,
      packId: this.pack.collection,
      locked: this.pack.locked,
      hasScene: !!canvas?.scene,
      filter: this.#filter,
      allTags,
      maps: maps.map(m => ({
        ...m,
        search: `${m.title} ${m.tags.join(" ")} ${m.notes}`.toLowerCase(),
        updated: m.updatedAt ? new Date(m.updatedAt).toLocaleDateString() : "",
        slots: VARIANTS.map(v => ({
          key: v,
          label: variantLabel(v),
          entry: m.variants[v] ?? null,
          updated: m.variants[v]?.updatedAt ? new Date(m.variants[v].updatedAt).toLocaleString() : ""
        }))
      }))
    };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const search = this.element.querySelector("input[name=search]");
    const tag = this.element.querySelector("select[name=tag]");
    search?.addEventListener("input", () => { this.#filter.text = search.value; this.#applyFilter(); });
    tag?.addEventListener("change", () => { this.#filter.tag = tag.value; this.#applyFilter(); });
    this.#applyFilter();
  }

  /** Фильтрация без перерисовки, чтобы не терять фокус в поле поиска. */
  #applyFilter() {
    const text = this.#filter.text.trim().toLowerCase();
    const tag = this.#filter.tag;
    for (const card of this.element.querySelectorAll(".ml-card")) {
      const okText = !text || card.dataset.search.includes(text);
      const okTag = !tag || card.dataset.tags.split("|").includes(tag);
      card.hidden = !(okText && okTag);
    }
  }

  static async #onImport(_event, target) {
    await importFromLibrary(this.pack, target.dataset.entryId);
  }

  static async #onDelete(_event, target) {
    await deleteFromLibrary(this.pack, target.dataset.entryId);
    this.render();
  }

  static async #onSaveCurrent() {
    if (!canvas?.scene) return;
    await saveSceneDialog(canvas.scene);
    this.render();
  }

  static #onRefresh() {
    this.render();
  }

  static async #onChoosePack() {
    await ensureLibraryPack({ forceChoose: true });
    this.render();
  }

  static async #onExport() {
    await exportLibraryJSON(this.pack);
  }

  static async #onImportJson() {
    await importLibraryJSON(this.pack);
    this.render();
  }
}
