"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const payload = state => ({encoded: encodeURIComponent(JSON.stringify(state))});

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
  vm.runInNewContext(readFileSync("ui/main.js","utf8"), {document,iina,setTimeout: () => 1,clearTimeout() {}});
  assert.equal(sent[0][0], "ready");
  assert.equal(JSON.stringify(sent[0][1]), "{}");
  handlers.get("profile-state")(payload({
    folder: "/TV/Scrubs", phase:"ready", hasProfile:true, debugEnabled:true,
    fields:{
      audio:{saved:{mode:"track",title:"dub",language:"ru"},actual:{mode:"track",title:"Other",language:"ru"},status:"different"},
      sub:{saved:{mode:"off"},actual:{mode:"off"},status:"applied"}
    }, debug:{phase:"ready"},events:[{event:"restore"}]
  }));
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
  handlers.get("profile-state")(payload({folder:null,phase:"idle",fields:{},debugEnabled:false}));
  assert.equal(elements.get("remember").disabled,true);
  assert.equal(elements.get("debug-panel").hidden,true);
  assert.equal(elements.get("events").textContent,"");
});

test("handshake times out, exposes local diagnostics and retries with explicit payload", () => {
  const elements = new Map(), sent = [], tasks = new Map();
  let next = 0;
  const document = {getElementById(id) {
    if (!elements.has(id)) elements.set(id, {dataset:{}, handlers:{}, addEventListener(n,f){this.handlers[n]=f;}});
    return elements.get(id);
  }};
  const iina = {onMessage() {}, postMessage(name, value) {
    assert.notEqual(value, undefined);
    sent.push(name);
  }};
  vm.runInNewContext(readFileSync("ui/main.js", "utf8"), {document,iina,
    setTimeout(fn) {const id=++next;tasks.set(id,fn);return id;}, clearTimeout(id) {tasks.delete(id);}
  });
  elements.get("debug").handlers.change({target:{checked:true}});
  assert.equal(elements.get("debug-panel").hidden,false);
  while (tasks.size) {const [id,fn]=tasks.entries().next().value;tasks.delete(id);fn();}
  assert.equal(sent.length,4);
  assert.match(elements.get("status").textContent,/No response/);
  assert.equal(elements.get("remember").disabled,true);
  elements.get("retry").handlers.click();
  assert.equal(sent.length,5);
});
