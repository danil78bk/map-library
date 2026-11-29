import {
  MODULE_ID, VARIANTS, variantLabel, ensureLibraryPack, listMaps, collectionsOf, importFromLibrary,
  deleteFromLibrary, exportLibraryJSON, importLibraryJSON, saveSceneDialog, editMapDialog
} from "./library.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** Значение фильтра «Без папки». */
const NO_COLLECTION = "__none__";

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
      edit: MapLibraryBrowser.#onEdit,
      toggleGroup: MapLibraryBrowser.#onToggleGroup,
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
  #filter = { text: "", tag: "", collection: "" };
  /** Свёрнутые группы (по названию папки). */
  #collapsed = new Set();

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    this.pack = await ensureLibraryPack({ interactive: true });
    if (!this.pack) return { ...context, noPack: true };

    const maps = await listMaps(this.pack);
    const collections = collectionsOf(maps);
    if (this.#filter.collection && this.#filter.collection !== NO_COLLECTION
        && !collections.includes(this.#filter.collection)) this.#filter.collection = "";

    const toCard = m => ({
      ...m,
      search: `${m.title} ${m.collection} ${m.tags.join(" ")} ${m.notes}`.toLowerCase(),
      slots: VARIANTS.map(v => ({
        key: v,
        label: variantLabel(v),
        entry: m.variants[v] ?? null,
        updated: m.variants[v]?.updatedAt ? new Date(m.variants[v].updatedAt).toLocaleString() : ""
      }))
    });

    // Группы: сначала папки по алфавиту, «Без папки» — в конце.
    const groups = collections.map(name => ({ key: name, name, maps: [] }));
    const loose = { key: NO_COLLECTION, name: game.i18n.localize("MAPLIB.Browser.NoCollection"), maps: [], none: true };
    const byKey = new Map(groups.map(g => [g.key, g]));
    for (const m of maps) (byKey.get(m.collection) ?? loose).maps.push(toCard(m));
    if (loose.maps.length) groups.push(loose);
    for (const g of groups) g.collapsed = this.#collapsed.has(g.key);

    return {
      ...context,
      packLabel: this.pack.metadata.label,
      packId: this.pack.collection,
      locked: this.pack.locked,
      hasScene: !!canvas?.scene,
      filter: this.#filter,
      allTags: [...new Set(maps.flatMap(m => m.tags))].sort(),
      collectionOptions: [
        ...collections.map(c => ({ value: c, label: c })),
        ...(loose.maps.length ? [{ value: NO_COLLECTION, label: loose.name }] : [])
      ],
      groups,
      empty: !maps.length
    };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const el = this.element;
    const search = el.querySelector("input[name=search]");
    search?.addEventListener("input", () => { this.#filter.text = search.value; this.#applyFilter(); });
    for (const name of ["tag", "collection"]) {
      const select = el.querySelector(`select[name=${name}]`);
      select?.addEventListener("change", () => { this.#filter[name] = select.value; this.#applyFilter(); });
    }
    this.#applyFilter();
  }

  /** Фильтрация без перерисовки, чтобы не терять фокус в поле поиска. */
  #applyFilter() {
    const { text: rawText, tag, collection } = this.#filter;
    const text = rawText.trim().toLowerCase();
    for (const group of this.element.querySelectorAll(".ml-group")) {
      const groupOk = !collection || group.dataset.collection === collection;
      let visible = 0;
      for (const card of group.querySelectorAll(".ml-card")) {
        const ok = groupOk
          && (!text || card.dataset.search.includes(text))
          && (!tag || card.dataset.tags.split("|").includes(tag));
        card.hidden = !ok;
        if (ok) visible++;
      }
      group.hidden = visible === 0;
      const count = group.querySelector(".ml-group-count");
      if (count) count.textContent = String(visible);
    }
  }

  static async #onImport(_event, target) {
    await importFromLibrary(this.pack, target.dataset.entryId);
  }

  static async #onDelete(_event, target) {
    await deleteFromLibrary(this.pack, target.dataset.entryId);
    this.render();
  }

  static async #onEdit(_event, target) {
    if (await editMapDialog(this.pack, target.dataset.mapId)) this.render();
  }

  static #onToggleGroup(_event, target) {
    const group = target.closest(".ml-group");
    const key = group.dataset.collection;
    const collapsed = group.classList.toggle("collapsed");
    if (collapsed) this.#collapsed.add(key);
    else this.#collapsed.delete(key);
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
