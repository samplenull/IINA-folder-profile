"use strict";

const DEBUG_KEY = "folder-profile.debug";
const MAX_EVENTS = 50;
const NOTICES = {
  "audio-saved": "Audio preference saved",
  "sub-saved": "Subtitle preference saved",
  "delay-saved": "Subtitle delay saved",
  "delay-forgotten": "Subtitle delay forgotten",
  "tracks-saved": "Track preferences saved",
  "profile-forgotten": "Folder profile forgotten"
};

function createSidebar(api, controller) {
  const { sidebar, preferences } = api;
  let ready = false;
  let debug = false;
  try { debug = preferences.get(DEBUG_KEY) === true; }
  catch (error) { api.console.error("Folder Profile debug preference: " + String(error)); }
  let events = [];
  let lastEvent = null;

  function publish(reason = null) {
    const state = controller.inspect(debug);
    if (debug && reason) {
      const entry = {
        time: new Date().toISOString(),
        event: reason,
        phase: state.phase,
        audio: state.fields.audio ? state.fields.audio.actualId : null,
        audioTarget: state.fields.audio ? state.fields.audio.targetId : null,
        subtitle: state.fields.sub ? state.fields.sub.actualId : null,
        subtitleTarget: state.fields.sub ? state.fields.sub.targetId : null
      };
      // Coalesce identical consecutive notifications. Never grow without bound.
      const signature = JSON.stringify({ ...entry, time: null });
      if (signature !== lastEvent) {
        events.push(entry);
        if (events.length > MAX_EVENTS) events.shift();
        lastEvent = signature;
      }
    }
    if (ready) send("profile-state", {
      ...state, debugEnabled: debug, events: debug ? events.slice() : [],
      notice: state.folder ? NOTICES[reason] || null : null
    });
  }

  function send(name, data) {
    // IINA embeds serialized objects in a JavaScript template literal.
    // Encode paths and track titles so backticks and interpolation stay inert.
    sidebar.postMessage(name, { encoded: encodeURIComponent(JSON.stringify(data)) });
  }

  function safePublish(reason) {
    try { if (ready || debug) publish(reason); } catch (error) {
      try { api.console.error("Folder Profile sidebar publish: " + String(error)); } catch (_) {}
      try { if (ready) send("profile-error", { message: String(error) }); } catch (_) {}
    }
  }

  function initialize() {
    // IINA clears native message listeners during loadFile.
    sidebar.loadFile("ui/index.html");
    sidebar.onMessage("ready", () => { ready = true; safePublish("sidebar-ready"); });
    sidebar.onMessage("refresh", () => safePublish("refresh"));
    sidebar.onMessage("remember", () => controller.remember());
    sidebar.onMessage("apply", () => controller.restore());
    sidebar.onMessage("forget", () => controller.forget());
    sidebar.onMessage("select-track", request => controller.selectTrack(request));
    sidebar.onMessage("set-delay", request => controller.setDelay(request));
    sidebar.onMessage("forget-delay", request => controller.forgetDelay(request));
    sidebar.onMessage("debug", value => {
      debug = value === true;
      events = [];
      lastEvent = null;
      try {
        preferences.set(DEBUG_KEY, debug);
        preferences.sync();
      } catch (error) { api.console.error("Folder Profile debug preference: " + String(error)); }
      safePublish("debug-enabled");
    });
    sidebar.onMessage("clear-debug", () => {
      events = [];
      lastEvent = null;
      safePublish(null);
    });
  }

  return {
    initialize,
    update: safePublish,
    show() { sidebar.show(); safePublish("sidebar-show"); }
  };
}

module.exports = { createSidebar };
