"use strict";

const aliases = {
  eng: "en", rus: "ru", ukr: "uk", jpn: "ja", kor: "ko",
  fra: "fr", fre: "fr", deu: "de", ger: "de", spa: "es",
  ita: "it", por: "pt", pol: "pl", zho: "zh", chi: "zh"
};

function text(value) {
  return typeof value === "string" ? value.trim().toLowerCase().replace(/\s+/g, " ") : "";
}

function language(value) {
  const raw = text(value).replace(/_/g, "-");
  if (raw === "und" || raw === "unknown") return "";
  const parts = raw.split("-");
  parts[0] = aliases[parts[0]] || parts[0];
  return parts.join("-");
}

function folderOf(path) {
  if (typeof path !== "string") return null;
  if (path.startsWith("file://")) {
    if (!path.startsWith("file:///")) return null;
    try { path = decodeURIComponent(path.slice(7)); } catch (_) { return null; }
  }
  if (!path.startsWith("/") || path.endsWith("/")) return null;
  return path.slice(0, path.lastIndexOf("/")) || "/";
}

function describe(track) {
  return {
    mode: "track",
    language: language(track.lang),
    title: text(track.title),
    forced: Boolean(track.forced),
    hearingImpaired: Boolean(track["hearing-impaired"]),
    external: Boolean(track.external),
    codec: text(track.codec),
    channels: Number(track["demux-channel-count"]) || 0
  };
}

function selection(tracks, type, id) {
  const available = tracks.filter(t => t.type === type);
  if (id === "no" || id === 0 || id === "0") {
    return available.length ? { mode: "off" } : null;
  }
  const track = available.find(t => String(t.id) === String(id));
  return track ? describe(track) : null;
}

function match(tracks, type, saved) {
  if (!saved) return null;
  if (saved.mode === "off") return "no";
  if (saved.mode !== "track") return null;

  let candidates = tracks.filter(track => {
    if (track.type !== type) return false;
    const actual = describe(track);
    return actual.forced === saved.forced &&
      actual.hearingImpaired === saved.hearingImpaired &&
      actual.external === saved.external &&
      (!saved.language || !actual.language || actual.language === saved.language);
  });
  // A title is stronger evidence than language alone (e.g. two English dubs).
  if (saved.title) {
    const exact = candidates.filter(t => describe(t).title === saved.title);
    if (exact.length) candidates = exact;
    else if (!saved.external) return null; // A different named dub is not equivalent.
    else candidates = candidates.filter(t => saved.language && describe(t).language === saved.language);
  } else if (saved.language) {
    candidates = candidates.filter(t => describe(t).language === saved.language);
  } else {
    // Without metadata, only an unambiguous unlabeled candidate is safe.
    candidates = candidates.filter(t => !describe(t).language && !describe(t).title);
  }
  if (candidates.length > 1 && saved.codec) {
    const exact = candidates.filter(t => describe(t).codec === saved.codec);
    if (exact.length) candidates = exact;
  }
  if (candidates.length > 1 && saved.channels) {
    const exact = candidates.filter(t => describe(t).channels === saved.channels);
    if (exact.length) candidates = exact;
  }
  return candidates.length === 1 ? candidates[0].id : null;
}

function fingerprint(tracks, type) {
  return JSON.stringify(tracks.filter(t => t.type === type)
    .map(t => [t.id, describe(t), t["external-filename"] || ""]));
}

module.exports = { folderOf, selection, match, fingerprint };
