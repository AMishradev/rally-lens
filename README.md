# Rally Lens

A local volleyball film room. Open a browser-playable match recording, place six near-side player rings, connect the passers and loop a rally. Double-click the court to ask a question grounded in nearby frames.

## Run on your computer

Install Node.js 22.10 or newer and download or clone this repository. Open a terminal in its folder and run:

    npm ci
    npm start

Open http://127.0.0.1:4317 in a desktop browser. To enable questions, create a plain text file named `.env` beside package.json and restart the app:

    OPENAI_API_KEY=your-key-here
    OPENAI_MODEL=gpt-4.1-mini

Use a vision-capable Responses API model with function calling. The local Node service reads the key. Playback, looping and markers work without one.

## Review a rally

1. Open a local MP4 or WebM supported by your browser. Pause at serve receive.
2. Type jersey numbers or names in the six rows. Click the plus beside each name and then click the floor between the player's shoes. Check Passer for the receiving line, ordered left to right in the list.
3. Play at quarter speed to follow the formation. The tracker compares nearby image patches. Players crossing, jumps and camera cuts can move or lose a marker. Pause and place it again to correct it from that moment forward. Disable tracking for a stationary diagram. Rings and names are saved in this browser for the same file.
4. Mark in and out around a rally, then enable Loop. Double-click the court to pause and select a region. Type a question and choose Ask OpenAI.
5. The model can request two batches of up to three frames within four seconds either side of the selection. Each frame includes a wide view, video timestamp and a crop centered on the selected point (clamped at image edges). Selecting another region starts a new question.

## Implementation and data

The browser keeps the video on the device and reads frames with a second video decoder so analysis preserves the playhead. The official MCP SDK connects a local frame tool to the assistant through an in-memory transport. The Node server relays explicitly submitted questions, marker positions, requested frames and tool results to the OpenAI Responses API using your account. A question can use up to three billable model requests. The key stays on the server. Stop the service with Ctrl+C.

This version uses user-confirmed player labels and manually selected passers. It does not identify rotations, substitutions or tactical responsibilities automatically. Seeking into an untracked segment requires checking marker placement. No match footage is included.
