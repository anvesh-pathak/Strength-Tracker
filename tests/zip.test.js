import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { MAX_TEXT_BYTES, readArchiveCsv } from "../src/zip.js";

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zip(entries, comment = "") {
  const localParts = [];
  const directoryParts = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const content = Buffer.from(entry.content);
    const method = entry.method ?? 8;
    const compressed = method === 8 ? deflateRawSync(content) : content;
    const checksum = entry.crc ?? crc32(content);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(entry.flags ?? 0, 6);
    header.writeUInt16LE(method, 8);
    header.writeUInt32LE(checksum, 14);
    header.writeUInt32LE(compressed.length, 18);
    header.writeUInt32LE(entry.size ?? content.length, 22);
    header.writeUInt16LE(name.length, 26);
    localParts.push(header, name, compressed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(entry.flags ?? 0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(entry.size ?? content.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    directoryParts.push(central, name);
    offset += header.length + name.length + compressed.length;
  }
  const directory = Buffer.concat(directoryParts);
  const commentBytes = Buffer.from(comment);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(commentBytes.length, 20);
  return new Blob([...localParts, directory, end, commentBytes]);
}

test("reads compressed and stored activities.csv entries, including nested exports", async () => {
  const content = "Activity ID,Activity Type\n1,Weight Training\n";
  for (const method of [0, 8]) {
    const archive = zip([{ name: "export/activities.csv", content, method }], "archive comment");
    assert.equal(await readArchiveCsv(archive), content);
  }
});

test("large unrelated activity files aren't read or unpacked", async () => {
  const content = "Activity ID,Activity Type\n1,Weight Training\n";
  const archive = zip([
    { name: "activities/large.fit", content: Buffer.alloc(2 * 1024 * 1024), method: 0 },
    { name: "activities.csv", content },
  ]);
  let bytesRead = 0;
  const selectiveFile = {
    size: archive.size,
    slice(start, end) {
      bytesRead += end - start;
      return archive.slice(start, end);
    },
    arrayBuffer() {
      throw new Error("The entire archive must not be read.");
    },
  };
  assert.equal(await readArchiveCsv(selectiveFile), content);
  assert.ok(bytesRead < 70000, `Read ${bytesRead} bytes, expected under 70 KB`);
});

test("missing or ambiguous activities tables fail with useful errors", async () => {
  await assert.rejects(readArchiveCsv(zip([{ name: "other.csv", content: "data" }])), /doesn't contain activities.csv/);
  await assert.rejects(readArchiveCsv(zip([
    { name: "activities.csv", content: "first" },
    { name: "nested/activities.csv", content: "second" },
  ])), /several activities.csv/);
  await assert.rejects(readArchiveCsv(new Blob(["not a zip"])), /complete ZIP/);
});

test("corrupt, encrypted, oversized, and expansion-mismatched entries aren't imported", async () => {
  await assert.rejects(readArchiveCsv(zip([{ name: "activities.csv", content: "data", crc: 0 }])), /integrity check/);
  await assert.rejects(readArchiveCsv(zip([{ name: "activities.csv", content: "data", flags: 1 }])), /Password-protected/);
  await assert.rejects(readArchiveCsv(zip([{ name: "activities.csv", content: "data", size: MAX_TEXT_BYTES + 1 }])), /20 MB/);
  await assert.rejects(readArchiveCsv(zip([{ name: "activities.csv", content: "data", size: 1 }])), /declared size/);
});
