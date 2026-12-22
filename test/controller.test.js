"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { folderOf, match, selection } = require("../src/tracks.js");
const { createController } = require("../src/controller.js");

const audio = (id, title, lang = "eng") => ({ id, type: "audio", title, lang });
const sub = (id, title, forced = false) => ({ id, type: "sub", title, lang: "eng", forced });

function harness({ reject = [] } = {}) {
  const memory = new Map();
  let serial = 0;
  const timers = new Map();
  const writes = [], warnings = [], osd = [], updates = [];
  let state = {};
  let list = [];
  let media = null;
  let subDelay = "0";
  const api = {
    mpv: {
      getString: key => key === "path" ? media : key === "sub-delay" ? subDelay : state[key],
      getNative: () => list,
      set: (key, id) => {
        writes.push([key, id]);
        // Model IINA's numeric bridge and a silently rejected setter.
        if (typeof id === "string" && !reject.includes(key)) { if (key === "sub-delay") subDelay = id; else state[key] = id; }
      }
    },
    preferences: { get: k => memory.get(k), set: (k, v) => memory.set(k, v), sync() {} },
    core: { osd: message => osd.push(message) },
    console: { warn: message => warnings.push(message) }
  };
  const c = createController(api, {
    setTimeout(fn) { timers.set(++serial, fn); return serial; },
    clearTimeout(id) { timers.delete(id); }
  }, reason => updates.push(reason));
  const flush = () => {
    while (timers.size) {
      const [id, fn] = timers.entries().next().value;
      timers.delete(id); fn();
    }
  };
  return { c, memory, writes, warnings, osd, updates, flush,
    open(path, tracks, aid, sid) {
      c.reset(); media = path; list = tracks; state = { aid: String(aid), sid: String(sid) }; c.loaded();
    },
    choose(kind, id) { state[kind === "audio" ? "aid" : "sid"] = String(id); c.changed(kind); },
    changeList(next) { list = next; c.trackListChanged(); },
    profile(folder) { return JSON.parse(memory.get("folder-profile.v1:" + folder) || "{}"); }
  };
}

test("only local folders, file URL decoded", () => {
  assert.equal(folderOf("/TV/Season 1/a.mkv"), "/TV/Season 1");
  assert.equal(folderOf("file:///TV/Season%201/a.mkv"), "/TV/Season 1");
  assert.equal(folderOf("https://server/a.mkv"), null);
  assert.equal(folderOf("file://remote/TV/a.mkv"), null);
  assert.equal(folderOf("relative.mkv"), null);
});
test("matches language aliases, title and changed IDs", () => {
  const target = selection([audio(1, "Studio One")], "audio", 1);
  assert.equal(match([audio(1, "Studio Two"), audio(3, "Studio One", "en")], "audio", target), 3);
  assert.equal(match([audio(1, "Studio Two")], "audio", target), null);
});
test("forced/full and ambiguity are never guessed", () => {
  const target = selection([sub(1, "English")], "sub", 1);
  assert.equal(match([sub(2, "English", true), sub(3, "English")], "sub", target), 3);
  assert.equal(match([sub(2, "English"), sub(3, "English")], "sub", target), null);
  assert.equal(match([sub(2, "English", true)], "sub", target), null);
});
test("restore after restart with changed IDs and subtitles off", () => {
  const h = harness();
  h.open("/TV/one.mkv", [audio(1, "A"), audio(2, "B"), sub(1, "Full")], 2, "no");
  h.flush(); h.c.remember();
  h.open("/TV/two.mkv", [audio(4, "B"), audio(1, "A"), sub(2, "Full")], 1, 2);
  h.flush();
  assert.deepEqual(h.writes, [["aid","4"],["sid","no"]]);
});
test("manual change saves only that preference and missing fallback cannot overwrite it", () => {
  const h = harness();
  h.open("/TV/one.mkv", [audio(1,"A"), audio(2,"B"), sub(1,"Full")], 1, 1);
  h.flush(); h.choose("audio", 2);
  assert.equal(h.profile("/TV").audio.title, "b");
  h.open("/TV/two.mkv", [audio(1,"A")], 1, "no"); h.flush();
  h.choose("audio", 1);
  assert.equal(h.profile("/TV").audio.title, "b");
  assert.equal(h.profile("/TV").sub, undefined);
});
test("new folder isolated, stale timer canceled, forget persisted", () => {
  const h = harness();
  h.open("/A/one.mkv", [audio(1,"A")], 1, "no"); h.flush(); h.c.remember();
  h.open("/A/two.mkv", [audio(2,"A")], "no", "no");
  h.open("/B/one.mkv", [audio(4,"B")], 4, "no"); h.flush();
  assert.deepEqual(h.writes, []);
  h.c.remember(); h.c.forget();
  assert.deepEqual(h.profile("/B"), {version:1});
  assert.equal(h.profile("/A").audio.title, "a");
});
test("late track inventory change is not recorded as a user preference", () => {
  const h = harness();
  h.open("/TV/one.mkv", [audio(1,"A"), sub(1,"Full")], 1, 1); h.flush(); h.c.remember();
  h.changeList([audio(1,"A"), sub(2,"Other")]);
  h.choose("sub", 2);
  // A property change following inventory change is ambiguous; must not overwrite.
  assert.equal(h.profile("/TV").sub.title, "full");
});

