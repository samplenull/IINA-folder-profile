"use strict";

const { folderOf, selection, match, fingerprint } = require("./tracks.js");
const kinds = { audio: "aid", sub: "sid" };
const SETTLE_MS = 250;

function createController(api, timers, onUpdate = () => {}) {
  const { mpv, preferences, core } = api;
  let active = null;
  let timer = null;
  let generation = 0;
  let phase = "idle";
  let baseline = {};
  let failedTargets = {};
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
    notify("profile-written");
  };
  const valid = () => active && path() === active.path;
  // UI/diagnostics must not alter playback behavior even if the sidebar fails.
  function notify(reason) {
    try { onUpdate(reason); } catch (_) { /* UI is optional */ }
  }
  function inspect(debug = false) {
    const state = { phase, folder: null, fields: {}, hasProfile: false };
    if (!valid()) return state;
    const list = tracks();
    const profile = read(active.folder);
    state.folder = active.folder;
    for (const kind of Object.keys(kinds)) {
      const actualId = selected(kind);
      const saved = profile[kind] || null;
      const actual = selection(list, kind, actualId);
      const actualTrack = list.find(t => t.type === kind && String(t.id) === String(actualId));
      if (actual && actualTrack && actualTrack.title) actual.title = actualTrack.title;
      const target = match(list, kind, saved);
      const status = !saved ? "not-saved" : target === null ? "unavailable" :
        String(target) === String(actualId) ? "applied" :
        failedTargets[kind]?.target === String(target) ? "apply-failed" : "different";
      state.fields[kind] = { saved, actual, status };
      if (saved) state.hasProfile = true;
      if (debug) {
        state.fields[kind].actualId = actualId == null ? null : actualId;
        state.fields[kind].targetId = target;
        state.fields[kind].lastFailure = failedTargets[kind] || null;
      }
    }
    if (debug) {
      state.debug = {
        path: active.path, generation, phase, pendingTimer: timer !== null,
        trackList: list.filter(t => t.type === "audio" || t.type === "sub")
          .map(t => ({ id: t.id, type: t.type, lang: t.lang || "", title: t.title || "",
            codec: t.codec || "", external: Boolean(t.external), forced: Boolean(t.forced),
            hearingImpaired: Boolean(t["hearing-impaired"]),
            channels: t["demux-channel-count"] || 0,
            externalFilename: t["external-filename"] || null }))
      };
    }
    return state;
  }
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
    failedTargets = {};
  }
  function defer(callback) {
    if (timer !== null) timers.clearTimeout(timer);
    const token = generation;
    timer = timers.setTimeout(() => {
      timer = null;
      if (token === generation && valid()) {
        callback();
        notify("settle");
      }
    }, SETTLE_MS);
  }
  function restore(manual = false) {
    if (!valid()) return;
    phase = "applying";
    failedTargets = {};
    const profile = read(active.folder);
    const list = tracks();
    const attempted = {};
    for (const kind of Object.keys(kinds)) {
      const id = match(list, kind, profile[kind]);
      if (id !== null && String(id) !== String(selected(kind))) {
        const target = String(id);
        attempted[kind] = { target };
        try {
          // IINA maps JS numbers to MPV_FORMAT_DOUBLE, not integer track IDs.
          // The string setter accepts both a track ID and "no".
          mpv.set(kinds[kind], target);
        } catch (error) {
          attempted[kind].error = String(error);
        }
      }
    }
    // Read the actual selection after notifications have settled; do not retry blindly.
    defer(() => {
      const failed = [];
      for (const kind of Object.keys(attempted)) {
        const { target, error } = attempted[kind];
        const actual = selected(kind);
        if (String(actual) !== target) {
          failedTargets[kind] = { target, actual: actual ?? null, error: error || null };
          failed.push(kind === "audio" ? "audio" : "subtitles");
          try {
            api.console.warn("Folder Profile: " + kinds[kind] + " expected " + target +
              ", actual " + String(actual) + (error ? " (" + error + ")" : ""));
          } catch (_) {}
        }
      }
      snapshot();
      phase = "ready";
      if (failed.length && manual) core.osd("Folder Profile: could not apply " + failed.join(" and "));
    });
    notify("restore");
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
    delete failedTargets[kind];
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
      failedTargets = {};
      write(active.folder, profile);
      core.osd("Folder Profile: tracks remembered");
    } else core.osd("Folder Profile: no tracks to remember");
  }
  function forget() {
    if (!valid()) { core.osd("Folder Profile: no local file"); return; }
    failedTargets = {};
    write(active.folder, { version: 1 });
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
    snapshot();
    phase = "ready";
    core.osd("Folder Profile: profile cleared");
  }
  // Notify after public actions, including ignored selections, to show why they were ignored.
  const observed = (reason, fn) => (...args) => {
    try { return fn(...args); } finally { notify(reason); }
  };
  return {
    loaded: observed("file-loaded", loaded),
    reset: observed("file-reset", reset),
    trackListChanged: observed("track-list", trackListChanged),
    changed: kind => observed(kind + "-changed", changed)(kind),
    remember: observed("remember", remember),
    forget: observed("forget", forget),
    restore: observed("apply-request", () => restore(true)),
    inspect
  };
}

module.exports = { createController };
