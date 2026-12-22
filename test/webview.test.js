"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

test("webview renders profile and sends user actions", () => {
  const elements = new Map(), handlers = new Map(), sent = [];
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, {
        dataset: {}, handlers: {}, addEventListener(name, fn) {this.handlers[name] = fn;}
      });
      return elements.get(id);
    }
  };
  const iina = {
    onMessage: (name, fn) => handlers.set(name, fn),
    postMessage: (name, value) => sent.push([name,value])
  };
  vm.runInNewContext(readFileSync("ui/main.js","utf8"), {document,iina});
  assert.equal(sent[0][0], "ready");
  handlers.get("profile-state")({
    folder: "/TV/Scrubs", phase:"ready", hasProfile:true, debugEnabled:true,
    fields:{
      audio:{saved:{mode:"track",title:"dub",language:"ru"},actual:{mode:"track",title:"Other",language:"ru"},status:"different"},
      sub:{saved:{mode:"off"},actual:{mode:"off"},status:"applied"}
    }, debug:{phase:"ready"},events:[{event:"restore"}]
  });
  assert.equal(elements.get("folder").textContent,"Scrubs");
  assert.equal(elements.get("audio-status").dataset.status,"different");
  assert.equal(elements.get("sub-actual").textContent,"Off");
  assert.equal(elements.get("apply").disabled,false);
  assert.equal(elements.get("debug-panel").hidden,false);
  assert.match(elements.get("events").textContent,/restore/);
  elements.get("apply").handlers.click();
  assert.equal(sent.at(-1)[0],"apply");
  elements.get("debug").handlers.change({target:{checked:false}});
  assert.deepEqual(sent.at(-1),["debug",false]);
  handlers.get("profile-state")({folder:null,phase:"idle",fields:{},debugEnabled:false});
  assert.equal(elements.get("remember").disabled,true);
  assert.equal(elements.get("debug-panel").hidden,true);
  assert.equal(elements.get("events").textContent,"");
});
