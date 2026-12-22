"use strict";

const { createController } = require("./src/controller.js");
const controller = createController(iina, { setTimeout, clearTimeout });

iina.event.on("mpv.start-file", controller.reset);
iina.event.on("mpv.end-file", controller.reset);
iina.event.on("iina.file-loaded", controller.loaded);
iina.event.on("mpv.track-list.changed", controller.trackListChanged);
iina.event.on("mpv.aid.changed", () => controller.changed("audio"));
iina.event.on("mpv.sid.changed", () => controller.changed("sub"));

iina.menu.addItem(iina.menu.item("Remember current tracks for folder", controller.remember));
iina.menu.addItem(iina.menu.item("Apply folder profile now", controller.restore));
iina.menu.addItem(iina.menu.item("Forget folder profile", controller.forget));
