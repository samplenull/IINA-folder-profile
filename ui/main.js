"use strict";

const byId = id => document.getElementById(id);
let connected = false;
let debugRequested = null;
let retryTimer = null;
let attempts = 0;
let currentState = null;
let noticeTimer = null;
let noticeGeneration = null;
let baseStatus = "";
const NOTICE_MS = 3000;

function clearNotice() {
  if (noticeTimer !== null) clearTimeout(noticeTimer);
  noticeTimer = null;
  noticeGeneration = null;
  byId("status").dataset.notice = "false";
}

function updateStatus(state, local) {
  const status = byId("status");
  baseStatus = !local ? "Open a local video to view its profile." :
    state.phase !== "ready" ? "Loading track information…" :
    state.hasProfile ? "Folder profile saved" : "Choose tracks or remember current selection.";
  if (!local || noticeGeneration !== state.generation) clearNotice();
  if (local && state.notice) {
    clearNotice();
    noticeGeneration = state.generation;
    status.textContent = "✓ " + state.notice;
    // Restart only for a new explicit save, not on subsequent playback events.
    void status.offsetWidth;
    status.dataset.notice = "true";
    noticeTimer = setTimeout(() => {
      clearNotice();
      status.textContent = baseStatus;
    }, NOTICE_MS);
  } else if (noticeTimer === null) {
    status.textContent = baseStatus;
  }
}
const controlIds = ["audio-actual", "sub-actual", "sub-delay", "delay-minus", "delay-plus", "delay-reset", "delay-forget"];
const decode = data => JSON.parse(decodeURIComponent(data.encoded));

function disconnected(message) {
  connected = false;
  clearNotice();
  byId("folder").textContent = "Not connected";
  byId("status").textContent = message;
  byId("retry").hidden = false;
  for (const id of controlIds) byId(id).disabled = true;
  renderActions(null, false);
  byId("delay-forget").hidden = true;
  byId("state").textContent = message;
}

function send(name, value = {}) {
  try {
    iina.postMessage(name, value);
    return true;
  } catch (error) {
    disconnected("Message failed: " + String(error));
    return false;
  }
}

function connect() {
  if (connected) return;
  if (attempts >= 4) {
    disconnected("No response from the Folder Profile controller. Retry or reopen the player.");
    return;
  }
  attempts++;
  if (send("ready")) retryTimer = setTimeout(connect, 750);
}

function retry() {
  if (retryTimer !== null) clearTimeout(retryTimer);
  connected = false;
  clearNotice();
  attempts = 0;
  byId("status").textContent = "Waiting for the Folder Profile controller.";
  connect();
}
const labels = {
  "not-saved": "Not saved", applied: "Matches profile",
  unavailable: "Saved track unavailable or ambiguous", different: "Different from saved profile",
  "apply-failed": "Could not apply saved track"
};

function label(track, fallback) {
  if (!track) return fallback;
  if (track.mode === "off") return "Off";
  const parts = [track.title || track.language || "Untitled track"];
  if (track.title && track.language) parts.push(track.language);
  if (track.forced) parts.push("Forced");
  if (track.hearingImpaired) parts.push("SDH");
  if (track.external) parts.push("External");
  return parts.join(" · ");
}

function renderOptions(kind, field, ready) {
  const control = byId(kind + "-actual");
  const options = field.options || [];
  const actualId = field.selectedId || "";
  const names = options.map(option => label(option, "Untitled track"));
  const choices = options.map((option, index) => ({
    value: option.id, title: names.filter(name => name === names[index]).length > 1 ?
      names[index] + " (#" + option.id + ")" : names[index]
  }));
  if (!choices.some(option => option.value === actualId)) {
    choices.unshift({value: actualId, title: label(field.actual, "—")});
  }
  const signature = JSON.stringify(choices);
  if (control.dataset.options !== signature) {
    control.replaceChildren(...choices.map(choice => {
      const option = document.createElement("option");
      option.value = choice.value;
      option.textContent = choice.title;
      return option;
    }));
    control.dataset.options = signature;
  }
  if (control.value !== actualId) control.value = actualId;
  control.disabled = !ready || !options.length;
}

function renderActions(state, ready) {
  const fields = Object.values(state?.fields || {});
  const d = state?.delay || {};
  const tracksSaved = fields.some(field => Boolean(field.saved));
  const canRemember = ready && !tracksSaved && fields.some(field => Boolean(field.actual));
  const mismatch = fields.some(field => field.status === "different" || field.status === "apply-failed");
  const delayMismatch = d.saved != null && (d.failed ||
    (typeof d.actual === "number" && Math.abs(d.actual - d.saved) >= 0.0005));
  const canApply = ready && state.hasProfile && (mismatch || delayMismatch);
  const canForget = ready && state.hasProfile;
  for (const [id, visible] of Object.entries({remember: canRemember, apply: canApply, forget: canForget})) {
    byId(id).hidden = !visible;
    byId(id).disabled = !visible;
  }
  byId("profile-actions").hidden = !(canRemember || canApply || canForget);
}

