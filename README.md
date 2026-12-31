# Armori

A small Windows 11 app with two tabs: **YouTube Music** (the real site, with your own sign-in) and **Local Music** (your MP3, FLAC, WAV, M4A and OGG files). One bar at the bottom controls both, and only one of them plays at a time.

It has no telemetry, and keeps everything on this computer. It goes online by itself for two things: to ask GitHub if there is a newer version, and to look up lyrics while you have them open.

## Using it

- **The buttons at the top:** on the YouTube tab, **YouTube | Local**, **EQ** and **Pop out** sit in YouTube Music's own bar, next to its search box. On the Local tab they are in Armori's header. If YouTube ever changes its bar and there is no place for them, that header shows on the YouTube tab too.
- **YouTube Music:** sign in on the page with your Google account. The sign-in stays on this computer.
- **Local Music:** press **Add folder**. The `...` button on a song has "Play next" and your playlists. Removing a folder or playlist never deletes a file.
- **Playlists** can mix both kinds of songs. While a song plays, press the add button next to the volume and pick a playlist, or make a new one. Your playlists are on the Local tab. Of a YouTube song, Armori only keeps its name, artist, cover link and length. YouTube Music still plays it, so it needs the internet, and ads can come first.
- **EQ:** 10-band EQ, speed, reverb, presets, and Blend (0 to 12 seconds). Changes are heard right away and stay on for every new song. The ready-made **Slowed + Reverb** sound is in there too.
- **Pop out**: a small player that can stay on top of other windows. Drag its edges to make it bigger; it remembers its size. It has its own **EQ** and **Lyrics** buttons. The same kind of icon in it pops back in.
- **Full screen:** drag the small player to the screen you want, then press its full screen icon, press F11, or double-click the cover. Esc or F11 goes back. The next pop out fills that same screen again, unless it is unplugged.
- **Lyrics:** a file with the song's name and the ending `.lrc` next to the song comes first, then the words saved inside the song. If there are none, and for YouTube Music, Armori looks them up on lrclib.net, a free public site. For that it sends the title and artist of the song, and only while the lyrics are open. When the lyrics have times, the line being sung lights up, and a click on a line plays from there.
- **Save as MP3:** press the arrow in the bottom bar, or in the small player, paste a link and press **Save**. **Only save songs that are yours or that you have permission to download.** The MP3 (320K, with its cover when there is one) goes to the `Armori` folder in your Music, and shows up in Local Music by itself. Several links wait in a line. Links from YouTube Music work too: press the three dots of a song, then **Share**, and copy the link. Whole playlists do not work, and neither does anything that needs a sign-in or is copy-protected. The first time, Armori gets the tools for this (166 MB) from their official pages, unless Armori Hub already has them.
- **Updates:** while Armori is open, it looks for a new version every 10 minutes and downloads it in the background. Then **Update** shows up in the bottom bar. It only goes in when you press that, never by itself. The menu of the icon by the clock shows which version you have.
- **X** hides the window while the music goes on. Click the Armori icon by the clock to bring it back (Windows may keep it behind the `^`). To close the app, right-click that icon and choose **Quit**.
- Media keys and the Windows volume pop-up work for both tabs.
- **After a restart**, Play goes on with the last playlist you played, at its last song.
- **With [Xenith](https://github.com/okimzaron/xenith) on the same PC**, you can play, pause, skip, set the volume and the EQ, and pick a playlist from there. Xenith can also start Armori hidden. The two talk only inside this computer.

## What the effects do in each tab

| | Local Music | YouTube Music |
|---|---|---|
| EQ and reverb | Yes | Yes, see the note below |
| Speed, with or without the lower pitch | Yes | Yes |
| Blend | Two songs overlap | A song plays to its end and echoes over the start of the next one. Silence at the end is skipped |

YouTube Music never plays two songs at once, so it cannot truly overlap them. In a mixed playlist, a YouTube song and a local song do not overlap either. Ads are never blended.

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
| `src/audio/` | The sound: effects chain, Blend, and the two players. `fiveBands.ts` puts Xenith's five EQ sliders on our ten |
| `src/ytm/` | The script that runs inside the YouTube Music page. `tools.ts` is our buttons in its top bar |
| `src/lyrics/` | Reads lyrics, finds the current line, and the online lookup |
| `src/ui/`, `src/main.ts` | The screen, and what connects it to the players |
| `src-tauri/src/library.rs` | Finds songs, reads their tags, saves the library |
| `src-tauri/src/ytm.rs` | Checks everything that comes from the YouTube page |
| `src-tauri/src/downloads.rs` | Save as MP3: checks the link, runs yt-dlp, moves the finished song |
| `src-tauri/src/tools.rs` | Gets and checks yt-dlp, FFmpeg and Node, the first time they are needed |
| `src-tauri/src/process.rs` | Runs those programs, and ends them with the app |
| `src-tauri/src/xenith.rs`, `src/xenith.ts` | The link to Xenith: what it hears, and what it can ask for |
| `src-tauri/src/media_keys.rs` | Media keys and the Windows volume pop-up |
| `src-tauri/src/places.rs` | Size and place of the window, the small player and full screen |
| `src-tauri/src/updates.rs` | Finds, checks and installs new versions |
| `src-tauri/src/lib.rs` | The window, the tray, and the commands |
| `src-tauri/capabilities/` | What each page may call. The YouTube page may only report what is playing |

## Putting out a new version

1. Change the version: `npm.cmd version 0.5.0 --no-git-tag-version`. It lives in `package.json` only, and the app and the installers take it from there.
2. Commit and push to `main`.

GitHub does the rest (`.github/workflows/release.yml`): it runs the tests, builds both installers, signs them, and puts them in a new release. Open copies show **Update** within about 10 minutes. A push without a new version changes nothing for anybody.

Every update is signed with a private key, and Armori refuses a file with a wrong signature. The key is not in this repository. GitHub has it as the secret `TAURI_SIGNING_PRIVATE_KEY`. **Keep a copy of the key in a safe place:** without it, installed copies can never be updated again, and everybody would have to install by hand once more. Anybody who has it, together with access to the releases, can put software on every computer that has Armori.

Versions before 0.4.0 cannot update themselves.

## Your data

Your library, settings and sign-in are in `%LOCALAPPDATA%\local.ytmusicplayer.desktop`, and so are the tools for saving songs. The songs themselves are in `Music\Armori`.

## Made by others

Saving songs uses [yt-dlp](https://github.com/yt-dlp/yt-dlp), [FFmpeg](https://ffmpeg.org) and [Node.js](https://nodejs.org). They are not part of Armori or its installer: Armori downloads them from their official pages when you save your first song.

The packages inside Armori and their licenses are in [Rust-and-npm.txt](licenses/Rust-and-npm.txt). `node tools\make_notices.mjs` writes that file again after a change to the packages.

## License

[MIT](LICENSE)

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
node tools/check_downloads.mjs C:\temp\test-songs # Save as MP3, from a web server on this computer
node tools/check_lyrics.mjs                       # lyrics, with one public song on lrclib.net
node tools/check_lists.mjs C:\temp\test-songs     # playlists, queue, media keys
node tools/check_ytm.mjs                          # YouTube Music, with public songs
node tools/check_mix.mjs                          # a playlist with both kinds of songs
node tools/check_window.mjs                       # our buttons on YouTube, small player, full screen, sign-in page
node tools/check_hidden.mjs                       # a start without a window (see the top of the file)
node tools/check_fallback.mjs                     # a silent YouTube song (run this last)
```
