"use strict";

const byId = id => document.getElementById(id);
let connected = false;
let debugRequested = null;
let retryTimer = null;
let attempts = 0;
const decode = data => JSON.parse(decodeURIComponent(data.encoded));

function disconnected(message) {
  connected = false;
  byId("folder").textContent = "Not connected";
  byId("status").textContent = message;
  byId("retry").hidden = false;
  for (const id of ["remember", "apply", "forget"]) byId(id).disabled = true;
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
  const local = typeof state.folder === "string";
  byId("folder").textContent = local ? state.folder.split("/").filter(Boolean).pop() || "/" : "No local file";
  byId("folder").title = local ? state.folder : "";
  byId("status").textContent = !local ? "Open a local video to view its profile." :
    state.phase !== "ready" ? "Loading track information…" :
    state.hasProfile ? "Folder profile saved" : "Choose tracks or remember current selection.";
  for (const kind of ["audio", "sub"]) {
    const field = state.fields[kind] || {};
    byId(kind + "-saved").textContent = label(field.saved, "Not saved");
    byId(kind + "-actual").textContent = label(field.actual, local ? "No selected track" : "—");
    const badge = byId(kind + "-status");
    badge.textContent = labels[field.status] || "";
    badge.dataset.status = field.status || "";
  }
  const ready = local && state.phase === "ready";
  byId("remember").disabled = !ready;
  byId("apply").disabled = !(ready && state.hasProfile);
  byId("forget").disabled = !(ready && state.hasProfile);
  byId("debug").checked = state.debugEnabled === true;
  byId("debug-panel").hidden = !state.debugEnabled;
  byId("state").textContent = state.debugEnabled ? JSON.stringify({
    ...state.debug, audio: state.fields.audio, subtitles: state.fields.sub
  }, null, 2) : "";
  byId("events").textContent = state.debugEnabled ? (state.events || []).slice().reverse()
    .map(event => JSON.stringify(event)).join("\n") || "No events recorded." : "";
}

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
