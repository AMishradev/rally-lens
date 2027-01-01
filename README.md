# Rally Lens

A local indoor volleyball film room. Watch an end-line recording, keep both teams’ rotations in sync, sketch alternatives on a two-sided court, and ask a coach about specific frames. The player, board, rotation log and tracking work without an API key.

## Start or update

Use Node.js 22.10 or newer. For a fresh install, run these commands.

    git clone https://github.com/AMishradev/rally-lens.git
    cd rally-lens
    npm ci
    npm start

For an existing checkout, stop the server with Ctrl+C and run these commands in the project directory.

    git pull --ff-only
    npm ci
    npm start

The first build downloads the verified [YOLOX-Tiny ONNX model](https://github.com/Megvii-BaseDetection/YOLOX/blob/main/demo/ONNXRuntime/README.md) from GitHub, about 20 MB. Later builds reuse it. If that download fails, you can still place rings by hand. Restart with internet access to retry.

Open [the film room](http://127.0.0.1:4317) in a desktop browser. Use **Open file** for a video on this computer. For remote storage, follow the next section.

### Watch from your Mac with the videos on a remote machine

Replace `volleyball.tide` with your SSH host. On the Mac, run the following commands.

    ssh volleyball.tide 'mkdir -p /workspace/volleyball-videos'
    scp "FranceVPolandGoldMedal.mp4" volleyball.tide:/workspace/volleyball-videos/
    ssh -L 127.0.0.1:4317:127.0.0.1:4317 volleyball.tide

Start the app in that SSH shell from the checkout on the remote machine. Keep the connection open, visit [the film room](http://127.0.0.1:4317) on the Mac and choose **Match library**. The browser streams byte ranges and does the decoding and tracking. Use **Refresh library** after copying another video. The library lists MP4, M4V, MOV, WebM and OGV files directly inside the folder. Playback depends on browser codec support. Files outside the library and symbolic links are excluded.

## Control the film room with Codex or Claude Code

The included [MCP server](./mcp.js) operates the browser tab you connect. The assistant can see the paused formation, inspect nearby frames, edit a sketch and leave a note on the exact play. Playback and tracking still run in your browser. These tools never invoke **Ask OpenAI** or **Read jerseys**. Your assistant’s own model usage and data settings apply, including when it receives frames.

### When your assistant runs on your Mac

1. Keep the SSH tunnel above open and run `npm start` on the remote machine as usual. Open [Rally Lens](http://127.0.0.1:4317) on your Mac.
2. In another Mac terminal, replace `volleyball.tide` with your SSH alias. Check that `ssh -T volleyball.tide node --version` works without a password prompt and reports Node 22.10 or newer. Adjust the checkout path below if needed.
3. Run the command for your assistant once. The assistant starts the server over SSH when needed. Keep standard output from the remote shell free of greetings or debug messages.

For [Codex](https://developers.openai.com/codex/mcp/) use

    codex mcp add rally-lens -- ssh -T volleyball.tide node /workspace/rally-lens/mcp.js

For [Claude Code](https://code.claude.com/docs/en/mcp) use

    claude mcp add --scope user --transport stdio rally-lens -- ssh -T volleyball.tide node /workspace/rally-lens/mcp.js

### When your assistant runs on the app host

Use one of these commands on that machine instead, from the Rally Lens checkout. The assistant must use the same OS account as the app server.

    codex mcp add rally-lens -- node "$PWD/mcp.js"
    claude mcp add --scope user --transport stdio rally-lens -- node "$PWD/mcp.js"

### Use it during film study

Start a fresh assistant session and check `/mcp`. In the browser choose **Connect MCP → Allow this tab**. Try this request with the Paris recording in the library.

> Open FranceVPolandGoldMedal.mp4, use the Paris preset, and pause at 1:24. Compare frames just before and after serve contact. Show me where #11 releases on the board, explain which evidence is uncertain, then save a note with one thing to watch on replay. Leave the score alone.

Only one tab can be connected. **Disconnect MCP**, closing the tab, or reloading ends access. Existing edits and any tracking already started stay in the browser. Enable access only while you trust clients running under the app server’s OS account. They can list and open library recordings and retrieve individual frames throughout the current video, including any manually opened file. A client cannot select an arbitrary file on your Mac. For a Mac-local film, use **Open file** yourself. The assistant gets requested stills without needing the entire recording.

| Tool | What it does |
| --- | --- |
| `rally_status` | Read the playhead, ring labels and estimates, tracking, both lineups, recent changes and board. |
| `list_matches`, `open_match` | Browse the library and open an exact filename. |
| `playback`, `set_loop` | Seek in seconds, pause, play, change speed, mark a rally or clear a loop. |
| `capture_frames` | Get up to four JPEGs at offsets within six seconds of a chosen time without moving playback. Optional crops use fractions from the top left. An annotated still shows the paused overlay. |
| `setup_match` | Start a blank recording with one or both teams, service, optional court corners, setter and automatic libero exchanges. Supply the six regulars in Z1–Z6 order. |
| `match_action` | Install the Paris preset, log a receive, record a point or substitution, or undo a point. Check the winner before logging. |
| `place_ring`, `track_rally` | Correct a marker at a pause, start tracking a marked interval up to 30 seconds, or cancel it. Read progress using `rally_status`. |
| `board_action` | Move a player, draw a route, copy calibrated near-side rings, reset or undo. Inputs use metres from camera left and depth from the net into that half. |
| `save_note` | Bookmark an observation, current still and formation in the connected browser. |

The server uses MCP over standard input and output. You can also launch it with `npm run --silent mcp` from the project directory. It waits for MCP messages. The app and MCP process communicate through a private Unix socket on Linux or macOS. They need the same user, temporary directory and port (default 4317). If you change `PORT` in the app’s `.env`, also pass it explicitly to the MCP command, for example `ssh -T volleyball.tide env PORT=4321 node /workspace/rally-lens/mcp.js`. No additional network port, SSHFS mount or OpenAI key is needed. If tools appear but say to connect a tab, check the host, running app, port and **Connect MCP** button.

## A first film session

For the 1:39:54 France–Poland end-line recording, click **France–Poland · 1:24**. This adds the two lineups, service, court calibration, setters, passers and automatic libero exchanges at that timestamp. The original 640 × 360 file also gets six hand-checked opening placements. The preset is optional and specific to this cut. Match footage is not bundled.

1. At 1:24, Poland has already gained the serve once. Huber #99 serves. France’s #17, #2 and #9 receive. Pause and use **From video** to compare their stack with the rotation tiles. Click #11 on the board to check which players constrain the setter’s starting position.
2. Click **Track rally** with no marks to prepare the next eight seconds. This runs locally and can take longer than playback. Loop the result at 0.25×. Watch when #11 leaves the passing line and which hitters are available.
3. Once France wins the rally, click **+ France** at the end of the point. Le Goff #14 returns for Grebennikov #2. Chinenyeze #1 stays on to serve. When France loses service, click **+ Poland**. #2 now covers #1. You can verify both exchanges in **Point & lineup history**.
4. On the next French receive, log the formation and try **Read the receive**. The prompt is editable. The API runs only after **Ask OpenAI**.

The [Paris final match sheet](https://www.federvolley.it/sites/default/files/news/allegati/Tabellino%20finale%20FRA%20POL.pdf#page=1) gives the starting zones. The preset accounts for the change of service visible before the selected frame. R1 through R6 count from the chosen starting label. They are independent of the setter’s current zone.

## Set up another match

- Pause at a wide baseline view and click **Set up**. Choose the serving side, jerseys and setter, enter the players’ rotation zones and mark the passers. For each team facing its own net the front row runs 4, 3, 2 from left to right and the back row runs 5, 6, 1. Use the rotation order even when players stack. **Add lineup** sets up the other team.
- **Mark court** uses four floor points in order. Click the left and right sidelines under the net, then the right and left baseline corners. **Show court** checks the perspective. Calibration applies to the recording. Recalibrate if the camera moves.
- If a libero is already on court, select them and enter the regular they replaced. **Automatic libero exchanges** pairs that slot with the opposite middle. If the libero is off court, tick the same option, enter their jersey and select the middle blockers’ zones. For lineups saved before this feature, open **Lineup** and enable the option once.
- Click **+** for the winner at the end of a rally. The app rotates only a team that gains service. The default international pattern puts the regular back in before the libero’s slot reaches the front row, keeps a serving middle on court, and brings the libero in after service loss. This is a coaching convention for a single libero covering two middles. For another system turn off automation and use **Sub / libero**.
- **Scoring again?** Pause on the last correct lineup, such as 1:24 in the Paris recording. When the banner shows a saved change ahead, choose **Score from here → Start new log**. The new log keeps the setup, points and receives through the pause. Later events stay in the old log. Use the selector in **Match history** to switch back. Video markers, board drawings and bookmarks still belong to the recording.
- If you press **+** with saved changes ahead, **New log + point** starts a separate log and awards the point once. **Insert into existing log** is for a missed rally and keeps all later changes. A replay uses the selected log. **Log receive** stores a snapshot and leaves the server and rotations alone.
- **Undo** beside the point buttons removes the latest point at or before this frame. The history below the player also lets you remove an earlier event and recompute the timeline. **Advance near R** forces a clockwise near-side rotation when you have skipped points. **Change ends** exchanges the two sides. Check both lineups and the starting server for the next set. The app does not infer the score, service changes or substitutions from the film.

## Explore the court

The upper team faces the camera. Its rotation is reversed on screen. Mint marks the near side and amber the far side. The board also works with numbered zones before you load a film.

- Drag a player or focus the circle and use the arrow keys. Select one to see their same-row neighbours and corresponding front/back player. The shaded area is a learning aid based on marker centres. Verify feet at service contact on film. The older [2021–24 rules](https://www.fivb.com/wp-content/uploads/2024/03/FIVB-Volleyball_Rules_2021_2024_pe.pdf#page=27) apply to the Paris preset. Other matches default to [2025–28](https://www.fivb.com/wp-content/uploads/2025/01/FIVB-Volleyball_Rules2025_2028-EN-v05.pdf#page=27). Select a non-server on the serving side to switch rule sets.
- **From video** copies the available near-side rings from a calibrated frame into your sketch. **Live** follows the near-side tracks as you play or scrub. Far-side positions are your diagram. **Move** returns to editing.
- Choose **Arrows** to sketch a route, pass or target. Tap an arrow to remove it. Expand the board for a larger court. **Save play** stores the drawing and time. **Compare** shows a saved layout as a reference. **Recall** applies that drawing to the current players by zone. Editing a sketch leaves the actual lineup and video markers intact.
- **Log receive** saves a time-stamped snapshot of the near-side markers. Log just before contact, after checking the labels. With calibrated passer positions the app estimates the widest horizontal spacing, then compares it with the prior logged receive for that team and rotation. Spacing alone cannot establish who owns a seam.

## Track and correct a rally

Seek by entering `44:36` or `1:03:20` beside Play. The 15-second buttons preserve play or pause. With focus away from controls, Space toggles playback and the arrow keys step 1/30 second, or one second with Shift.

At a pause the detector proposes rings using court position, kit colours, earlier logged shapes and appearance samples. Purple indicates a proposal, mint a placement or tracked position, amber an estimate and blue a model-read jersey. Dashed white hints are unassigned detections. Check the labels. **Play**, **Mark in**, **Log receive** or **Use setup** accepts a proposal. For a quick review, playing at 0.25× gives the browser more time to follow movement.

For repeatable review, **Track rally** samples ten times per second using a separate video decoder. With no marks it starts at the pause and runs up to eight seconds, stopping before the next near lineup change. Use **Mark in** and **Mark out** for a custom interval. You can cancel and retain the old paths. Use **Clear marks** to start another clip. **Loop** replays the selected interval.

Correct a ring by dragging it on paused video, or choose **+** in Player rings and click between the shoes. **Swap two rings** corrects crossed identities. **Refit rings** searches again. Under **Tracking options** you can change hints and passer lines or clear future rings. For manual setups without a saved lineup, place all six once to reuse that layout at later pauses.

The detector runs in a browser worker with ONNX Runtime Web, YOLOX-Tiny and [ByteTrack](https://www.npmjs.com/package/supervision-js-trackers). It combines motion, kit and height with court projection. Short occlusions can be interpolated on replay. A single detection cannot own two rings. Cuts, dives, similar kits, long overlaps and uncalibrated footage can still lead to missing or swapped identities. The tracker does not continuously read jersey numbers. A calibrated end-line view with checked starting markers gives the best results.

## Ask the coach

Create a plain text `.env` beside package.json on the machine running the server and restart. Keep the key private.

    OPENAI_API_KEY=your-key-here

**Quick** is the default. It uses `gpt-6-luna` with medium reasoning. Choose **Deep** for `gpt-6.1-terra` with high reasoning on harder tactical questions. Closing the panel resets it to Quick. **Read jerseys** uses Luna with low reasoning and strict structured output. Model access depends on your API project. Deep can use substantially more time and credits. See [OpenAI pricing](https://developers.openai.com/api/docs/pricing) and the [reasoning guide](https://developers.openai.com/api/docs/guides/reasoning).

To override defaults, set `OPENAI_COACH_MODEL`, `OPENAI_QUICK_MODEL` or `OPENAI_JERSEY_MODEL` in `.env`. Use a Responses API model with image input and function calling for the coach. Custom legacy `OPENAI_MODEL` values are retained for Deep unless overridden, except for the old starter value `gpt-4.1-mini`, which is upgraded automatically. Set `OPENAI_COACH_MODEL=gpt-4.1-mini` to explicitly select that older model.

Drag on the video, double-click or choose **Ask coach**. Shift-drag starts a selection over a ring. Move or resize the selection, or use a film cue below the video to draft a question. A submission includes wide views and selected crops from 0.8 seconds before, at the pause and 1.2 seconds after, clamped to the recording. It also includes the current sketch, lineups, recent changes, available tracked motion and up to three earlier logged formations from that rotation. Clear the follow-up checkbox to omit the prior question and answer.

Through the local MCP tools the model can request up to two more batches of evidence. Each batch is up to four timestamps within six seconds of the pause, or the earlier receives’ wide views. A question uses one to three billable Responses API requests with storage disabled. **Read jerseys** separately sends upper-body crops of up to six detected players on request. The key remains on the server. No automatic API calls are made during tracking or playback.

Click a timestamp in an answer to replay its evidence. Drag the **Frame analysis** header to move the panel. **Dock** returns it to the sidebar. **Bookmark** saves the question, answer, annotated still and formation. Add notes below the player. Opening an existing bookmark makes no API call.

Drawings, ring positions, lineups, notes and the resume time are local to the browser profile, origin and recording. Clearing site data removes them. Replacing or renaming a recording can change its identity.

## Checks

Run `node --test` for the automated tests. Browser checks need Playwright Core, `CHROMIUM_PATH` pointing to Chromium, and the original end-line MP4. They make no paid requests. Run the following from the checkout with the app running. Set `PORT` if you changed it.

For the MCP check, use an isolated instance with the match in its library and no other tab connected. Set `RALLY_VIDEO_DIR` on the test command too to exercise a manually opened file in a fresh browser profile.

    node checks/mcp.mjs FranceVPolandGoldMedal.mp4

For the other player checks use the path to the file.

    node checks/film-room.cjs "/path/to/match.mp4"
    node checks/scoring.cjs "/path/to/match.mp4"
    node checks/lineup.cjs "/path/to/match.mp4"
    node checks/serve-receive.cjs "/path/to/match.mp4"
    node checks/rally-tracking.cjs "/path/to/match.mp4"

The last check starts its own local test server. It uses six manually marked starting positions per segment. Across nine segments (64 seconds) from this one recording, prepared replay placed 119 of 128 checked rings within 25 source pixels of the corresponding feet, including estimates. Three were farther away and six were missing. These segments were used for development. This measures placement on known clips, not automatic identification or performance on unseen matches.
