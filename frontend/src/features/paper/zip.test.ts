import { describe, expect, it } from 'vitest'
import { crc32, zipFiles } from './zip'

describe('zipFiles', () => {
  it('has the standard checksum', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
  })

  it('holds each file where its directory says', async () => {
    const files = { 'paper.tex': 'Café', 'references.bib': '@book{a}' }
    const bytes = await zipFiles(files).arrayBuffer()
    const view = new DataView(bytes)
    const text = (at: number, length: number) =>
      new TextDecoder().decode(new Uint8Array(bytes, at, length))

    // The last 22 bytes say how many files there are and where the directory starts.
    const end = bytes.byteLength - 22
    expect(view.getUint32(end, true)).toBe(0x06054b50)
    const count = view.getUint16(end + 10, true)
    let entry = view.getUint32(end + 16, true)

    const found: Record<string, string> = {}
    for (let index = 0; index < count; index += 1) {
      expect(view.getUint32(entry, true)).toBe(0x02014b50)
      const size = view.getUint32(entry + 24, true)
      const nameLength = view.getUint16(entry + 28, true)
      const file = view.getUint32(entry + 42, true)
      expect(view.getUint32(file, true)).toBe(0x04034b50)
      found[text(entry + 46, nameLength)] = text(file + 30 + nameLength, size)
      entry += 46 + nameLength
    }
    expect(found).toEqual(files)
    expect(entry).toBe(end)
  })
})
