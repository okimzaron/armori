# Armori

A small Windows 11 app with two tabs: **YouTube Music** (the real site, with your own sign-in) and **Local Music** (your MP3, FLAC, WAV, M4A and OGG files). One bar at the bottom controls both, and only one of them plays at a time.

It has no telemetry, does not download or save YouTube music, and keeps everything on this computer. The one exception is the online lyrics lookup, which is off until you turn it on.

## Using it

- **YouTube Music:** sign in on the page with your Google account. The sign-in stays on this computer.
- **Local Music:** press **Add folder**. The `...` button on a song has "Play next" and your playlists. Removing a folder or playlist never deletes a file.
- **EQ:** 10-band EQ, speed, reverb, presets, and Blend (0 to 12 seconds). Changes are heard right away and stay on for every new song. The ready-made **Slowed + Reverb** sound is in there too.
- **Pop out** (the icon at the top right): a small player that can stay on top of other windows. Drag its edges to make it bigger; it remembers its size. It has its own **EQ** and **Lyrics** buttons. The same kind of icon in it pops back in.
- **Full screen:** drag the small player to the screen you want, then press its full screen icon, press F11, or double-click the cover. Esc or F11 goes back. The next pop out fills that same screen again, unless it is unplugged.
- **Lyrics:** a file with the song's name and the ending `.lrc` next to the song comes first, then the words saved inside the song. If there are none, and for YouTube Music, press **Look up lyrics online**. From then on Armori sends the title and artist of each song you open lyrics for to lrclib.net, a free public site. **Turn off** under the lyrics stops that. When the lyrics have times, the line being sung lights up, and a click on a line plays from there.
- **X** hides the window while the music goes on. Click the Armori icon by the clock to bring it back (Windows may keep it behind the `^`). To close the app, right-click that icon and choose **Quit**.
- Media keys and the Windows volume pop-up work for both tabs.

## What the effects do in each tab

| | Local Music | YouTube Music |
|---|---|---|
| EQ and reverb | Yes | Yes, see the note below |
| Speed, with or without the lower pitch | Yes | Yes |
| Blend | Two songs overlap | A song plays to its end and echoes over the start of the next one. Silence at the end is skipped |

YouTube Music never plays two songs at once, so it cannot truly overlap them. Ads are never blended.

**When YouTube blocks the effects:** EQ and reverb only work while YouTube lets the browser process the sound. If a song comes through silent, the app reloads the page, plays that song again without EQ and reverb, and says so in the EQ panel. Speed keeps working. EQ, reverb and Blend are tried again the next time you start the app.

## Building it

You need Node.js 22.18 or newer, Rust, and the Visual Studio C++ Build Tools. Use `npm.cmd` in PowerShell.

```powershell
npm.cmd install
npm.cmd run tauri dev      # run it while working on the code
npm.cmd run tauri build    # make the app and its installer
```

The results are in `src-tauri\target\release\`: `armori.exe`, and the installer in `bundle\nsis\`.

For a native ARM64 version, add the Visual Studio component "MSVC C++ ARM64 build tools", then run `rustup target add aarch64-pc-windows-msvc` and `npm.cmd run tauri build -- --target aarch64-pc-windows-msvc`. Its results are in `src-tauri\target\aarch64-pc-windows-msvc\release\`. Snapdragon laptops should use this one, and most other PCs the x64 one.

## Where things are

| Path | What it does |
|---|---|
| `src/audio/` | The sound: effects chain, Blend, and the two players |
| `src/ytm/` | The script that runs inside the YouTube Music page |
| `src/lyrics/` | Reads lyrics, finds the current line, and the online lookup |
| `src/ui/`, `src/main.ts` | The screen, and what connects it to the players |
| `src-tauri/src/library.rs` | Finds songs, reads their tags, saves the library |
| `src-tauri/src/ytm.rs` | Checks everything that comes from the YouTube page |
| `src-tauri/src/media_keys.rs` | Media keys and the Windows volume pop-up |
| `src-tauri/src/places.rs` | Size and place of the window, the small player and full screen |
| `src-tauri/src/lib.rs` | The window, the tray, and the commands |
| `src-tauri/capabilities/` | What each page may call. The YouTube page may only report what is playing |

Your library, settings and sign-in are in `%LOCALAPPDATA%\local.ytmusicplayer.desktop`.

## Testing

```powershell
npm.cmd test                                      # sound and queue rules
npm.cmd run bridge; cd src-tauri; cargo test      # library, page checks, song access
```

The `tools/check_*.mjs` scripts test the running app by listening to its real output. They change its settings and library, so use a separate data folder (that also lets the test copy run next to the app you use), and start the app from the same PowerShell window:

```powershell
node tools/make_test_songs.mjs C:\temp\test-songs
$env:YTM_PLAYER_DATA_DIR = "C:\temp\player-test"
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=9333 --mute-audio"
Start-Process src-tauri\target\release\armori.exe

node tools/check_local.mjs C:\temp\test-songs     # effects and Blend
node tools/check_lyrics.mjs                       # lyrics, with one public song on lrclib.net
node tools/check_lists.mjs C:\temp\test-songs     # playlists, queue, media keys
node tools/check_ytm.mjs                          # YouTube Music, with public songs
node tools/check_window.mjs                       # small player, full screen, sign-in page
node tools/check_fallback.mjs                     # a silent YouTube song (run this last)
```
