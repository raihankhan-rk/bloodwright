import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { redirectNavigation } from './runner-route.js';

/** Reads the files of a zip archive, by name. */
function unzip(archive) {
  const end = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end === -1) throw new Error('The HAR file is not a zip archive');
  const files = new Map();
  let at = archive.readUInt32LE(end + 16);
  for (let count = archive.readUInt16LE(end + 10); count > 0; count--) {
    const [nameLength, extraLength, commentLength] = [28, 30, 32].map(offset => archive.readUInt16LE(at + offset));
    const method = archive.readUInt16LE(at + 10), size = archive.readUInt32LE(at + 20), local = archive.readUInt32LE(at + 42);
    files.set(archive.toString('utf8', at + 46, at + 46 + nameLength), () => {
      const start = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
      const data = archive.subarray(start, start + size);
      if (method !== 0 && method !== 8) throw new Error('Unsupported zip compression method: ' + method);
      return method ? inflateRawSync(data) : data;
    });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

const findHeader = (headers, name) => headers.find(header => header.name.toLowerCase() === name)?.value;

function boundary(headers) {
  const type = findHeader(headers, 'content-type');
  return type?.includes('multipart/form-data') ? /boundary=(\S+)/.exec(type)?.[1] : undefined;
}

class HarArchive {
  constructor(entries, readAttachment) {
    this.entries = entries;
    this.readAttachment = readAttachment;
  }

  static async open(path) {
    if (/\.zip$/i.test(path)) {
      const files = unzip(await readFile(path));
      const name = [...files.keys()].find(name => /\.har$/i.test(name));
      if (!name) throw new Error('Specified archive does not have a .har file');
      return new HarArchive(JSON.parse(files.get(name)().toString()).log.entries, file => {
        if (!files.has(file)) throw new Error('The HAR archive has no file ' + file);
        return files.get(file)();
      });
    }
    const directory = dirname(path);
    return new HarArchive(JSON.parse(await readFile(path, 'utf8')).log.entries, file => {
      const target = resolve(directory, file), within = relative(directory, target);
      if (within === '..' || within.startsWith('..' + sep) || isAbsolute(within)) throw new Error('HAR entry _file escapes base directory: ' + file);
      return readFile(target);
    });
  }

  async content({ _file, text, encoding }) {
    return _file ? this.readAttachment(_file) : Buffer.from(text || '', encoding === 'base64' ? 'base64' : 'utf8');
  }

  async #sameBody(recorded, headers, body) {
    if (!body || !recorded.postData) return true;
    const bytes = await this.content(recorded.postData);
    if (bytes.equals(body)) return true;
    const [sent, stored] = [boundary(headers), boundary(recorded.headers)];
    return Boolean(sent && stored) && body.toString().replaceAll(sent, '') === bytes.toString().replaceAll(stored, '');
  }

  /** The recorded entry for a request, after its recorded redirects. */
  async find(url, method, headers, body) {
    const sent = new Set(headers.map(({ name, value }) => name.toLowerCase() + ':' + value));
    const score = ({ request }) => request.headers.filter(({ name, value }) => sent.has(name.toLowerCase() + ':' + value)).length;
    const visited = new Set();
    while (true) {
      let best, most = -1;
      for (const entry of this.entries) {
        const { request } = entry;
        if (request.url !== url || request.method !== method) continue;
        if (method === 'POST' && !await this.#sameBody(request, headers, body)) continue;
        const matches = score(entry);
        if (matches > most) [best, most] = [entry, matches];
      }
      if (!best) return;
      if (visited.has(best)) throw new Error('Found redirect cycle for ' + url);
      visited.add(best);
      const { status, headers: received } = best.response;
      const location = findHeader(received, 'location');
      if (![301, 302, 303, 307, 308].includes(status) || !location) return best;
      url = new URL(location, url).href;
      if (method === 'POST' && status <= 302 || status === 303 && method !== 'HEAD') method = 'GET';
    }
  }
}

/** A route handler that answers requests from a HAR file. */
export async function harHandler(path, { notFound = 'abort' } = {}) {
  const archive = await HarArchive.open(resolve(path));
  return async route => {
    const request = route.request();
    let entry, body;
    try {
      entry = await archive.find(request.url(), request.method(), await request.headersArray(), request.postDataBuffer());
      body = entry && await archive.content(entry.response.content);
    } catch { entry = undefined; } // Like a request that was not recorded.
    if (!entry) return notFound === 'abort' ? route.abort() : route.fallback();
    if (entry.request.url !== request.url() && request.isNavigationRequest()) {
      return route[redirectNavigation](entry.request.url);
    }
    const { status, headers } = entry.response;
    if (status === -1) return; // The recording ended before a response, so this request stays open too.
    const values = {};
    for (const { name, value } of headers) {
      if (name.toLowerCase() !== 'set-cookie') values[name] = value;
      else values['set-cookie'] = values['set-cookie'] === undefined ? value : values['set-cookie'] + '\n' + value;
    }
    await route.fulfill({ status, headers: values, body });
  };
}
