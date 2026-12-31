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

## Follow a team through rotations

1. Pause on a wide end-line view. Choose **Set up**, enter the near team and select its jersey colour and the libero’s colour. For France at 1:24 in the 640×360 France–Poland recording, choose Blue and Red. Select the end-line court preset for that camera. For a different view use **Mark court**, then click the two floor points under the net (left, right), followed by the right and left baseline corners. Check **Show court** and recalibrate if the camera moves. Calibration is shared across the recording.
2. Enter each starter's service-order zone, jersey and optional name, e.g. `#17 Player`. The net row is 4, 3, 2 from left to right. The back row is 5, 6, 1. Use the actual rotation order even when players stand in a stack. Select the current libero and who they replaced so the regular player can return automatically. The starting rotation is a label you choose. It advances R1 through R6 and wraps to R1.
3. **Save lineup from here** starts a timestamped lineup. On a paused wide shot, purple rings propose identities using the current zones, the last logged shape in that rotation, uniform colours and saved appearance samples. Amber means a short motion estimate. When there is no plausible match the slot stays empty. A lost player can be recovered using movement, a distinctive libero shirt or a stored appearance match. Check the jersey before trusting a proposed identity.
4. For an optional, billable check, pause on readable backs and choose **Read jerseys**. This sends up to six upper-body crops to OpenAI. Only unique readings matching the active roster and compatible uniform can anchor a blue proposal. Blur, tiny numbers and overlap can cause mistakes. The app does not read numbers continuously. Correct individual labels with **Swap two rings** or place a missing ring using its row button.
5. At each point when the near team gains the serve, click **Side-out** once. This advances the service order clockwise (2 to 1, 1 to 6, and so on). The app does not infer the score or rally winner. Use **Sub / libero** for personnel changes. The incoming player inherits the outgoing zone. Mark **Passer** changes at the frame where they occur. For a new set or change of ends use **Lineup** to start a new lineup at that time.
6. Press **Log receive** once you have checked the labels and passers. Under the video, compare court diagrams, filter to the same rotation, jump to any entry or undo a lineup event. Rewinding restores the recorded roster at that timestamp. Logged diagrams are snapshots, so log again at the same time after making a correction.
7. Select a region and ask, for example, “How has the left passer’s depth changed from the last three receives in this rotation?” The question includes the recorded lineup and up to three earlier logged formations from that team and rotation. The model can request their wide frames. Without logs it has only the nearby frames and current setup.

A calibrated court projects foot positions onto a 9 × 9 m square and rejects detections beyond the net. The boundary can hide a jumping blocker until landing. The uniform check is a colour heuristic. It can confuse similarly dressed people, particularly under occlusion. Appearance samples use colour distributions from shirt, shorts and lower legs and stay in this browser. They are not face recognition. This tool does not provide official lineup validation or referee decisions.

## Review a rally

1. Choose a recording from **Match library** or **Open local file**. Type a time like `44:36` or `1:03:20` beside **Play** and press Enter. The 15-second buttons preserve the paused or playing state. Seeking outside an active loop turns it off.
2. Pause just before the serve in a wide end-line shot. Dashed white rings suggest possible near-side players. They can include officials or miss players. **Show detected players** turns the suggestions on or off.
3. Enter jersey numbers or names in the six rows. Click **+** and then the floor between that player’s shoes, even if there’s no dashed ring. Check **Passer** for the receivers. When all are visible, the connecting line runs left to right across the court.
4. For a quick look, start at 0.25× with **Follow movement during playback** checked. For more consistent tracking, click **Mark in** on the frame where you placed the rings, jump to the end of the rally and click **Mark out**, then **Track rally**. This processes ten frames per second of video locally and can take longer than the rally. You can cancel without losing your previous paths. When it finishes, use **Loop**, play or scrub the interval.
5. Cyan rings show placements and tracked players. Amber rings indicate estimates. The line breaks at a lost passer. Pause and select the corresponding row again to correct a ring. A correction updates that player’s path until their next manual placement or accepted setup. **Clear rings from here** clears all six players’ positions from the current time onward, keeping names and earlier positions. Use it before starting over with a rally tracked by an older version.

