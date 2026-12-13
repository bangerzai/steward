// Minimal zip writer (deflate). Usage: node make-zip.mjs <folder> <out.zip>
// Skips the output file itself and any other .zip in the folder.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, basename, resolve } from "node:path";
import { deflateRawSync, crc32 } from "node:zlib";

const [folder, out] = process.argv.slice(2);
const root = resolve(folder);
const top = basename(root);

function walk(dir, rel = "") {
  const found = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const path = rel ? `${rel}/${name}` : name;
    if (statSync(full).isDirectory()) found.push(...walk(full, path));
    else if (!name.endsWith(".zip")) found.push({ full, path: `${top}/${path}` });
  }
  return found;
}

const parts = [];
const central = [];
let offset = 0;
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (12 << 5) | 12;

for (const file of walk(root)) {
  const data = readFileSync(file.full);
  const packed = deflateRawSync(data, { level: 9 });
  const name = Buffer.from(file.path, "utf8");
  const sum = crc32(data);

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x0800, 6);
  local.writeUInt16LE(8, 8);
  local.writeUInt16LE(DOS_TIME, 10);
  local.writeUInt16LE(DOS_DATE, 12);
  local.writeUInt32LE(sum, 14);
  local.writeUInt32LE(packed.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  parts.push(local, name, packed);

  const entry = Buffer.alloc(46);
  entry.writeUInt32LE(0x02014b50, 0);
  entry.writeUInt16LE(20, 4);
  entry.writeUInt16LE(20, 6);
  entry.writeUInt16LE(0x0800, 8);
  entry.writeUInt16LE(8, 10);
  entry.writeUInt16LE(DOS_TIME, 12);
  entry.writeUInt16LE(DOS_DATE, 14);
  entry.writeUInt32LE(sum, 16);
  entry.writeUInt32LE(packed.length, 20);
  entry.writeUInt32LE(data.length, 24);
  entry.writeUInt16LE(name.length, 28);
  entry.writeUInt32LE(offset, 42);
  central.push(entry, name);

  offset += local.length + name.length + packed.length;
}

const centralSize = central.reduce((n, b) => n + b.length, 0);
const count = central.length / 2;
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(count, 8);
end.writeUInt16LE(count, 10);
end.writeUInt32LE(centralSize, 12);
end.writeUInt32LE(offset, 16);

writeFileSync(out, Buffer.concat([...parts, ...central, end]));
console.log(`${out}: ${count} files, ${offset + centralSize + 22} bytes`);
