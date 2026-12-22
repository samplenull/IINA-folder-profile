"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");

function launch(loaded = false) {
  const menus = new Map(), listeners = new Map(), actions = [], shortcuts = new Map();
  const window = {loaded};
  const iina = {
    core: {window, osd: message => actions.push(message)},
    console: {error: message => actions.push(message)},
    event: {on: (name, fn) => listeners.set(name, fn)},
    menu: {item: (title, fn, options) => ({title, fn, options}), addItem: item => {menus.set(item.title, item.fn); shortcuts.set(item.title, item.options?.keyBinding);}}
  };
  const controller = {};
  const require = name => name.endsWith("controller.js") ? {createController: () => controller} :
    {createSidebar: () => ({
      initialize() {
        assert.equal(window.loaded, true);
        actions.push("initialize");
      },
      show() { actions.push("show"); }
    })};
  vm.runInNewContext(readFileSync("main.js", "utf8"), {iina, require, setTimeout, clearTimeout});
  return {menus, listeners, window, actions, shortcuts};
}

test("cold startup waits for native window and always registers Show menu", () => {
  const h = launch();
  assert.deepEqual(h.actions, []);
  assert.ok(h.menus.has("Show folder profile"));
  assert.equal(h.shortcuts.get("Show folder profile"), "Alt+Meta+p");
  h.window.loaded = true;
  h.listeners.get("iina.window-loaded")();
  h.menus.get("Show folder profile")();
  assert.deepEqual(h.actions, ["initialize", "show"]);
});

test("hot reload initializes immediately and only once", () => {
  const h = launch(true);
  h.listeners.get("iina.window-loaded")();
  h.menus.get("Show folder profile")();
  assert.deepEqual(h.actions, ["initialize", "show"]);
});
