"use strict";

const { createController } = require("./src/controller.js");
const { createSidebar } = require("./src/sidebar.js");
let panel = null;
const controller = createController(iina, { setTimeout, clearTimeout },
  reason => { if (panel) panel.update(reason); });

iina.event.on("mpv.start-file", controller.reset);
iina.event.on("mpv.end-file", controller.reset);
iina.event.on("iina.file-loaded", controller.loaded);
iina.event.on("mpv.track-list.changed", controller.trackListChanged);
iina.event.on("mpv.aid.changed", () => controller.changed("audio"));
iina.event.on("mpv.sid.changed", () => controller.changed("sub"));
iina.event.on("mpv.sub-delay.changed", controller.delayChanged);

iina.menu.addItem(iina.menu.item("Remember current tracks for folder", controller.remember));
iina.menu.addItem(iina.menu.item("Apply folder profile now", controller.restore));
iina.menu.addItem(iina.menu.item("Forget folder profile", controller.forget));

// IINA 1.5.x rejects sidebar.loadFile before the native window is loaded.
function initializePanel() {
  if (panel) return true;
  try {
    if (!iina.core.window.loaded) return false;
    const candidate = createSidebar(iina, controller);
    candidate.initialize();
    panel = candidate;
    return true;
  } catch (error) {
    iina.console.error("Folder Profile sidebar initialization: " + String(error));
    return false;
  }
}

iina.event.on("iina.window-loaded", initializePanel);
iina.menu.addItem(iina.menu.item("Show folder profile", () => {
  try {
    if (initializePanel()) panel.show();
    else iina.core.osd("Folder Profile: sidebar unavailable — see Log Viewer");
  } catch (error) {
    iina.console.error("Folder Profile sidebar show: " + String(error));
    iina.core.osd("Folder Profile: sidebar unavailable — see Log Viewer");
  }
}, { keyBinding: "Alt+Meta+p" }));
// Reload All Plugins can run after the window-loaded event has already fired.
initializePanel();
