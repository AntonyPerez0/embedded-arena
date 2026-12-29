/** The regular files of an uncompressed tar archive, by path. Long names in the ustar prefix field and in pax headers are supported. */
export function readTar(tar: Uint8Array): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  const text = new TextDecoder();
  const field = (at: number, length: number) => text.decode(tar.subarray(at, at + length)).replace(/\0.*$/s, "");
  let longName = "";
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0; ) {
    const size = parseInt(field(at + 124, 12), 8) || 0;
    const type = String.fromCharCode(tar[at + 156]);
    const body = tar.subarray(at + 512, at + 512 + size);
    if (type === "L") longName = text.decode(body).replace(/\0.*$/s, "");
    else if (type === "x") longName = /\d+ path=(.*)\n/.exec(text.decode(body))?.[1] ?? "";
    else {
      const prefix = field(at + 345, 155);
      const name = longName || (prefix ? `${prefix}/` : "") + field(at, 100);
      if (type === "0" || type === "\0") files.set(name.replace(/^\.\//, ""), body);
      longName = "";
    }
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}
