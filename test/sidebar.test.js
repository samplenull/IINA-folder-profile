"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createSidebar } = require("../src/sidebar.js");

function harness() {
  const callbacks = new Map(), messages = [], prefs = new Map(), actions = [];
  const api = {
    sidebar: {
      onMessage: (name, callback) => callbacks.set(name, callback),
      postMessage: (name, data) => messages.push({name, data}),
      loadFile: path => { callbacks.clear(); actions.push(path); },
      show: () => actions.push("show")
    },
    preferences: {get: k => prefs.get(k), set: (k,v) => prefs.set(k,v), sync() {}},
    console: {error() {}}
  };
  let phase = "ready";
  const controller = {
    inspect(debug) {
      const state = {phase, folder: "/TV", fields: { audio: {status:"applied", ...(debug ? {actualId:"1",targetId:1} : {})} }};
      if (debug) state.debug = {path:"/TV/test.mkv"};
      return state;
    },
    remember: () => actions.push("remember"),
    restore: () => actions.push("apply"),
    forget: () => actions.push("forget")
  };
  const panel = createSidebar(api,controller);
  panel.initialize();
  return {panel, actions, messages, prefs,
    send: (name,data) => callbacks.get(name)(data),
    latest: () => JSON.parse(decodeURIComponent(messages.at(-1).data.encoded)),
    setPhase: value => {phase=value;}
  };
}

test("sidebar waits for ready, sends state and forwards explicit actions", () => {
  const h = harness();
  h.panel.update("file-loaded");
  assert.equal(h.messages.length, 0);
  h.send("ready");
  assert.equal(h.latest().folder, "/TV");
  assert.equal(h.latest().debugEnabled, false);
  assert.equal(h.latest().debug, undefined);
  h.send("remember"); h.send("apply"); h.send("forget");
  assert.deepEqual(h.actions, ["ui/index.html","remember","apply","forget"]);
});
test("debug is opt-in, bounded, clearable and persists setting", () => {
  const h = harness();
  h.send("ready"); h.send("debug", true);
  assert.equal(h.prefs.get("folder-profile.debug"), true);
  assert.equal(h.latest().debug.path, "/TV/test.mkv");
  for (let i=0; i<80; i++) h.panel.update("event-" + i);
  assert.equal(h.latest().events.length, 50);
  h.send("clear-debug");
  assert.deepEqual(h.latest().events, []);
  h.send("debug", false);
  assert.equal(h.prefs.get("folder-profile.debug"), false);
  assert.equal(h.latest().debug, undefined);
  assert.deepEqual(h.latest().events, []);
});
test("event-driven refresh reflects asynchronous phase", () => {
  const h = harness();
  h.send("ready");
  h.setPhase("loading"); h.panel.update("file-loaded");
  assert.equal(h.latest().phase, "loading");
  h.setPhase("ready"); h.panel.update("settle");
  assert.equal(h.latest().phase, "ready");
});

test("sidebar sends a notice even without debug, only for completed mutations", () => {
  const h = harness();
  h.send("ready");
  h.panel.update("audio-saved");
  assert.equal(h.latest().notice,"Audio preference saved");
  assert.equal(h.latest().debugEnabled,false);
  h.panel.update("settle");
  assert.equal(h.latest().notice,null);
  h.panel.update("restore");
  assert.equal(h.latest().notice,null);
  h.panel.update("delay-forgotten");
  assert.equal(h.latest().notice,"Subtitle delay forgotten");
});
