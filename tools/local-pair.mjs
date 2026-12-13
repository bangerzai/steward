// Serves the two sites on this computer as two different sites, for checks before anything
// is published:
//   steward/    at http://steward.localhost:8080
//   demo-cafe/  at http://cafe.localhost:8081
// Text responses have the two public origins rewritten to these local ones, so the source
// files keep their production addresses. No Content-Security-Policy is sent.
// Run from the repository root:  node tools/local-pair.mjs
// Stop it with Ctrl+C. It listens on the loopback addresses only and uses no dependencies.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The two sites: folder, port, local origin and the public origin it stands in for. */
export const SITES = [
  { folder: "steward", port: 8080, local: "http://steward.localhost:8080", public: "https://steward-home.pages.dev" },
  { folder: "demo-cafe", port: 8081, local: "http://cafe.localhost:8081", public: "https://saffron-table-demo-87x.pages.dev" },
];

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".hocon": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

const TEXT = new Set([".html", ".js", ".mjs", ".json", ".css", ".txt", ".md", ".hocon", ".svg", ".webmanifest"]);

/**
 * Put the local origins in place of the public ones.
 *
 * :param text: A text response.
 * :return: The text with both public origins rewritten.
 */
export function rewrite(text) {
  let out = text;
  for (const site of SITES) {
    out = out.split(site.public).join(site.local);
  }
  return out;
}

/**
 * Find the file for a request path inside a site's folder, or null.
 *
 * :param folder: The site's folder.
 * :param urlPath: The request's path.
 * :return: The file path, or null when there is none or it is outside the folder.
 */
function fileFor(folder, urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split("?")[0]);
  } catch {
    return null;
  }
  const base = path.join(ROOT, folder);
  let file = path.normalize(path.join(base, decoded));
  if (file !== base && !file.startsWith(base + path.sep)) {
    return null;
  }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
    file = path.join(file, "index.html");
  }
  if (!fs.existsSync(file) && fs.existsSync(`${file}.html`)) {
    file = `${file}.html`;
  }
  return fs.existsSync(file) && fs.statSync(file).isFile() ? file : null;
}

/**
 * :param site: One of SITES.
 * :return: The request handler for that site.
 */
function handler(site) {
  return (req, res) => {
    const file = fileFor(site.folder, req.url || "/");
    if (!file) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      res.end("Not found");
      return;
    }
    const ext = path.extname(file).toLowerCase();
    const headers = { "Content-Type": TYPES[ext] || "application/octet-stream", "Cache-Control": "no-store" };
    let body = fs.readFileSync(file);
    if (TEXT.has(ext)) {
      body = Buffer.from(rewrite(body.toString("utf8")), "utf8");
    }
    res.writeHead(200, headers);
    res.end(req.method === "HEAD" ? undefined : body);
  };
}

/**
 * Start both sites on 127.0.0.1 and ::1.
 *
 * :return: A promise of the servers.
 */
export async function start() {
  const servers = [];
  for (const site of SITES) {
    for (const host of ["127.0.0.1", "::1"]) {
      const server = http.createServer(handler(site));
      try {
        await new Promise((resolve, reject) => {
          server.once("error", reject);
          server.listen(site.port, host, resolve);
        });
        servers.push(server);
      } catch (error) {
        if (host === "127.0.0.1") {
          throw new Error(`Cannot listen on ${host}:${site.port}: ${error.message}`);
        }
      }
    }
    console.log(`${site.folder}/ at ${site.local}/ (stands in for ${site.public})`);
  }
  return servers;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(ROOT, "tools", "local-pair.mjs")) {
  await start();
  console.log("Serving. Press Ctrl+C to stop.");
}
