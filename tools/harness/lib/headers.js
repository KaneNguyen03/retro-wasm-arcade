"use strict";

/** Reads a Cloudflare Pages `_headers` file and returns the headers it gives a path, names in lower case. */
function headersOf(text) {
  const rules = [];
  for (const line of text.split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      if (!/^\/[\w./*-]*$/.test(line)) throw new Error(`_headers: a path this reader does not know: ${line}`);
      rules.push({ path: new RegExp(`^${line.replace(/[.]/g, "\\.").replace(/\*/g, ".*")}$`), set: [] });
      continue;
    }
    const [, name, value] = /^\s+([\w-]+):\s*(.+?)\s*$/.exec(line) || [];
    if (!name || !rules.length) throw new Error(`_headers: a line this reader does not know: ${line}`);
    rules.at(-1).set.push([name.toLowerCase(), value]);
  }
  return (pathname) => {
    const headers = {};
    for (const [name, value] of rules.filter((rule) => rule.path.test(pathname)).flatMap((rule) => rule.set)) headers[name] = name in headers ? `${headers[name]}, ${value}` : value;
    return headers;
  };
}

module.exports = { headersOf };
