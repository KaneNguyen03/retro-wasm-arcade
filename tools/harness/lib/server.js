// Static file server for dist/, on a free port of the loopback interface.
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".json": "application/json",
};

// Resolves to { url, close, requests } where `requests` lists every request
// served so far as { path, status }. `headersFor(path)` adds headers to a found file.
function serve(root, headersFor = () => ({})) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    if (pathname.endsWith("/")) {
      pathname += "index.html";
    }
    const file = path.join(root, path.normalize(pathname));
    const send = (status, headers, body) => {
      requests.push({ path: pathname, status });
      res.writeHead(status, { "cache-control": "no-store", ...headers });
      res.end(body);
    };
    if (!file.startsWith(root + path.sep)) {
      return send(403, {}, "");
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        return send(404, {}, "");
      }
      send(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", ...headersFor(pathname) }, data);
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}/`,
        requests,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

module.exports = { serve };
