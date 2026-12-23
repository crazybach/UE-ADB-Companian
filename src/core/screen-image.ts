import { execFile } from 'child_process'
import zlib from 'zlib'
import { adbArgs } from './adb'

/** A reduced screenshot. The raw frame is packed on the device, which is much faster than a full-size PNG. */
export interface ScreenImage {
  width: number
  height: number
  rgb: Buffer
}

const MAX_WIDTH = 1280
const HEADER_BYTES = 16

/** Averages blocks of pixels of a `screencap` frame: width, height, format and colour space, then RGBA rows. */
export function reduceFrame(frame: Buffer, maxWidth = MAX_WIDTH): ScreenImage {
  const [sourceWidth, sourceHeight] = [frame.readUInt32LE(0), frame.readUInt32LE(4)]
  if (!sourceWidth || !sourceHeight || frame.length < HEADER_BYTES + sourceWidth * sourceHeight * 4) {
    throw new Error('The device did not return a screenshot.')
  }
  const factor = Math.max(1, Math.ceil(sourceWidth / maxWidth))
  const width = Math.floor(sourceWidth / factor)
  const height = Math.floor(sourceHeight / factor)
  const rgb = Buffer.alloc(width * height * 3)
  const area = factor * factor
  for (let y = 0, target = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let red = 0
      let green = 0
      let blue = 0
      for (let row = 0; row < factor; row += 1) {
        let source = HEADER_BYTES + ((y * factor + row) * sourceWidth + x * factor) * 4
        for (let column = 0; column < factor; column += 1, source += 4) {
          red += frame[source]
          green += frame[source + 1]
          blue += frame[source + 2]
        }
      }
      rgb[target++] = red / area
      rgb[target++] = green / area
      rgb[target++] = blue / area
    }
  }
  return { width, height, rgb }
}

export function captureFrame(serial: string): Promise<ScreenImage> {
  return new Promise((resolve, reject) => {
    execFile(
      'adb',
      adbArgs(['exec-out', 'screencap | gzip -1'], serial),
      { encoding: 'buffer', maxBuffer: 100 * 1024 * 1024, timeout: 30_000, windowsHide: true },
      (error, stdout, stderr) => {
        try {
          if (error) throw new Error(stderr.toString('utf-8').trim() || error.message)
          resolve(reduceFrame(zlib.gunzipSync(stdout)))
        } catch (failure) {
          reject(failure)
        }
      },
    )
  })
}

/** Blackens the lowest part of the picture. */
export function clearBottom(image: ScreenImage, share: number): void {
  image.rgb.fill(0, Math.floor(image.height * (1 - share)) * image.width * 3)
}

/** Share of the pixels that are clearly brighter than black. */
export function litShare({ width, height, rgb }: ScreenImage): number {
  let lit = 0
  for (let index = 0; index < rgb.length; index += 3) {
    if (rgb[index] + rgb[index + 1] + rgb[index + 2] > 36) lit += 1
  }
  return lit / (width * height)
}

function chunk(type: string, data: Buffer): Buffer {
  const result = Buffer.alloc(data.length + 12)
  result.writeUInt32BE(data.length, 0)
  result.write(type, 4, 'latin1')
  data.copy(result, 8)
  result.writeUInt32BE(crc32(result.subarray(4, data.length + 8)), data.length + 8)
  return result
}

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  return value >>> 0
})

function crc32(data: Buffer): number {
  let crc = 0xffffffff
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

export function encodePng({ width, height, rgb }: ScreenImage): Buffer {
  const stride = width * 3
  const rows = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y += 1) {
    const target = y * (stride + 1)
    rows[target] = 1 // Each byte is stored as the difference to the pixel on its left.
    for (let x = 0; x < stride; x += 1) {
      const value = rgb[y * stride + x]
      rows[target + 1 + x] = x < 3 ? value : value - rgb[y * stride + x - 3]
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bits per channel
  header[9] = 2 // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0)),
  ])
}
