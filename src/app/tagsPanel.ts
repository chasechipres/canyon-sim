// Under Fine-tune: things the map doesn't know. They stay in this browser unless you export them yourself.
import { mergeTags, readTags } from "../map/storage.ts";
import { TAG_KINDS, type TagKind } from "../map/scenario.ts";
import { fill, h, plural } from "./dom.ts";
import type { App } from "./state.ts";

export function tagsPanel(app: App): { el: HTMLElement; tick: () => void } {
  const effect = h("p", { className: "small" }), list = h("ul", { className: "tags" });
  const kinds = h("div", { className: "kinds", role: "group", ariaLabel: "What to tag" });
  for (const [k, t] of Object.entries(TAG_KINDS) as [TagKind, (typeof TAG_KINDS)[TagKind]][]) {
    kinds.append(h("button", { id: `tag-${k}`, onclick: () => { app.tagKind = k; app.setTool("tag"); } }, h("i", { style: `background:${t.color}`, "aria-hidden": "true" }, t.short), t.label));
  }
  const file = h("input", { type: "file", accept: ".json,application/json", hidden: true, onchange: async () => {
    const f = file.files?.[0];
    file.value = "";
    if (!f) return;
    try {
      const add = readTags(JSON.parse(await f.text()), app.first.meta.whole);
      app.setTags(mergeTags(app.tags, add));
      app.notice(`${plural(add.length, "tag")} added from the file`);
    } catch (e) {
      app.notice(e instanceof SyntaxError ? "That file isn't a tags file" : (e as Error).message);
    }
  } });
  const save = h("button", { id: "export", onclick: () => {
    const a = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify({ app: "canyon-sim", tags: app.tags }, null, 2)], { type: "application/json" })), download: "canyon.tags.json" });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  } }, "Export");
  const wipe = h("button", { id: "delete-tags", onclick: () => {
    const had = app.tags;
    app.setTags([]);
    fill(undo, `${plural(had.length, "tag")} deleted. `, h("button", { className: "link", onclick: () => { app.setTags(mergeTags(had, app.tags)); fill(undo); } }, "Bring them back"));
  } }, "Delete all");
  const undo = h("p", { className: "small" });
  const el = h("div", { className: "group" },
    h("p", {}, "Mark what the map doesn't show. Pick one, then tap where it is."), kinds, effect,
    h("p", { className: "private" }, "Tags stay in this browser. They're never uploaded or shared. Only you can export them."),
    list, undo, h("div", { className: "row" }, save, h("button", { onclick: () => file.click() }, "Import"), wipe, file));

  let shown = "";
  return {
    el,
    tick() {
      const key = `${app.tool}${app.tagKind}${app.tags.map((t) => t.id).join()}`;
      if (key === shown) return;
      shown = key;
      for (const k of Object.keys(TAG_KINDS)) kinds.querySelector(`#tag-${k}`)!.setAttribute("aria-pressed", String(app.tool === "tag" && app.tagKind === k));
      effect.textContent = app.tool === "tag" ? `${TAG_KINDS[app.tagKind].effect}.` : "";
      save.disabled = wipe.disabled = !app.tags.length;
      fill(list, ...app.tags.map((t) => {
        const k = TAG_KINDS[t.kind];
        // Notes don't change the fire, so saving one doesn't run it again.
        const note = h("input", { type: "text", value: t.note, placeholder: "Add a note", maxLength: 200, ariaLabel: `Note for ${k.label}`, onchange: () => { t.note = note.value; app.saveNotes(); } });
        return h("li", {}, h("button", { className: "link", onclick: () => app.view.lookAt(...app.world(t.x, t.y), 260) }, h("i", { style: `background:${k.color}`, "aria-hidden": "true" }, k.short), k.label), note,
          h("button", { className: "x", ariaLabel: `Delete ${k.label}`, onclick: () => app.setTags(app.tags.filter((q) => q.id !== t.id)) }, "×"));
      }));
    },
  };
}