test("manual selection after inventory settles is saved", () => {
  const h = harness();
  h.open("/TV/one.mkv", [sub(1,"Full")], "no", 1); h.flush(); h.c.remember();
  h.changeList([sub(1,"Full"), sub(2,"Other")]); h.flush();
  h.choose("sub", 2);
  assert.equal(h.profile("/TV").sub.title, "other");
});

test("inspector distinguishes saved, applied, mismatched and missing tracks", () => {
  const h = harness();
  h.open("/TV/one.mkv", [audio(1,"A"), audio(2,"B"), sub(1,"Full")], 2, "no");
  h.flush(); h.c.remember();
  let state = h.c.inspect();
  assert.equal(state.fields.audio.status, "applied");
  assert.equal(state.fields.sub.status, "applied");
  assert.equal(state.fields.sub.actual.mode, "off");
  assert.equal(state.debug, undefined);
  assert.equal(state.fields.audio.actualId, undefined);
  h.open("/TV/two.mkv", [audio(9,"B"), audio(1,"A")], 1, "no");
  state = h.c.inspect(true);
  assert.equal(state.fields.audio.status, "different");
  assert.equal(state.fields.audio.targetId, 9);
  assert.equal(state.debug.path, "/TV/two.mkv");
  h.flush();
  assert.equal(h.c.inspect().fields.audio.status, "applied");
  h.open("/TV/three.mkv", [audio(1,"A")], 1, "no"); h.flush();
  assert.equal(h.c.inspect().fields.audio.status, "unavailable");
  h.c.reset();
  assert.equal(h.c.inspect().folder, null);
});


test("restores both numbered track IDs through the string setter", () => {
  const h = harness();
  h.open("/TV/six.mkv", [audio(2,"B"), sub(3,"SDH")], 2, 3);
  h.flush(); h.c.remember();
  h.open("/TV/five.mkv", [audio(1,"A"),audio(7,"B"),sub(1,"Full"),sub(9,"SDH")], 1, 1);
  h.flush();
  assert.deepEqual(h.writes, [["aid","7"],["sid","9"]]);
  assert.equal(h.c.inspect().fields.audio.status, "applied");
  assert.equal(h.c.inspect().fields.sub.status, "applied");
});

