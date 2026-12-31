import { constants } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';

const directory = process.env.RALLY_VIDEO_DIR || '/workspace/volleyball-videos';
const formats = new Map([
  ['.mp4', 'video/mp4'], ['.m4v', 'video/mp4'], ['.webm', 'video/webm'],
  ['.mov', 'video/quicktime'], ['.ogv', 'video/ogg']
]);

function videoType(name) {
  if (!name || name !== basename(name) || name.startsWith('.') || name.includes('\0')) return;
  return formats.get(extname(name).toLowerCase());
}

export async function listMatches() {
  let entries;
  try {
    entries = await readdir(directory, {withFileTypes: true});
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const matches = [];
  for (const entry of entries) {
    if (!entry.isFile() || !videoType(entry.name)) continue;
    let stat;
    try {
      stat = await lstat(join(directory, entry.name));
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    if (stat.isFile() && stat.size) {
      matches.push({name: entry.name, size: stat.size, modified: stat.mtimeMs});
    }
  }
  return matches.sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true}));
}

// Browsers use both open-ended and suffix ranges when probing and seeking.
function byteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2]) || !size) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end ? {start, end} : null;
}

export async function streamMatch(req, res, name) {
  const type = videoType(name);
  if (!type) { res.writeHead(404).end(); return; }
  let file;
  try {
    file = await open(join(directory, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) { res.writeHead(404).end(); return; }
    throw error;
  }
  try {
    const stat = await file.stat();
    if (!stat.isFile()) { res.writeHead(404).end(); return; }
    const size = stat.size;
    const headers = {'Accept-Ranges': 'bytes', 'Content-Type': type, 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin'};
    const partial = req.method === 'GET' && req.headers.range !== undefined;
    const range = partial ? byteRange(req.headers.range, size) : {start: 0, end: size - 1};
    if (!range) { res.writeHead(416, {...headers, 'Content-Range': 'bytes */' + size}).end(); return; }
    if (partial) headers['Content-Range'] = 'bytes ' + range.start + '-' + range.end + '/' + size;
    headers['Content-Length'] = range.end - range.start + 1;
    res.writeHead(partial ? 206 : 200, headers);
    if (req.method === 'HEAD' || !size) { res.end(); return; }
    await pipeline(file.createReadStream(range), res);
  } finally {
    await file.close();
  }
}
