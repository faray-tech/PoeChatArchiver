# PoeChatArchiver

**Browser script to archive Poe.com conversations**

[![License](https://img.shields.io/badge/License-BSD%203--Clause-blue.svg)](LICENSE)

PoeChatArchiver allows to archive your own poe.com chats. This is important as poe.com does not offer a data export feature.

![Screenshot of the browser console after using PoeChatArchiver to archive a chat](example.jpg)

## Requirements

- **Web Browser**: Any modern desktop browser (Firefox, Chrome, Edge, Brave, etc.)
- **Execution Method** (choose one):
  - **Browser Developer Console** Using F12/Ctrl+Shift+I, works out of the box with no extensions required
  - **Userscript Manager** e.g., [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/)

## Usage

Because poe.com dynamically loads and unmounts messages as you scroll (virtualized infinite scroll), archiving a full conversation works by starting at the bottom of a chat and scrolling all the way to the top. Keep in mind that poe.com is React-based and therefore might temporarily use up to 8GB of RAM when you archive very large chats.

### Option 1: Browser Console

No installation is needed. Simply copy and paste the contents of poe_autoscroll.js and/or poe_archiver.js directly into your browser's developer console while on a poe.com chat page.

### Option 2: Userscript Manager

1. Install **Tampermonkey** or **Violentmonkey** in your browser.
2. Create a new userscript and paste the contents of poe_autoscroll.js.
3. Create a second userscript and paste the contents of poe_archiver.js.
   - Keep poe_archiver.js disabled in your userscript dashboard until you actively want to archive a chat, then enable it and reload the chat page.

### Step-by-Step Archiving Guide

1. **Open the poe.com chat** you want to archive and make sure you are at the **bottom** (most recent messages).
2. **Open the Developer Console** (F12 or Ctrl+Shift+I → **Console** tab).
3. **(Optional) Load the Autoscroll Helper**:
   - If not already running via Tampermonkey, paste the contents of poe_autoscroll.js into the console and press Enter.
4. **Start the Archiver**:
   - Paste the contents of poe_archiver.js into the console and press Enter (or enable the userscript and refresh).
   - After a 3-second initial delay (Waiting for initial delay of 3000ms...), the console will print:
     ```
     Poe Archiver running…
     Scroll UP through your chat (manually or via Poe Autoscroll).
     Type stop(); in the console to finish and download.
     ```
5. **Scroll UP to the Top of the Chat**:
   - **Using poe_autoscroll.js**: Middle-click anywhere in the chat or press F2 to place the scroll anchor, then move your mouse cursor slightly above the anchor indicator to smoothly autoscroll upward.
   - **Manually**: Scroll upward steadily using your mouse wheel, trackpad, or Page Up key.
   - Watch the console log progress as new messages are captured:
     `[PoeArchiver] Loop 12 — messages: 48 (+6)`
6. **Finish and Download**:
   - **Automatic stop**: When you reach the very top of the conversation and the bot's info card becomes visible, the archiver automatically stops, converts all chat images to inline Base64, and downloads <Chat Title> [<Chat ID>].html.
   - **Manual stop**: To stop archiving at any point and immediately download the collected messages, type the following in the console and press Enter:
     ```javascript
     stop();
     ```

---

### Using the Autoscroll Script

Long Poe chats can take several minutes to scroll through.

- **Start Autoscrolling**: **Middle-click** anywhere on the chat (outside of links) or press F2. A small circular anchor marker appears.
- **Control Speed & Direction**:
  - Move the cursor **above** the anchor marker to scroll **up**.
  - Move the cursor **below** the anchor marker to scroll **down**.
  - Move the cursor **further away** from the anchor to scroll faster, or back into the center deadzone to pause.
- **Stop Autoscrolling**: Press F2 again. Left/middle/right mouse clicks and pressing Escape might not turn off autoscrolling.

---

### Configuration

You can customize the behavior of both scripts by editing their configuration objects at the top of each file before running them.

#### poe_archiver.js

| Setting | Default | Description |
| :--- | :--- | :--- |
| `initialDelayMs` | `3000` | Delay (in ms) before scraping begins after starting the script. |
| `scrapeIntervalMs` | `1200` | Interval (in ms) between DOM scraping passes while scrolling. |
| `extractionMode` | `'dom'` | 'dom' (recommended: instant, preserves rich HTML, math, images, and attachments) or 'clipboard' (clicks Poe's copy menu per message, falls back to 'dom'). |
| `inlineImagesAsBase64` | `true` | Downloads chat & attachment images in the background and embeds them as Base64 data URIs so the HTML file works completely offline. |
| `imageFetchConcurrency` | `4` | Maximum number of parallel media downloads. |
| `imageFetchTimeoutMs` | `20000` | Timeout (in ms) per image download before falling back. |
| `inlineVideosAsBase64` | `true` | Downloads embedded chat videos in the background and embeds them as Base64 data URIs (falls back to the remote URL if downloading fails). |
| `maxInlineVideoSizeMB` | `-1` | Maximum size (in MB) per video for Base64 embedding (`-1` disables the size limit). |
| `videoFetchTimeoutMs` | `60000` | Timeout (in ms) per video download before falling back to the remote URL. |
| `inlineAudiosAsBase64` | `true` | Downloads embedded chat audio files in the background and embeds them as Base64 data URIs (falls back to the remote URL if downloading fails). |
| `maxInlineAudioSizeMB` | `-1` | Maximum size (in MB) per audio file for Base64 embedding (`-1` disables the size limit). |
| `audioFetchTimeoutMs` | `60000` | Timeout (in ms) per audio download before falling back to the remote URL. |
| `removeLastMessage` | `true` | Removes the very last (newest) message from the final export. Set to false if you want to keep the final message in the chat. |
| `debug` | `false` | Enables verbose per-message logging in the console. |

#### poe_autoscroll.js

| Setting | Default | Description |
| :--- | :--- | :--- |
| `INVINCIBLE_MODE` | `true` | Ignores all mouse clicks while autoscrolling so scrolling stays locked on. |
| `TOGGLE_SCROLL_KEY` | `'F2'` | Keyboard shortcut to start or stop autoscrolling. |
| `ALLOW_KEY_TOGGLE_OFF` | `true` | Allows TOGGLE_SCROLL_KEY to stop autoscrolling. |
| `ALLOW_ESCAPE_TO_STOP` | `false` | Allows Escape to stop autoscrolling. |
| `SCROLL_SENSITIVITY` | `0.15` | Scroll speed multiplier relative to vertical cursor distance from the anchor. |
| `DEADZONE_PX` | `6` | Neutral zone around the anchor Y position where scroll speed is 0. |
| `SHOW_ANCHOR_INDICATOR` | `true` | Displays the circular visual anchor marker on screen while active. |

## Troubleshooting

### The newest (last) message in my chat is missing from the exported HTML
- Verify that removeLastMessage  in poe_archiver.js is set to false.

### Some messages were skipped while scrolling up
- **Scrolling too fast**: Poe unmounts off-screen messages from the DOM as you scroll. If you scroll faster than scrapeIntervalMs, messages can pass through the viewport before a scrape cycle runs.
- **Solution**: Keep the cursor closer to the autoscroll anchor for a moderate scroll speed, or lower scrapeIntervalMs.

### Autoscroll won't stop when I click the mouse or press Escape
- This is intentional. Press F2 to stop autoscrolling, or set INVINCIBLE_MODE: false in poe_autoscroll.js if you prefer standard behavior.

### Archiver does not automatically finish at the top of the chat
- If Poe doesn't render a bot info card at the top of a specific chat view, simply type stop(); into the Developer Console and press Enter to finalize and download the HTML file.
- If you ever need to restore the browser's native window.stop function without finalizing, run __restoreStop(); in the console.

## Project Structure

```
PoeChatArchiver/
├── poe_archiver.js     # Continuous DOM/clipboard chat scraper & offline HTML exporter
├── poe_autoscroll.js   # Middle-click & F2 autoscroll helper
├── LICENSE             # 3-Clause BSD License
└── README.md           # Project documentation
```

## Disclaimer

This project is an independent tool and is not affiliated with, endorsed by, or sponsored by Poe or Quora, Inc. All product names, trademarks, and registered trademarks are property of their respective owners.

The source code of PoeChatArchiver is fully LLM-generated.
Used models: o3, Gemini 2.5 Pro, Gemini 4 Argon.

## License

Licensed under the 3-Clause BSD License. See [LICENSE](LICENSE) for details.