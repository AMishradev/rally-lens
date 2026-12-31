# Rally Lens

A local volleyball film room. Stream a sandbox match or open a browser-playable local recording, place six near-side player rings, connect the passers and loop a rally. Select an area on the court, ask a question about nearby frames and bookmark the answer alongside a still and your notes.

## Run on your computer

Install Node.js 22.10 or newer and download or clone this repository. Open a terminal in its folder and run:

    npm ci
    npm start

The first build downloads the verified [YOLOX-Tiny ONNX model](https://github.com/Megvii-BaseDetection/YOLOX/blob/main/demo/ONNXRuntime/README.md) from GitHub (about 20 MB). Later builds reuse the local copy. If the download fails, you can still use manual markers. Restart with internet access to retry.

Open http://127.0.0.1:4317 in a desktop browser. To enable questions, create a plain text file named `.env` beside package.json and restart the app:

    OPENAI_API_KEY=your-key-here
    OPENAI_MODEL=gpt-4.1-mini

Use a vision-capable Responses API model with function calling. The local Node service reads the key. Playback, looping and markers work without one.

## Study sandbox recordings from your Mac

Use your sandbox SSH hostname in place of `volleyball.tide`. From the Mac:

    ssh volleyball.tide 'mkdir -p /workspace/volleyball-videos'
    scp "France vs Poland.mp4" volleyball.tide:/workspace/volleyball-videos/
    ssh -L 127.0.0.1:4317:127.0.0.1:4317 volleyball.tide

In that SSH shell, start the app from its checkout with `npm start`. On your Mac open http://127.0.0.1:4317 and click **Match library**. Select a recording to stream it. Use **Refresh library** after a transfer finishes. Keep the SSH session open while watching. The library lists MP4, M4V, MOV, WebM and OGV files directly inside the folder. Playback depends on browser codec support. Files outside the library and symbolic links are excluded.

## Review a rally

1. Choose a recording from **Match library** or **Open local file**. Type a time like `44:36` or `1:03:20` beside **Play** and press Enter. The 15-second buttons preserve the paused or playing state. Seeking outside an active loop turns it off.
2. Pause just before the serve in a wide end-line shot. Dashed white rings suggest possible near-side players. They can include officials or miss players. **Show detected players** turns the suggestions on or off.
3. Enter jersey numbers or names in the six rows. Click **+** and then the floor between that player’s shoes, even if there’s no dashed ring. Check **Passer** for the receivers. When all are visible, the connecting line runs left to right across the court.
4. For a quick look, start at 0.25× with **Follow movement during playback** checked. For more consistent tracking, click **Mark in** on the frame where you placed the rings, jump to the end of the rally and click **Mark out**, then **Track rally**. This processes ten frames per second of video locally and can take longer than the rally. You can cancel without losing your previous paths. When it finishes, use **Loop**, play or scrub the interval.
5. Cyan rings show placements and tracked players. Amber rings indicate estimates. The line breaks at a lost passer. Pause and select the corresponding row again to correct a ring. A correction updates that player’s path until their next manual placement or accepted setup. **Clear rings from here** clears all six players’ positions from the current time onward, keeping names and earlier positions. Use it before starting over with a rally tracked by an older version.

## Reuse the rings at the next serve

The first time you place all six rings, Rally Lens remembers the arrangement for this recording. Leave **Reuse setup at new pauses** on and pause on a new wide shot with no active markers. With at least three detections, the app matches your six slots to nearby feet. Purple rings are suggestions based on position. Amber rings are estimates where a player wasn't detected. A slot may be left blank if its old position overlaps a detection.

**Play**, **Mark in** or **Use setup** accepts a proposal. To update a stale overlay, pause and choose **Refit rings**. If there are too few detections this recalls your previous layout in amber. **Swap two rings** lets you click two players on the court to exchange their labels while keeping passer assignments with their names. To adjust just one ring, click its row button and then the correct spot. Check labels and passers after rotations, substitutions and end changes. The app matches locations and does not read jersey numbers.

## Ask and compare

Drag across the court to pause and draw a box. Double-click or use **Select area** for a starting rectangle. Drag inside it to move, use the handles to resize, or drag outside to replace it. **Ask OpenAI** sends your question and marker information. The model can request two batches of up to three frames within four seconds on either side of the chosen time. Each includes a wide view and the crop you outlined, at the same coordinates for each frame.

Drag the **Frame analysis** header to move the panel. **Dock** returns it to the sidebar. The answer’s time button returns to the original selection even after you seek. **Bookmark** saves the question, answer, timestamp, selected area, formation and annotated still. Below the player, expand questions side by side, type notes that save automatically, or click a time to revisit that frame without another API call.

Bookmarks and placements are stored in this browser for this match. Use the same browser profile, address, port and file source to find them again. Clearing site data removes them. Replacing or renaming the recording can give it a new match identity.

## Implementation and data

Tracking runs on your computer in a browser worker using ONNX Runtime Web. YOLOX-Tiny detects people. A [ByteTrack implementation](https://www.npmjs.com/package/supervision-js-trackers), shirt colors and predicted foot positions help match each placement to a different person. Stored samples are reused on replay. The browser stores marker history locally for the same file. Camera cuts, prolonged overlap, diving and similar jerseys can still cause lost or swapped identities. Check the rings after those events.

The browser reads a local file or streams byte ranges from the sandbox library. It extracts frames with a second video decoder so analysis preserves the playhead. The official MCP SDK connects a local frame tool to the assistant through an in-memory transport. The Node server relays explicitly submitted questions, marker positions, requested frames and tool results to the OpenAI Responses API using your account. A question can use up to three billable model requests. The key stays on the server. Stop the service with Ctrl+C.

This version uses user-confirmed player labels and manually selected passers. It does not identify rotations, substitutions or tactical responsibilities automatically. Seeking into an untracked segment requires checking marker placement. No match footage is included.

## Checks

Run `node --test` for the tracker and rally history tests. The optional browser check uses the 1:39:54, 640×360 France–Poland end-line recording. With Rally Lens running, Playwright Core available and `CHROMIUM_PATH` set to a Chromium executable, run `node checks/serve-receive.cjs "/path/to/match.mp4"`. It places six markers once, reloads, then checks the displayed rings and links at eight more stops. It measures proximity to manually marked feet within 25 source pixels. Jersey identity is outside that check. No media is bundled or sent to OpenAI.
