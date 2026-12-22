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
  let delayOverride = null;
  const key = folder => "folder-profile.v1:" + folder;
  const path = () => mpv.getString("path");
  const tracks = () => {
    const list = mpv.getNative("track-list");
    return Array.isArray(list) ? list : [];
  };
  const selected = kind => mpv.getString(kinds[kind]);
  const delay = () => {
    const raw = mpv.getString("sub-delay");
    return raw == null || raw === "" || !Number.isFinite(Number(raw)) ? null : Number(raw);
  };
  const validDelay = value => typeof value === "number" && Number.isFinite(value);
  const sameDelay = (a, b) => validDelay(a) && validDelay(b) && Math.abs(a - b) < 0.0005;
  function applyDelay(value) {
    const before = delay();
    if (sameDelay(before, value)) return;
    mpv.set("sub-delay", String(value));
    if (sameDelay(delay(), value)) {
      delayOverride = {
        original: delayOverride && delayOverride.folder === active.folder ? delayOverride.original : before,
        folder: active.folder, value
      };
    }
  }
  function releaseDelay(folder) {
    if (!delayOverride || delayOverride.folder === folder) return;
    const previous = delayOverride;
    delayOverride = null;
    // Do not leak a folder override into unrelated files or undo an external change.
    if (sameDelay(delay(), previous.value) && validDelay(previous.original)) {
      try { mpv.set("sub-delay", String(previous.original)); }
      catch (error) { try { api.console.warn("Folder Profile: release subtitle delay " + String(error)); } catch (_) {} }
    }
  }
  const read = folder => {
    try {
      const raw = preferences.get(key(folder));
      const result = typeof raw === "string" ? JSON.parse(raw) : null;
      return result && result.version === 1 ? result : { version: 1 };
    } catch (_) { return { version: 1 }; }
  };
  const write = (folder, profile, reason) => {
    preferences.set(key(folder), JSON.stringify(profile));
    preferences.sync();
    notify(reason);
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
    state.generation = generation;
    state.delay = { actual: delay(), saved: validDelay(profile.subDelay) ? profile.subDelay : null,
      failed: Boolean(failedTargets.delay) };
    if (state.delay.saved !== null) state.hasProfile = true;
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
      const options = list.filter(t => t.type === kind).map(t => {
        const id = String(t.id);
        const details = selection(list, kind, id);
        if (t.title) details.title = t.title;
        return { id, ...details };
      });
      if (options.length) options.push({ id: "no", mode: "off" });
      state.fields[kind] = { saved, actual, status,
        selectedId: actualId === "0" ? "no" : String(actualId ?? ""),
        options, inventory: fingerprint(list, kind) };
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
    // A saved delay is optional; do not impose a default on older profiles.
    const targetDelay = validDelay(profile.subDelay) ? profile.subDelay : null;
    if (targetDelay !== null && !sameDelay(delay(), targetDelay)) {
      try { applyDelay(targetDelay); }
      catch (error) { try { api.console.warn("Folder Profile: sub-delay " + String(error)); } catch (_) {} }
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
      if (targetDelay !== null && !sameDelay(delay(), targetDelay)) {
        failed.push("subtitle delay");
        failedTargets.delay = { target: targetDelay, actual: delay() };
        try { api.console.warn("Folder Profile: subtitle delay was not applied"); } catch (_) {}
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
    releaseDelay(folder && validDelay(read(folder).subDelay) ? folder : null);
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
    write(active.folder, profile, kind + "-saved");
  }
  function usable(request) {
    return valid() && phase === "ready" && request && request.generation === generation;
  }
  function selectTrack(request) {
    if (!usable(request) || !Object.prototype.hasOwnProperty.call(kinds, request.kind)) return;
    const { kind, id } = request;
    const list = tracks();
    if (typeof id !== "string" || request.inventory !== fingerprint(list, kind) ||
        !selection(list, kind, id)) return;
    phase = "selecting";
    delete failedTargets[kind];
    try { mpv.set(kinds[kind], id); }
    catch (error) { try { api.console.warn("Folder Profile: select " + String(error)); } catch (_) {} }
    defer(() => {
      const current = selected(kind);
      const actual = selection(tracks(), kind, current);
      if (actual && request.inventory === fingerprint(tracks(), kind) &&
          (String(current) === id || (id === "no" && actual.mode === "off"))) {
        const profile = read(active.folder);
        if (JSON.stringify(profile[kind]) !== JSON.stringify(actual)) {
          profile[kind] = actual;
          write(active.folder, profile, kind + "-saved");
        }
      } else {
        core.osd("Folder Profile: could not select " + (kind === "audio" ? "audio" : "subtitles"));
      }
      snapshot();
      phase = "ready";
    });
  }
  function setDelay(request) {
    if (!usable(request) || !validDelay(request.value)) return;
    const next = Math.round(request.value * 1000) / 1000;
    if (!Number.isFinite(next)) return;
    delete failedTargets.delay;
    try { applyDelay(next); }
    catch (error) { try { api.console.warn("Folder Profile: sub-delay " + String(error)); } catch (_) {} }
    const actual = delay();
    if (sameDelay(actual, next)) {
      const profile = read(active.folder);
      if (profile.subDelay !== next) {
        profile.subDelay = next;
        write(active.folder, profile, "delay-saved");
      }
    } else {
      failedTargets.delay = { target: next, actual };
      core.osd("Folder Profile: could not set subtitle delay");
    }
  }
  function forgetDelay(request) {
    if (!usable(request)) return;
    const profile = read(active.folder);
    if (Object.prototype.hasOwnProperty.call(profile, "subDelay")) {
      delete profile.subDelay;
      delete failedTargets.delay;
      write(active.folder, profile, "delay-forgotten");
    }
  }
  function remember() {
    if (!valid()) { core.osd("Folder Profile: no local file"); return; }
    const profile = read(active.folder);
    const list = tracks();
    let count = 0;
    let modified = false;
    for (const kind of Object.keys(kinds)) {
      const value = selection(list, kind, selected(kind));
      if (value) {
        if (JSON.stringify(profile[kind]) !== JSON.stringify(value)) { profile[kind] = value; modified = true; }
        count++;
      }
    }
    if (count) {
      failedTargets = {};
      if (modified) write(active.folder, profile, "tracks-saved");
      core.osd("Folder Profile: tracks remembered");
    } else core.osd("Folder Profile: no tracks to remember");
  }
  function forget() {
    if (!valid()) { core.osd("Folder Profile: no local file"); return; }
    failedTargets = {};
    const profile = read(active.folder);
    if (Object.keys(profile).some(key => key !== "version")) write(active.folder, { version: 1 }, "profile-forgotten");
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
    selectTrack: observed("select-track", selectTrack),
    setDelay: observed("set-delay", setDelay),
    forgetDelay: observed("forget-delay", forgetDelay),
    delayChanged: () => { if (failedTargets.delay && sameDelay(delay(), failedTargets.delay.target)) delete failedTargets.delay; notify("delay-changed"); },
    inspect
  };
}

module.exports = { createController };
