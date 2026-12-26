import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { buildZip, crc32 } from "../src/export/zip";

/** A tiny independent reader: walks the central directory and checks every file's size and checksum. */
function readZip(zip: Buffer): Map<string, Buffer> {
  const end = zip.length - 22;
  assert.equal(zip.readUInt32LE(end), 0x06054b50, "end record");
  const count = zip.readUInt16LE(end + 10);
  let p = zip.readUInt32LE(end + 16);
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    assert.equal(zip.readUInt32LE(p), 0x02014b50, "central header");
    const method = zip.readUInt16LE(p + 10);
    const crc = zip.readUInt32LE(p + 16);
    const csize = zip.readUInt32LE(p + 20);
    const usize = zip.readUInt32LE(p + 24);
    const nlen = zip.readUInt16LE(p + 28);
    const local = zip.readUInt32LE(p + 42);
    const name = zip.subarray(p + 46, p + 46 + nlen).toString("utf8");
    assert.equal(zip.readUInt32LE(local), 0x04034b50, "local header");
    const dataStart = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(dataStart, dataStart + csize);
    const data = method === 8 ? inflateRawSync(raw) : Buffer.from(raw);
    assert.equal(data.length, usize, `${name} size`);
    assert.equal(crc32(data), crc, `${name} checksum`);
    out.set(name, data);
    p += 46 + nlen;
  }
  return out;
}

// The checksum matches the standard test value.
assert.equal(crc32(Buffer.from("123456789")), 0xcbf43926);

const big = Buffer.from(JSON.stringify(Array.from({ length: 2000 }, (_, i) => ({ id: i, name: "row " + i }))));
const zip = buildZip([
  { name: "README.txt", data: Buffer.from("hello\n") },
  { name: "data/brands.json", data: big },
  { name: "data/empty.json", data: Buffer.alloc(0) },
  { name: "data/ünïcode ✓.json", data: Buffer.from("[]") },
]);
const files = readZip(zip);
assert.deepEqual([...files.keys()], ["README.txt", "data/brands.json", "data/empty.json", "data/ünïcode ✓.json"]);
assert.equal(files.get("README.txt")!.toString(), "hello\n");
assert.deepEqual(files.get("data/brands.json"), big);
assert.equal(files.get("data/empty.json")!.length, 0);
assert.ok(zip.length < big.length, "repeating JSON is actually compressed");

// An empty zip is still a valid zip.
assert.equal(readZip(buildZip([])).size, 0);

// An unzipped export can never write outside its folder.
for (const bad of ["", "/etc/passwd", "../x", "a/../../x", "a\\b", "a\0b"]) {
  assert.throws(() => buildZip([{ name: bad, data: Buffer.from("x") }]), /Unsafe name/, JSON.stringify(bad));
}

console.info("✓ zip tests PASSED");