## Reuse the rings at the next serve

For a quick review without a saved lineup, the first time you place all six rings, Rally Lens remembers the arrangement for this recording. Leave **Reuse setup at new pauses** on and pause on a new wide shot with no active markers. With at least three detections, the app matches your six slots to nearby feet. Purple rings are suggestions based on position. Amber rings are estimates where a player wasn't detected. A slot may be left blank if its old position overlaps a detection.

**Play**, **Mark in** or **Use setup** accepts a proposal. To update a stale overlay, pause and choose **Refit rings**. If there are too few detections this recalls your previous layout in amber. **Swap two rings** lets you click two players on the court to exchange their labels while keeping passer assignments with their names. To adjust just one ring, click its row button and then the correct spot. Check labels and passers after rotations, substitutions and end changes. In this quick mode, suggestions use position alone. Set up a lineup for jersey checks and team filtering.

## Ask and compare

Drag across the court to pause and draw a box. Double-click or use **Select area** for a starting rectangle. Drag inside it to move, use the handles to resize, or drag outside to replace it. **Ask OpenAI** sends your question and marker information. The model can request two batches of up to three frames within four seconds on either side of the chosen time. Each includes a wide view and the crop you outlined, at the same coordinates for each frame.

Drag the **Frame analysis** header to move the panel. **Dock** returns it to the sidebar. The answer’s time button returns to the original selection even after you seek. **Bookmark** saves the question, answer, timestamp, selected area, formation and annotated still. Below the player, expand questions side by side, type notes that save automatically, or click a time to revisit that frame without another API call.

Bookmarks and placements are stored in this browser for this match. Use the same browser profile, address, port and file source to find them again. Clearing site data removes them. Replacing or renaming the recording can give it a new match identity.

## Implementation and data

Tracking runs on your computer in a browser worker using ONNX Runtime Web. YOLOX-Tiny detects people. A [ByteTrack implementation](https://www.npmjs.com/package/supervision-js-trackers), shirt colors and predicted foot positions help match each placement to a different person. Stored samples are reused on replay. The browser stores marker history locally for the same file. Camera cuts, prolonged overlap, diving and similar jerseys can still cause lost or swapped identities. Check the rings after those events.

The browser reads a local file or streams byte ranges from the sandbox library. It extracts frames with a second video decoder so analysis preserves the playhead. The official MCP SDK connects a local frame tool to the assistant through an in-memory transport. The Node server relays explicitly submitted questions, marker positions, requested frames and tool results to the OpenAI Responses API using your account. A question can use up to three billable model requests. The key stays on the server. Stop the service with Ctrl+C.

Side-outs, substitutions, libero changes and passer assignments are entered by the reviewer. The app computes the resulting rotation and uses it for matching. Seeking into an untracked segment requires checking marker placement. No match footage is included.

## Checks

Run `node --test` for the tracker and rally history tests. The optional browser check uses the 1:39:54, 640×360 France–Poland end-line recording. With Rally Lens running, Playwright Core available and `CHROMIUM_PATH` set to a Chromium executable, run `node checks/serve-receive.cjs "/path/to/match.mp4"`. It places six markers once, reloads, then checks the displayed rings and links at eight more stops. It measures proximity to manually marked feet within 25 source pixels. Jersey identity is outside that check. No media is bundled or sent to OpenAI.

The same setup works with `node checks/lineup.cjs "/path/to/match.mp4"`. This check follows the distinctive red #2 at five pauses without an API call, then simulates the OpenAI replies to test image cropping and the previous-receive tool. Its test lineup is synthetic. It does not measure recognition accuracy on identical uniforms or live OpenAI jersey reading.
