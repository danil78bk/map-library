import {
  MODULE_ID, VARIANTS, variantLabel, ensureLibraryPack, listMaps, importFromLibrary,
  deleteFromLibrary, exportLibraryJSON, importLibraryJSON, saveSceneDialog, editMapDialog
} from "./library.js";
import { folderTree, canHold, createFolderDialog, editFolderDialog, deleteFolderDialog } from "./folders.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** Группа «Без папки» (карты в корне компендиума). */
const ROOT = "__root__";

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
      newFolder: MapLibraryBrowser.#onNewFolder,
      editFolder: MapLibraryBrowser.#onEditFolder,
      deleteFolder: MapLibraryBrowser.#onDeleteFolder,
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
  #filter = { text: "", tag: "", folder: "" };
  /** Свёрнутые папки (id). */
  #collapsed = new Set();

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    this.pack = await ensureLibraryPack({ interactive: true });
    if (!this.pack) return { ...context, noPack: true };

    const maps = await listMaps(this.pack);
    const tree = folderTree(this.pack);
    if (this.#filter.folder && this.#filter.folder !== ROOT && !tree.nodes.has(this.#filter.folder)) {
      this.#filter.folder = "";
    }

    const toCard = m => ({
      ...m,
      search: `${m.title} ${m.tags.join(" ")} ${m.notes}`.toLowerCase(),
      slots: VARIANTS.map(v => ({
        key: v,
        label: variantLabel(v),
        entry: m.variants[v] ?? null,
        updated: m.variants[v]?.updatedAt ? new Date(m.variants[v].updatedAt).toLocaleString() : ""
      }))
    });

    // Плоский список строк в порядке обхода дерева; вложенность — через depth и ancestors.
    const rows = tree.list.map(n => ({
      id: n.id,
      name: n.name,
      depth: n.depth,
      ancestors: n.ancestors.join(" "),
      canAddSub: canHold(n, 2),
      hasChildren: n.children.length > 0,
      collapsed: this.#collapsed.has(n.id),
      maps: []
    }));
    const rowById = new Map(rows.map(r => [r.id, r]));
    const rootRow = {
      id: ROOT, name: game.i18n.localize("MAPLIB.Browser.NoCollection"), depth: 0, ancestors: "",
      root: true, collapsed: this.#collapsed.has(ROOT), maps: []
    };
    for (const m of maps) (rowById.get(m.folderId) ?? rootRow).maps.push(toCard(m));
    if (rootRow.maps.length) rows.push(rootRow);

    const pad = d => "   ".repeat(d);
    return {
      ...context,
      packLabel: this.pack.metadata.label,
      packId: this.pack.collection,
      locked: this.pack.locked,
      hasScene: !!canvas?.scene,
      filter: this.#filter,
      allTags: [...new Set(maps.flatMap(m => m.tags))].sort(),
      folderOptions: [
        ...tree.list.map(n => ({ value: n.id, label: `${pad(n.depth)}${n.name}` })),
        ...(rootRow.maps.length ? [{ value: ROOT, label: rootRow.name }] : [])
      ],
      rows,
      empty: !rows.length
    };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const el = this.element;
    const search = el.querySelector("input[name=search]");
    search?.addEventListener("input", () => { this.#filter.text = search.value; this.#applyFilter(); });
    for (const name of ["tag", "folder"]) {
      const select = el.querySelector(`select[name=${name}]`);
      select?.addEventListener("change", () => { this.#filter[name] = select.value; this.#applyFilter(); });
    }
    this.#applyFilter();
  }

  /**
   * Показ/скрытие без перерисовки (чтобы не терять фокус в поиске).
   * - фильтр папки: выбранная папка и всё, что внутри неё;
   * - поиск/тег: скрываются карты не подходящие, и папки, в поддереве которых ничего не нашлось;
   * - свёрнутая папка прячет все вложенные строки.
   */
  #applyFilter() {
    const { tag, folder } = this.#filter;
    const text = this.#filter.text.trim().toLowerCase();
    const searching = !!(text || tag);
    const rows = [...this.element.querySelectorAll(".ml-group")];
    const ancestorsOf = row => (row.dataset.ancestors ? row.dataset.ancestors.split(" ") : []);

    // 1. Карточки и количество видимых карт в каждой строке.
    const own = new Map();
    for (const row of rows) {
      let visible = 0;
      for (const card of row.querySelectorAll(".ml-card")) {
        const ok = (!text || card.dataset.search.includes(text))
          && (!tag || card.dataset.tags.split("|").includes(tag));
        card.hidden = !ok;
        if (ok) visible++;
      }
      own.set(row.dataset.folderId, visible);
    }

    // 2. Сумма по поддереву (строка + все потомки).
    const total = new Map(own);
    for (const row of rows) {
      for (const a of ancestorsOf(row)) total.set(a, (total.get(a) ?? 0) + own.get(row.dataset.folderId));
    }

    // 3. Видимость строк.
    for (const row of rows) {
      const id = row.dataset.folderId;
      const ancestors = ancestorsOf(row);
      const inFolder = !folder || id === folder || ancestors.includes(folder);
      const matches = !searching || total.get(id) > 0;
      const underCollapsed = ancestors.some(a => this.#collapsed.has(a));
      row.hidden = !(inFolder && matches) || underCollapsed;
      const count = row.querySelector(".ml-group-count");
      if (count) count.textContent = String(total.get(id) ?? 0);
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
    const row = target.closest(".ml-group");
    const id = row.dataset.folderId;
    if (row.classList.toggle("collapsed")) this.#collapsed.add(id);
    else this.#collapsed.delete(id);
    this.#applyFilter();
  }

  static async #onNewFolder(_event, target) {
    const parentId = target.closest(".ml-group")?.dataset.folderId;
    if (await createFolderDialog(this.pack, parentId && parentId !== ROOT ? parentId : null)) {
      if (parentId) this.#collapsed.delete(parentId);
      this.render();
    }
  }

  static async #onEditFolder(_event, target) {
    if (await editFolderDialog(this.pack, target.closest(".ml-group").dataset.folderId)) this.render();
  }

  static async #onDeleteFolder(_event, target) {
    if (await deleteFolderDialog(this.pack, target.closest(".ml-group").dataset.folderId)) this.render();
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
