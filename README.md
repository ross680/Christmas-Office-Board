# 3R Christmas Office TV

Static GitHub Pages slideshow for the office TV. Twenty-four silent 15-second clips play in order, each through to the end, then the loop starts over.

The TV opens <https://ross680.github.io/Christmas-Office-Board/>.

It follows the same full-screen board as the [Motivational Board](https://github.com/ross680/Motivational-Board) and the [Halloween Board](https://github.com/ross680/Halloween-Board): one stage, a thin progress bar, hover controls, and a screen wake lock. The player uses that same shape: one picture at a time and one clock, not an animation loop. Clips live in `assets/clips/`. A matching still in `assets/posters/` is used only when that clip cannot be shown.

## Publish on GitHub Pages

The page is a normal static site. It does not call the GitHub API.

1. Push this folder to `main`.
2. In GitHub: **Settings → Pages**.
3. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
4. Branch: **main**. Folder: **/** (root).
5. Open <https://ross680.github.io/Christmas-Office-Board/> on the TV browser.

Pages can take a minute after the push. The TV may keep the previous `index.html` for about 10 minutes. After the current clip, the board asks for `index.html` again (every 4 hours by default). It loads the new page only when that file answers. If the request fails, the clips keep playing and the refresh is tried again later. A clip that fails does not reload the page.

`.nojekyll` is in the repo so Pages serves the files as they are.

## Controls

Right arrow or Space: next · Left arrow: previous · P: pause · M: sound on/off · F: fullscreen

Clips start muted so Chrome and TV browsers allow autoplay. M, or the sound button, turns sound on. The clips in this set are silent.

Hover the picture to see the controls and the clip count (`3 / 24`). The pointer hides again after a few seconds still. The countdown sits in the top-right corner, clear of the titles on the left of each clip. It ticks days, hours, minutes, and seconds until 12:00 AM Christmas morning, America/New_York, no matter what timezone the TV is set to. On December 25 it reads Merry Christmas from the 3R family. After that day it counts down to the next Christmas. A light snowfall sits over the picture. The snow is a CSS animation, so it does not run a script on every frame.

## URL options

- `?reload=4` is the default. A one-minute timer, scheduled again each time it fires, notices when 4 hours are up. It does not use one multi-hour timeout. The refresh waits while the TV is offline. When the network is up, the page fetches `index.html` and navigates only if that file answers, then resumes on the next clip (`?cb=` is added so the new document is not a stale copy). If the fetch fails or the navigation does not finish, the loop stays on this page and the refresh waits 10 minutes. `?reload=0` turns the refresh off.
- `?maxclip=60` is a hard cap per video, in seconds (default 60). A normal clip ends itself first. Hitting the cap moves to the next clip on this page.
- `?loadms=20000` is how long a clip may take to start (default 20 seconds). `?stall=8` is how long the playhead may sit still after that (default 8 seconds). `?watchdog=` is an older name for the stall window. Either one skips to the next clip. The page does not reload.
- `?still=15` is how long the matching poster stays up when a clip cannot be shown (default 15 seconds), then the next clip starts.
- `?shuffle=1` randomizes the order when the page loads.
- `?slide=3` starts on that clip (1 is the first).
- `?date=2026-12-25` previews the countdown as of 12:00 AM America/New_York at the start of that calendar day.
- `?fresh=1` tries a new page between clips that actually played. If `index.html` does not answer, the next clip plays on this page and fresh reloads pause for 10 minutes.
- `?debug=1` shows the clip name, phase, uptime, page loads, and the last problem.

A clip that errors, never starts, freezes, or never produces a picture is not shown as video again until the next page load. Its poster stays in the rotation instead, so the TV stops opening a decoder on a file it cannot play. If that poster also errors, or is still loading after the load timeout, it is removed from the list until the next page load and the download is pointed at a 1px image so the TV stops fetching it. One bad file does not reload the page. The countdown keeps ticking.

If the network drops, nothing is removed and the page does not navigate. A cached clip keeps playing. A clip that is not cached is skipped and tried again when the network returns. The 4-hour refresh also waits while `navigator.onLine` is false.

## Clips

The board plays these in order. `?v=` on each line in `clips.js` is the cache buster. It changed for every file in this set, including the rebuilt `oc01`–`oc12`.

1. `oc01-home-alone-burst-pipe.mp4`
2. `oc02-elf-boiler-hug.mp4`
3. `oc03-christmas-vacation-furnace.mp4`
4. `oc04-jingle-all-the-way-boiler.mp4`
5. `oc05-grinch-water-heater.mp4`
6. `oc06-christmas-story-furnace.mp4`
7. `oc07-die-hard-ductwork.mp4`
8. `oc08-rudolph-heat-pump.mp4`
9. `oc09-frosty-frozen-spigot.mp4`
10. `oc10-charlie-brown-tree-radiator.mp4`
11. `oc11-nightmare-before-christmas-boiler.mp4`
12. `oc12-gremlins-leaky-pipe.mp4`
13. `oc13-polar-express-boiler.mp4`
14. `oc14-wonderful-life-radiator.mp4`
15. `oc15-santa-clause-chimney.mp4`
16. `oc16-scrooge-cold-fireplace.mp4`
17. `oc17-miracle-34th-water-heater.mp4`
18. `oc18-krampus-boiler.mp4`
19. `oc19-love-actually-cue-cards.mp4`
20. `oc20-heat-miser-boiler.mp4`
21. `oc21-christmas-chronicles-heat-pump.mp4`
22. `oc22-scrooged-frozen-thermostat.mp4`
23. `oc23-christmas-with-the-kranks-roof.mp4`
24. `oc24-jack-frost-hose-bib.mp4`

## Add or remove a clip

`clips.js` is the only playlist. The board plays that list from top to bottom. It does not scan the folder.

1. Put a 16:9 file in `assets/clips/` (MP4, WebM, or MOV). 1920×1080 is what the current clips are. Number the name (`oc25-your-title.mp4`) so the order stays obvious.
2. Add a line to `window.CLIPS` where that clip should play. To take a clip off the board, delete that line. The file can stay in the folder or go with it.
3. Commit and push to `main`.

Renaming a file does not change the order. The list does.

When you replace a file and keep the same name, change the `?v=` text on that line (any new string). That is the cache buster, same idea as the Halloween board. Leave `?v=` alone when the bytes did not change, or the TV downloads the clip again for no reason.

A poster is optional. Name it like the clip and put it in `assets/posters/` (`oc25-your-title.jpg` for `oc25-your-title.mp4`). The board loads that file only when the clip cannot be shown. If the poster is missing, that clip comes out of the list until the next page load and the loop moves on.

## Keeping the picture moving

The motivational board stays up because it reuses one picture, keeps one slot for each timer, and does no per-frame script. This player follows that shape.

One `<video>` element is reused for the whole page. Moving to another clip clears its handlers, pauses it, and drops `src` before the next file is set, so a hung download stops. One `<img>` shows a poster only when that clip cannot play. A poster that is still loading is pointed at a 1px image when we leave it. A generation counter ignores a load that finishes late. There is no second video and no second image.

The countdown is one one-second interval. It also notices a clip that never starts, a playhead that stops, and a clip that runs past the max length, so those checks do not live in an animation frame. Snow is 18 flakes in CSS, built once. The load give-up and the still hold are each a single timeout, cleared before the next one is set. The deploy refresh is a timeout that schedules itself again every minute.

A screen wake lock is requested where the browser allows it, again when the page becomes visible, and about once a minute if the browser released it. Only one request is in flight.

`app.js` and `styles.css` are linked with `?v=20261215a`. Bump that text in `index.html` when you change those files so the TV does not keep an old copy. You do not need to touch it when you only edit `clips.js`. The old hard reload (`?hardmin=`) is gone: a clip that never ends is skipped by the clock instead of navigating.

## Encoding

Every shipped clip is the same shape: 1920×1080, 24 fps, 15.0 seconds, H.264 High profile level 4.1, about 1.2–2.2 Mbps, faststart, plus a silent AAC track. The set is about 70 MB. Desktop Chrome plays that.

A lot of TVs only hardware-decode Baseline or Main. High profile with B-frames can stay black, which is what the Halloween board ran into. If this TV does that, re-encode on a computer, put the new file in place of the old one, change `?v=`, and push:

```bash
ffmpeg -y -i "INPUT.mp4" \
  -c:v libx264 -profile:v main -level:v 4.0 -pix_fmt yuv420p \
  -r 24 -b:v 1800k -maxrate 2200k -bufsize 3600k -bf 0 \
  -an \
  -movflags +faststart \
  "OUTPUT.mp4"
```

If the picture is still black, use `-profile:v baseline -level:v 4.0 -bf 0` in place of the Main profile line.