test("rejected track write is visible, logged, not retried and never rewrites preference", () => {
  const h = harness({reject:["aid"]});
  h.open("/TV/one.mkv", [audio(2,"B"), sub(3,"SDH")], 2, 3);
  h.flush(); h.c.remember();
  h.open("/TV/two.mkv", [audio(1,"A"),audio(7,"B"),sub(1,"Full"),sub(9,"SDH")], 1, 1);
  h.flush();
  assert.deepEqual(h.writes, [["aid","7"],["sid","9"]]);
  assert.equal(h.c.inspect().fields.audio.status, "apply-failed");
  assert.equal(h.c.inspect().fields.sub.status, "applied");
  assert.deepEqual(h.c.inspect(true).fields.audio.lastFailure, {target:"7",actual:"1",error:null});
  assert.equal(h.profile("/TV").audio.title,"b");
  assert.match(h.warnings[0], /aid expected 7, actual 1/);
  h.c.restore(); h.flush();
  assert.equal(h.writes.length,3);
  assert.match(h.osd.at(-1), /could not apply audio/);
  h.choose("audio",7);
  assert.equal(h.c.inspect().fields.audio.status,"applied");
});


test("direct track choice validates file generation and remembers only the selected field", () => {
  const h = harness();
  h.open("/TV/one.mkv",[audio(1,"A"),audio(2,"B"),sub(1,"Full")],1,1); h.flush();
  const initial = h.c.inspect();
  h.c.selectTrack({generation:initial.generation,kind:"audio",id:"2",inventory:initial.fields.audio.inventory});
  h.flush();
  assert.equal(h.profile("/TV").audio.title,"b");
  assert.equal(h.profile("/TV").sub,undefined);
  h.open("/TV/two.mkv",[audio(1,"A"),audio(2,"B"),sub(1,"Full")],2,1); h.flush();
  h.c.selectTrack({generation:initial.generation,kind:"audio",id:"1",inventory:initial.fields.audio.inventory});
  assert.equal(h.profile("/TV").audio.title,"b");
});

test("optional subtitle delay persists by folder, does not leak, and can be forgotten independently", () => {
  const h = harness();
  h.open("/TV/one.mkv",[sub(1,"Full")],"no",1); h.flush(); h.c.remember();
  assert.equal(h.profile("/TV").subDelay,undefined);
  h.c.setDelay({generation:h.c.inspect().generation,value:0.35});
  assert.equal(h.profile("/TV").subDelay,0.35);
  h.open("/Other/a.mkv",[sub(1,"Full")],"no",1); h.flush();
  assert.equal(h.c.inspect().delay.actual,0);
  assert.equal(h.profile("/Other").subDelay,undefined);
  h.open("/TV/two.mkv",[sub(1,"Full")],"no",1); h.flush();
  assert.equal(h.c.inspect().delay.actual,0.35);
  h.c.setDelay({generation:h.c.inspect().generation,value:0});
  assert.equal(h.profile("/TV").subDelay,0);
  h.c.forgetDelay({generation:h.c.inspect().generation});
  assert.equal(h.profile("/TV").subDelay,undefined);
  assert.equal(h.profile("/TV").sub.title,"full");
  h.c.setDelay({generation:h.c.inspect().generation,value:-0.4});
  h.c.forgetDelay({generation:h.c.inspect().generation});
  h.open("/TV/three.mkv",[sub(1,"Full")],"no",1); h.flush();
  assert.equal(h.c.inspect().delay.actual,0);
});

test("save events reflect actual preference mutations, not restoration or unchanged values", () => {
  const h = harness();
  h.open("/TV/a.mkv",[audio(1,"A"),audio(2,"B"),sub(1,"Full"),sub(2,"SDH")],1,1);
  h.flush(); h.choose("audio",2); h.choose("sub",2);
  assert.ok(h.updates.includes("audio-saved"));
  assert.ok(h.updates.includes("sub-saved"));
  const gen = h.c.inspect().generation;
  h.c.setDelay({generation:gen,value:0.2});
  h.c.setDelay({generation:gen,value:0.2});
  assert.equal(h.updates.filter(x=>x==="delay-saved").length,1);
  h.updates.length=0;
  h.open("/TV/b.mkv",[audio(1,"A"),audio(7,"B"),sub(1,"Full"),sub(8,"SDH")],1,1);
  h.flush();
  assert.equal(h.updates.some(x=>x.endsWith("-saved")),false);
  h.c.remember();
  assert.equal(h.updates.some(x=>x.endsWith("-saved")),false);
  h.c.forgetDelay({generation:h.c.inspect().generation});
  assert.ok(h.updates.includes("delay-forgotten"));
});
