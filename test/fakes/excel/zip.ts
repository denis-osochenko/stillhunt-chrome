/** A small ZIP writer on node:zlib, independent of the extension's own. */
import { crc32, deflateRawSync } from "node:zlib";

export interface ZipInput {
  name: string;
  data: string | Uint8Array;
  /** Stored instead of deflated. */
  stored?: boolean;
  flags?: number;
  method?: number;
  crc?: number;
  size?: number;
  /** Writes the sizes behind the data, as streaming writers do. */
  descriptor?: boolean;
}

export function makeZip(
  inputs: readonly ZipInput[],
  opts: { comment?: string; disk?: number; count?: number } = {},
): Uint8Array {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const i of inputs) {
    const data = Buffer.from(i.data);
    const packed = i.stored ? data : deflateRawSync(data);
    const name = Buffer.from(i.name);
    const flags = (i.flags ?? 0) | (i.descriptor ? 8 : 0);
    const method = i.method ?? (i.stored ? 0 : 8);
    const crc = i.crc ?? crc32(data);
    const size = i.size ?? data.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0x6000, 10);
    local.writeUInt16LE(0x5a21, 12);
    if (!i.descriptor) {
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(packed.length, 18);
      local.writeUInt32LE(size, 22);
    }
    local.writeUInt16LE(name.length, 26);
    const tail = Buffer.alloc(i.descriptor ? 16 : 0);
    if (i.descriptor) {
      tail.writeUInt32LE(0x08074b50, 0);
      tail.writeUInt32LE(crc, 4);
      tail.writeUInt32LE(packed.length, 8);
      tail.writeUInt32LE(size, 12);
    }
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(flags, 8);
    head.writeUInt16LE(method, 10);
    head.writeUInt16LE(0x6000, 12);
    head.writeUInt16LE(0x5a21, 14);
    head.writeUInt32LE(crc, 16);
    head.writeUInt32LE(packed.length, 20);
    head.writeUInt32LE(size, 24);
    head.writeUInt16LE(name.length, 28);
    head.writeUInt32LE(offset, 42);
    central.push(head, name);
    locals.push(local, name, packed, tail);
    offset += 30 + name.length + packed.length + tail.length;
  }
  const directory = Buffer.concat(central);
  const comment = Buffer.from(opts.comment ?? "");
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(opts.disk ?? 0, 4);
  end.writeUInt16LE(opts.count ?? inputs.length, 8);
  end.writeUInt16LE(opts.count ?? inputs.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(comment.length, 20);
  return new Uint8Array(Buffer.concat([...locals, directory, end, comment]));
}