function render(payload) {
  let state;
  try { state = decode(payload); }
  catch (error) { disconnected("Invalid controller response: " + String(error)); return; }
  connected = true;
  if (retryTimer !== null) clearTimeout(retryTimer);
  byId("retry").hidden = true;
  if (debugRequested !== null) {
    const requested = debugRequested;
    debugRequested = null;
    if (requested !== state.debugEnabled) { send("debug", requested); return; }
  }
  currentState = state;
  const local = typeof state.folder === "string";
  const ready = local && state.phase === "ready";
  byId("folder").textContent = local ? state.folder.split("/").filter(Boolean).pop() || "/" : "No local file";
  byId("folder").title = local ? state.folder : "";
  updateStatus(state, local);
  for (const kind of ["audio", "sub"]) {
    const field = state.fields[kind] || {};
    byId(kind + "-saved").textContent = label(field.saved, "Not saved");
    renderOptions(kind, field, ready);
    const badge = byId(kind + "-status");
    badge.textContent = local && !ready ? "Loading…" : labels[field.status] || "";
    badge.dataset.status = local && !ready ? "loading" : field.status || "";
  }
  const d = state.delay || {};
  const delayAvailable = ready && typeof d.actual === "number";
  const delayInput = byId("sub-delay");
  if (document.activeElement !== delayInput || !delayAvailable) delayInput.value = d.actual ?? "";
  for (const id of ["sub-delay", "delay-minus", "delay-plus", "delay-reset"]) byId(id).disabled = !delayAvailable;
  byId("delay-forget").disabled = !ready || d.saved == null;
  byId("delay-forget").hidden = !ready || d.saved == null;
  byId("delay-status").textContent = d.failed ? "Could not apply delay" : d.saved == null ? "Not saved for folder" :
    "Saved: " + d.saved + " s" + (Math.abs(d.actual - d.saved) >= 0.0005 ? " (different)" : "");
  renderActions(state, ready);
  byId("debug").checked = state.debugEnabled === true;
  byId("debug-panel").hidden = !state.debugEnabled;
  byId("state").textContent = state.debugEnabled ? JSON.stringify({
    ...state.debug, audio: state.fields.audio, subtitles: state.fields.sub
  }, null, 2) : "";
  byId("events").textContent = state.debugEnabled ? (state.events || []).slice().reverse()
    .map(event => JSON.stringify(event)).join("\n") || "No events recorded." : "";
}

for (const kind of ["audio", "sub"]) {
  byId(kind + "-actual").addEventListener("change", event => {
    if (currentState && currentState.phase === "ready") {
      send("select-track", { generation: currentState.generation, kind, id: event.target.value,
        inventory: currentState.fields[kind].inventory });
      byId(kind + "-actual").disabled = true;
    }
  });
}
function changeDelay(value) {
  if (!currentState || currentState.phase !== "ready" || !Number.isFinite(value)) return;
  send("set-delay", {generation: currentState.generation, value});
}
byId("sub-delay").addEventListener("change", event => {
  if (event.target.value.trim() !== "") changeDelay(Number(event.target.value));
});
byId("delay-minus").addEventListener("click", () => changeDelay(currentState.delay.actual - 0.1));
byId("delay-plus").addEventListener("click", () => changeDelay(currentState.delay.actual + 0.1));
byId("delay-reset").addEventListener("click", () => changeDelay(0));
byId("delay-forget").addEventListener("click", () => send("forget-delay", {generation: currentState.generation}));

for (const id of ["remember", "apply", "forget", "refresh"]) {
  byId(id).addEventListener("click", () => id === "refresh" && !connected ? retry() : send(id));
}
byId("debug").addEventListener("change", event => {
  const enabled = event.target.checked;
  byId("debug-panel").hidden = !enabled;
  if (!connected) {
    debugRequested = enabled;
    byId("state").textContent = byId("status").textContent;
  } else send("debug", enabled);
});
byId("clear").addEventListener("click", () => send("clear-debug"));
byId("retry").addEventListener("click", retry);
try {
  iina.onMessage("profile-state", render);
  iina.onMessage("profile-error", payload => {
    try { disconnected("Controller error: " + decode(payload).message); }
    catch (error) { disconnected("Invalid error response: " + String(error)); }
  });
  connect();
} catch (error) {
  disconnected("IINA bridge unavailable: " + String(error));
}
