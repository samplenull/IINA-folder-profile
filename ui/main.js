"use strict";

const byId = id => document.getElementById(id);
const send = (name, value) => iina.postMessage(name, value);
const labels = {
  "not-saved": "Not saved", applied: "Matches profile",
  unavailable: "Saved track unavailable or ambiguous", different: "Different from saved profile"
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

function render(state) {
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

iina.onMessage("profile-state", render);
for (const id of ["remember", "apply", "forget", "refresh"]) {
  byId(id).addEventListener("click", () => send(id));
}
byId("debug").addEventListener("change", event => send("debug", event.target.checked));
byId("clear").addEventListener("click", () => send("clear-debug"));
send("ready");
