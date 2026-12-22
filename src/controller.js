"use strict";

const { folderOf, selection, match, fingerprint } = require("./tracks.js");
const kinds = { audio: "aid", sub: "sid" };
const SETTLE_MS = 250;

function createController(api, timers) {
  const { mpv, preferences, core } = api;
  let active = null;
  let timer = null;
  let generation = 0;
  let phase = "idle";
  let baseline = {};
  const key = folder => "folder-profile.v1:" + folder;
  const path = () => mpv.getString("path");
  const tracks = () => {
    const list = mpv.getNative("track-list");
    return Array.isArray(list) ? list : [];
  };
  const selected = kind => mpv.getString(kinds[kind]);
  const read = folder => {
    try {
      const raw = preferences.get(key(folder));
      const result = typeof raw === "string" ? JSON.parse(raw) : null;
      return result && result.version === 1 ? result : { version: 1 };
    } catch (_) { return { version: 1 }; }
  };
  const write = (folder, profile) => {
    preferences.set(key(folder), JSON.stringify(profile));
    preferences.sync();
  };
  const valid = () => active && path() === active.path;
  function snapshot(list = tracks()) {
    for (const kind of Object.keys(kinds)) {
      baseline[kind] = { id: selected(kind), fingerprint: fingerprint(list, kind) };
    }
  }
  function reset() {
    generation++;
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
    phase = "idle";
    active = null;
    baseline = {};
  }
  function defer(callback) {
    if (timer !== null) timers.clearTimeout(timer);
    const token = generation;
    timer = timers.setTimeout(() => {
      timer = null;
      if (token === generation && valid()) callback();
    }, SETTLE_MS);
  }
  function restore() {
    if (!valid()) return;
    phase = "applying";
    const profile = read(active.folder);
    const list = tracks();
    for (const kind of Object.keys(kinds)) {
      const id = match(list, kind, profile[kind]);
      if (id !== null && String(id) !== String(selected(kind))) {
        mpv.set(kinds[kind], id);
      }
    }
    // Allow mpv property notifications from our writes to drain, never retry blindly.
    defer(() => { snapshot(); phase = "ready"; });
  }
  function loaded() {
    reset();
    const current = path();
    const folder = folderOf(current);
    if (!folder) return;
    active = { path: current, folder };
    phase = "loading";
    defer(restore);
  }
  function trackListChanged() {
    if (!valid()) return;
    if (phase === "loading") defer(restore);
    if (phase === "inventory") {
      defer(() => { snapshot(); phase = "ready"; });
    } else if (phase === "ready") {
      const list = tracks();
      // Inventory changes can precede or follow automatic selection notifications.
      if (Object.keys(kinds).some(kind => baseline[kind].fingerprint !== fingerprint(list, kind))) {
        phase = "inventory";
        defer(() => { snapshot(); phase = "ready"; });
      }
    }
  }
  function changed(kind) {
    if (phase !== "ready" || !valid()) return;
    const list = tracks();
    const next = { id: selected(kind), fingerprint: fingerprint(list, kind) };
    const previous = baseline[kind];
    if (!previous || previous.fingerprint !== next.fingerprint) {
      phase = "inventory";
      defer(() => { snapshot(); phase = "ready"; });
      return;
    }
    baseline[kind] = next;
    if (previous.id === next.id) return;
    const value = selection(list, kind, next.id);
    if (!value) return;
    const profile = read(active.folder);
    // Only update the changed field, never overwrite a missing preferred track with a fallback.
    if (JSON.stringify(profile[kind]) === JSON.stringify(value)) return;
    profile[kind] = value;
    write(active.folder, profile);
  }
  function remember() {
    if (!valid()) { core.osd("Folder Profile: no local file"); return; }
    const profile = read(active.folder);
    const list = tracks();
    let count = 0;
    for (const kind of Object.keys(kinds)) {
      const value = selection(list, kind, selected(kind));
      if (value) { profile[kind] = value; count++; }
    }
    if (count) {
      write(active.folder, profile);
      core.osd("Folder Profile: tracks remembered");
    } else core.osd("Folder Profile: no tracks to remember");
  }
  function forget() {
    if (!valid()) { core.osd("Folder Profile: no local file"); return; }
    write(active.folder, { version: 1 });
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
    snapshot();
    phase = "ready";
    core.osd("Folder Profile: profile cleared");
  }
  return { loaded, reset, trackListChanged, changed, remember, forget, restore };
}

module.exports = { createController };
