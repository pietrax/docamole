/** Synthetic metadata for parser and packaging tests only. No font binaries are redistributed. */
export function testFont(family = 'Test Sans', selection = 0, rights = 0): Buffer {
  const name = Buffer.from(family, 'utf16le').swap16();
  const names = Buffer.alloc(18);
  names.writeUInt16BE(1, 2);
  names.writeUInt16BE(18, 4);
  names.writeUInt16BE(3, 6);
  names.writeUInt16BE(1, 8);
  names.writeUInt16BE(0x409, 10);
  names.writeUInt16BE(1, 12);
  names.writeUInt16BE(name.length, 14);
  const os2 = Buffer.alloc(78);
  os2.writeUInt16BE(selection, 62);
  os2.writeUInt16BE(rights, 8);
  const head = Buffer.alloc(54);
  head.writeUInt32BE(0x5f0f3cf5, 12);
  const maxp = Buffer.alloc(32);
  maxp.writeUInt16BE(1, 4);
  const hhea = Buffer.alloc(36);
  hhea.writeUInt16BE(1, 34);
  const tables = Object.entries({
    'OS/2': os2, cmap: Buffer.alloc(12), glyf: Buffer.alloc(16), head, hhea, hmtx: Buffer.alloc(4),
    loca: Buffer.alloc(4), maxp, name: Buffer.concat([names, name]),
  });
  const result = Buffer.alloc(12 + 16 * tables.length + tables.reduce((n, [, b]) => n + Math.ceil(b.length / 4) * 4, 0));
  result.writeUInt32BE(0x00010000);
  result.writeUInt16BE(tables.length, 4);
  let start = 12 + 16 * tables.length;
  tables.forEach(([tag, data], index) => {
    const pos = 12 + index * 16;
    result.write(tag, pos, 4, 'ascii');
    result.writeUInt32BE(start, pos + 8);
    result.writeUInt32BE(data.length, pos + 12);
    data.copy(result, start);
    start += Math.ceil(data.length / 4) * 4;
  });
  return result;
}
