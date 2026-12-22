"use strict";

const DEBUG_KEY = "folder-profile.debug";
const MAX_EVENTS = 50;

function createSidebar(api, controller) {
  const { sidebar, preferences } = api;
  let ready = false;
  let debug = preferences.get(DEBUG_KEY) === true;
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
    if (ready) sidebar.postMessage("profile-state", {
      ...state, debugEnabled: debug, events: debug ? events.slice() : []
    });
  }

  function safePublish(reason) {
    try { if (ready || debug) publish(reason); } catch (error) {
      try { api.console.log("Folder Profile sidebar: " + String(error)); } catch (_) {}
    }
  }

  function initialize() {
    sidebar.onMessage("ready", () => { ready = true; safePublish("sidebar-ready"); });
    sidebar.onMessage("refresh", () => safePublish("refresh"));
    sidebar.onMessage("remember", () => controller.remember());
    sidebar.onMessage("apply", () => controller.restore());
    sidebar.onMessage("forget", () => controller.forget());
    sidebar.onMessage("debug", value => {
      debug = value === true;
      events = [];
      lastEvent = null;
      preferences.set(DEBUG_KEY, debug);
      preferences.sync();
      safePublish("debug-enabled");
    });
    sidebar.onMessage("clear-debug", () => {
      events = [];
      lastEvent = null;
      safePublish(null);
    });
    sidebar.loadFile("ui/index.html");
  }

  return {
    initialize,
    update: safePublish,
    show() { sidebar.show(); safePublish("sidebar-show"); }
  };
}

module.exports = { createSidebar };
