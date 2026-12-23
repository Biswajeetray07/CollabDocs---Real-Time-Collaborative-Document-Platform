/*
 * A small zip file of text files, stored without compression: all that a LaTeX export needs.
 * Layout: https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT
 */

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
  let value = byte
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  }
  return value
})

/** The checksum zip files carry. */
export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

type Field = [value: number, bytes: 2 | 4]

function fieldBytes(fields: Field[]): Uint8Array<ArrayBuffer> {
  const view = new DataView(new ArrayBuffer(fields.reduce((sum, [, bytes]) => sum + bytes, 0)))
  let at = 0
  for (const [value, bytes] of fields) {
    if (bytes === 2) view.setUint16(at, value, true)
    else view.setUint32(at, value, true)
    at += bytes
  }
  return new Uint8Array(view.buffer)
}

/** `files`: the text of each file, by its name. */
export function zipFiles(files: Record<string, string>): Blob {
  const encoder = new TextEncoder()
  const parts: Uint8Array<ArrayBuffer>[] = []
  const directory: Uint8Array<ArrayBuffer>[] = []
  const sizeOf = (list: Uint8Array[]) => list.reduce((sum, { length }) => sum + length, 0)

  for (const [fileName, text] of Object.entries(files)) {
    const name = encoder.encode(fileName)
    const data = encoder.encode(text)
    const offset = sizeOf(parts)
    const shared: Field[] = [
      [20, 2], // version needed to open it
      [0x0800, 2], // names are UTF-8
      [0, 2], // not compressed
      [0, 2], // time: midnight
      [0x21, 2], // date: 1 January 1980, the first there is
      [crc32(data), 4],
      [data.length, 4],
      [data.length, 4],
      [name.length, 2],
      [0, 2], // no extra field
    ]
    parts.push(fieldBytes([[0x04034b50, 4], ...shared]), name, data)
    directory.push(
      fieldBytes([
        [0x02014b50, 4],
        [20, 2], // version that made it
        ...shared,
        [0, 2], // no comment
        [0, 2], // first disk
        [0, 2],
        [0, 4], // no attributes
        [offset, 4],
      ]),
      name,
    )
  }

  const count = Object.keys(files).length
  const end = fieldBytes([
    [0x06054b50, 4],
    [0, 2],
    [0, 2],
    [count, 2],
    [count, 2],
    [sizeOf(directory), 4],
    [sizeOf(parts), 4],
    [0, 2],
  ])
  return new Blob([...parts, ...directory, end], { type: 'application/zip' })
}
