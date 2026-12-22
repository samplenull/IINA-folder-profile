# IINA Folder Profile

An independent native IINA JavaScript plugin to remember audio and primary subtitle preferences per local folder. Experimental version 0.3.3; designed against the IINA 1.5.x plugin API, not yet tested inside the macOS player.

## Install

In IINA 1.5.2, open Settings → Plugins → Get Plugins, choose installation from a GitHub repository and enter `samplenull/IINA-folder-profile` (or the full GitHub URL). Enable Folder Profile, then open a new player window. If a repository install is unavailable, clone the repo and link the checkout for development:

```sh
git clone https://github.com/samplenull/IINA-folder-profile.git
/Applications/IINA.app/Contents/MacOS/iina-plugin link IINA-folder-profile
```

Restart IINA after linking. Do not install two copies with the same identifier.

## Usage

* Open a local video and select the desired audio and primary subtitle tracks using IINA's usual controls.
* Changes made after the track inventory settles are remembered automatically, **only for the changed track type**.
* To save both current choices (including unchanged defaults), choose Plugin → Folder Profile → Remember current tracks for folder.
* Open another episode in the same folder: the plugin restores matching preferences. A separate folder has separate preferences.
* Use Apply folder profile now to retry, or Forget folder profile to clear that folder's preferences.
* Subtitle None is remembered if subtitle tracks exist. A file with no subtitles does not erase a saved preference.

The plugin compares language, title, forced/SDH flags and external/internal status, then codec/channel count to resolve ties. It does not require stable IDs between files. If metadata is ambiguous or a named track is missing, it leaves IINA's current selection alone. Audio delay, secondary subtitles, global subtitle visibility and audio filters are out of scope. Subtitle delay is optional per folder: use the sidebar controls to save it, Reset saves an explicit zero, and Forget delay removes only that preference without changing current playback. Existing profiles without a delay remain unchanged.

## Sidebar and diagnostics

Open Plugin → Folder Profile → Show folder profile (⌥⌘P) (or select the Folder Profile tab in the sidebar). The panel compares saved and current audio/subtitle choices, and shows whether the saved track matches, differs or cannot be selected unambiguously. Choose audio and subtitles directly from the Playing dropdowns; confirmed selections are saved per folder. Profile actions are contextual: Remember current when no tracks are saved yet, Apply profile when an available saved track or delay differs, and Forget profile when a saved profile exists. All actions remain in the Plugin menu. Successful changes or removals display a brief confirmation in the folder status; automatic restoration does not trigger a save notice.

Debug mode is off by default; enable it in the panel when diagnosing playback. It shows the current path, lifecycle phase, selected/target mpv IDs, available audio/subtitle track metadata, and the last 50 distinct consecutive event snapshots. Updates are driven by playback events; there is no periodic playback polling. The sidebar uses a bounded connection handshake and shows a retry button if the controller does not respond. The debug preference persists, but event history is in memory per player window and can be cleared. Turning debug off clears the history. Do not share private paths or media metadata without redacting them.

The sidebar does not introduce new playback settings or change the profile schema. Existing 0.1.0 folder profiles remain compatible.

## Implementation and privacy

Uses IINA's mpv, event, menu and preferences APIs. No external executables, network, or general file-system permissions. Only OSD permission is requested for menu feedback. Folder profiles are stored independently through IINA preferences. Paths are local absolute paths; different aliases/symlink paths are not merged.

The controller restores once per loaded file after a 250 ms quiet period, using string track IDs for IINA’s mpv setter, then waits 250 ms and verifies the actual selection. Failed writes are shown in the sidebar and logged; manual apply also reports failure via OSD. It never repeatedly reasserts the choice. It ignores selection changes during initial loading or inventory changes. IINA does not expose a reliable user-origin flag for arbitrary mpv property changes: automatic changes after settling can still look manual, and very fast manual changes can be missed. Use the explicit Remember command in those cases. Late sidecar subtitles are not forcibly selected; Apply folder profile now retries once they are available. Multi-window persistence and event timing require real IINA testing.

## Development

No npm dependencies or build step. Run `node --test` (Node 18+).

### Manual smoke checklist on macOS

1. In a folder with at least two episodes, choose non-default audio and subtitles; use Remember current tracks for folder.
2. Open the next file in the same window, then in a fresh window; verify both preferences.
3. Quit and relaunch IINA, open another episode; verify persistence.
4. Select None from the subtitle track menu; open the next file and verify it stays off.
5. Open a different folder, a file missing the preferred dub, and a stream; verify normal playback selection.
6. Change one track in a stable playing file and verify the new preference without replacing the other.
7. Open two windows and save different folders; ensure both survive restart.
8. Forget the folder profile and verify no forced selection on reopening.
9. Show the sidebar, verify saved/current values, activate debug and switch files; check selected and target IDs, then disable debug.
10. Verify that the sidebar follows newly loaded files and that normal playback works when the sidebar is closed.

If a matching track is not restored, use Apply folder profile now; report whether this succeeds and whether the tracks are embedded or external. Avoid sharing private media paths or files.
