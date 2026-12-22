"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const payload = state => ({encoded: encodeURIComponent(JSON.stringify(state))});

test("webview renders profile and sends user actions", () => {
  const elements = new Map(), handlers = new Map(), sent = [];
  const document = {
    createElement() {return {};},
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, {
        dataset: {}, handlers: {}, replaceChildren(...children) {this.children = children;}, addEventListener(name, fn) {this.handlers[name] = fn;}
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
    folder: "/TV/Scrubs", generation: 7, delay:{actual:0.2,saved:0.2}, phase:"ready", hasProfile:true, debugEnabled:true,
    fields:{
      audio:{saved:{mode:"track",title:"dub",language:"ru"},actual:{mode:"track",title:"Other",language:"ru"},status:"different", selectedId:"1", inventory:"tracks",options:[{id:"1",title:"Other"},{id:"2",title:"Dub"}]},
      sub:{saved:{mode:"off"},actual:{mode:"off"},status:"applied"}
    }, debug:{phase:"ready"},events:[{event:"restore"}]
  }));
  assert.equal(elements.get("folder").textContent,"Scrubs");
  assert.equal(elements.get("audio-status").dataset.status,"different");
  assert.equal(elements.get("sub-actual").children[0].textContent,"Off");
  assert.equal(elements.get("apply").disabled,false);
  assert.equal(elements.get("debug-panel").hidden,false);
  assert.match(elements.get("events").textContent,/restore/);
  elements.get("audio-actual").handlers.change({target:{value:"2"}});
  assert.equal(sent.at(-1)[0],"select-track");
  assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1)[1])), {generation:7,kind:"audio",id:"2",inventory:"tracks"});
  elements.get("delay-plus").handlers.click();
  assert.equal(sent.at(-1)[0],"set-delay");
  assert.ok(Math.abs(sent.at(-1)[1].value - 0.3) < 0.00001);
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


test("profile actions are visible only when relevant to the current state", () => {
  const elements = new Map(), handlers = new Map();
  const document = {createElement() {return {};}, getElementById(id) {
    if (!elements.has(id)) elements.set(id, {dataset:{}, replaceChildren(){}, addEventListener(){}});
    return elements.get(id);
  }};
  const iina = {onMessage(name, fn) {handlers.set(name, fn);}, postMessage() {}};
  vm.runInNewContext(readFileSync("ui/main.js", "utf8"), {document,iina,setTimeout:()=>1,clearTimeout(){}});
  const show = state => handlers.get("profile-state")(payload({folder:"/TV",phase:"ready",fields:{},...state}));
  const visible = () => ["remember","apply","forget"].filter(id => !elements.get(id).hidden);
  const actual = {mode:"track",title:"Dub"};
  show({hasProfile:false,fields:{audio:{actual,status:"not-saved"}}});
  assert.deepEqual(visible(),["remember"]);
  show({hasProfile:true,fields:{audio:{actual,saved:actual,status:"applied"}}});
  assert.deepEqual(visible(),["forget"]);
  show({hasProfile:true,fields:{audio:{actual,saved:actual,status:"different"}}});
  assert.deepEqual(visible(),["apply","forget"]);
  show({hasProfile:true,fields:{audio:{actual,saved:actual,status:"unavailable"}}});
  assert.deepEqual(visible(),["forget"]);
  show({hasProfile:true,delay:{saved:0.3,actual:0},fields:{audio:{actual,saved:actual,status:"applied"}}});
  assert.deepEqual(visible(),["apply","forget"]);
  assert.equal(elements.get("delay-forget").hidden,false);
  show({hasProfile:true,delay:{saved:0.3,actual:0.3},fields:{audio:{actual,status:"not-saved"}}});
  assert.deepEqual(visible(),["remember","forget"]);
  show({phase:"loading",hasProfile:true,fields:{audio:{actual,saved:actual,status:"different"}}});
  assert.equal(elements.get("audio-status").dataset.status,"loading");
  assert.deepEqual(visible(),[]);
  assert.equal(elements.get("profile-actions").hidden,true);
  show({folder:null,phase:"idle",hasProfile:false});
  assert.deepEqual(visible(),[]);
  assert.equal(elements.get("delay-forget").hidden,true);
});

test("save notice persists through routine state updates, expires and cancels on file change", () => {
  const elements = new Map(), handlers = new Map(), timers = new Map();
  let serial = 0;
  const document = {createElement(){return {};},getElementById(id){
    if (!elements.has(id)) elements.set(id,{dataset:{},replaceChildren(){},addEventListener(){}});
    return elements.get(id);
  }};
  const iina = {onMessage(name,fn){handlers.set(name,fn);},postMessage(){}};
  vm.runInNewContext(readFileSync("ui/main.js","utf8"),{document,iina,
    setTimeout(fn,ms){const id=++serial;timers.set(id,{fn,ms});return id;},
    clearTimeout(id){timers.delete(id);}
  });
  const show = state => handlers.get("profile-state")(payload({folder:"/TV",generation:1,phase:"ready",fields:{},hasProfile:true,...state}));
  show({notice:"Audio preference saved"});
  const status = elements.get("status");
  assert.equal(status.textContent,"✓ Audio preference saved");
  assert.equal(status.dataset.notice,"true");
  show({notice:null});
  assert.equal(status.textContent,"✓ Audio preference saved");
  show({notice:"Subtitle delay saved"});
  assert.equal(timers.size,1);
  const timer=timers.values().next().value;
  assert.equal(timer.ms,3000);
  assert.equal(status.textContent,"✓ Subtitle delay saved");
  timer.fn();
  assert.equal(status.textContent,"Folder profile saved");
  assert.equal(status.dataset.notice,"false");
  show({notice:"Subtitle preference saved"});
  show({generation:2,notice:null});
  assert.equal(status.textContent,"Folder profile saved");
  assert.equal(status.dataset.notice,"false");
});
