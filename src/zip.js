export const MAX_TEXT_BYTES = 20 * 1024 * 1024;
const MAX_DIRECTORY_BYTES = 32 * 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });
const crcTable = new Uint32Array(256);
for (let index = 0; index < 256; index += 1) {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  crcTable[index] = value >>> 0;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

async function readRange(file, start, length) {
  if (start < 0 || length < 0 || start + length > file.size) {
    throw new Error("The ZIP archive is truncated or has invalid file offsets.");
  }
  const bytes = new Uint8Array(await file.slice(start, start + length).arrayBuffer());
  if (bytes.length !== length) throw new Error("Could not read the complete ZIP entry.");
  return bytes;
}

async function inflate(file, start, compressedSize, expectedSize) {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("This browser cannot unzip files. Use a current browser, or extract and choose activities.csv.");
  }
  let decompressor;
  try {
    decompressor = new DecompressionStream("deflate-raw");
  } catch (error) {
    throw new Error("This browser cannot unzip files. Use a current browser, or extract and choose activities.csv.", { cause: error });
  }
  const reader = file.slice(start, start + compressedSize).stream().pipeThrough(decompressor).getReader();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      length += result.value.length;
      if (length > MAX_TEXT_BYTES || length > expectedSize) {
        await reader.cancel();
        throw new Error("activities.csv expands beyond its declared size or the 20 MB safety limit.");
      }
      chunks.push(result.value);
    }
  } catch (error) {
    throw new Error(`Could not decompress activities.csv: ${error.message}`, { cause: error });
  } finally {
    reader.releaseLock();
  }
  const output = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

export async function readArchiveCsv(file) {
  if (file.size < 22) throw new Error("This is not a complete ZIP archive.");
  const tailSize = Math.min(file.size, 65557);
  const tail = await readRange(file, file.size - tailSize, tailSize);
  const tailView = new DataView(tail.buffer);
  let end = -1;
  for (let offset = tail.length - 22; offset >= 0; offset -= 1) {
    if (tailView.getUint32(offset, true) === 0x06054b50 &&
        offset + 22 + tailView.getUint16(offset + 20, true) === tail.length) {
      end = offset;
      break;
    }
  }
  if (end < 0) throw new Error("Could not find the ZIP directory. Extract the archive and choose activities.csv instead.");
  const entryCount = tailView.getUint16(end + 10, true);
  const directorySize = tailView.getUint32(end + 12, true);
  const directoryOffset = tailView.getUint32(end + 16, true);
  if (tailView.getUint16(end + 4, true) || tailView.getUint16(end + 6, true) ||
      tailView.getUint16(end + 8, true) !== entryCount) {
    throw new Error("Multi-part ZIP archives aren't supported. Extract and choose activities.csv.");
  }
  if (entryCount === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    throw new Error("ZIP64 archives aren't supported. Extract and choose activities.csv.");
  }
  if (directorySize > MAX_DIRECTORY_BYTES ||
      directoryOffset + directorySize > file.size - tailSize + end) {
    throw new Error("The ZIP directory is too large or invalid. Extract and choose activities.csv.");
  }
  const directory = await readRange(file, directoryOffset, directorySize);
  const view = new DataView(directory.buffer);
  const candidates = [];
  let offset = 0;
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > directory.length || view.getUint32(offset, true) !== 0x02014b50) {
      throw new Error("The ZIP directory contains an invalid entry.");
    }
    const nameSize = view.getUint16(offset + 28, true);
    const extraSize = view.getUint16(offset + 30, true);
    const commentSize = view.getUint16(offset + 32, true);
    const next = offset + 46 + nameSize + extraSize + commentSize;
    if (next > directory.length) throw new Error("The ZIP directory is truncated.");
    const nameBytes = directory.subarray(offset + 46, offset + 46 + nameSize);
    const isCsv = nameBytes.length >= 14 &&
      String.fromCharCode(...nameBytes.subarray(-14)).toLowerCase() === "activities.csv";
    if (isCsv) {
      const name = new TextDecoder().decode(nameBytes);
      if (name.replaceAll("\\", "/").split("/").at(-1).toLowerCase() === "activities.csv") {
        candidates.push({
          name,
          flags: view.getUint16(offset + 8, true),
          method: view.getUint16(offset + 10, true),
          crc: view.getUint32(offset + 16, true),
          compressedSize: view.getUint32(offset + 20, true),
          size: view.getUint32(offset + 24, true),
          offset: view.getUint32(offset + 42, true),
        });
      }
    }
    offset = next;
  }
  if (!candidates.length) throw new Error("This ZIP doesn't contain activities.csv. Choose your Strava account archive.");
  if (candidates.length > 1) throw new Error("This ZIP contains several activities.csv files. Extract and choose the correct one.");
  const entry = candidates[0];
  if (entry.flags & 1) throw new Error("Password-protected ZIP files aren't supported. Extract and choose activities.csv.");
  if (entry.size > MAX_TEXT_BYTES || entry.compressedSize > MAX_TEXT_BYTES) {
    throw new Error("activities.csv exceeds the 20 MB safety limit.");
  }
  if (![0, 8].includes(entry.method)) {
    throw new Error("This ZIP compression method isn't supported. Extract and choose activities.csv.");
  }
  const header = await readRange(file, entry.offset, 30);
  const headerView = new DataView(header.buffer);
  if (headerView.getUint32(0, true) !== 0x04034b50 ||
      headerView.getUint16(8, true) !== entry.method ||
      (headerView.getUint16(6, true) & 1)) {
    throw new Error("activities.csv has an invalid ZIP file header.");
  }
  const start = entry.offset + 30 + headerView.getUint16(26, true) + headerView.getUint16(28, true);
  if (start + entry.compressedSize > directoryOffset) {
    throw new Error("activities.csv extends beyond the ZIP data area.");
  }
  const output = entry.method === 0
    ? await readRange(file, start, entry.compressedSize)
    : await inflate(file, start, entry.compressedSize, entry.size);
  if (output.length !== entry.size || crc32(output) !== entry.crc) {
    throw new Error("activities.csv failed its ZIP integrity check. Download the archive again.");
  }
  return decoder.decode(output);
}
