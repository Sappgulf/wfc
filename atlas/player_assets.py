"""Decode WFC's unfiltered RGB PNGs for thumbnails and render checks."""
import struct
import zlib

SIGNATURE = b"\x89PNG\r\n\x1a\n"
COLS = 8
ROWS = 4
GROW_FRAMES = 8


class Sheet:
    def __init__(self, data):
        if not data.startswith(SIGNATURE):
            raise ValueError("Expected a PNG animation sheet")
        width, height, depth, color, compression, filter_method, interlace =             struct.unpack_from(">IIBBBBB", data, 16)
        if color not in (2, 3) or (depth, compression, filter_method, interlace) != (8, 0, 0, 0):
            raise ValueError("Expected a WFC RGB or indexed sheet")
        self.channels = 1 if color == 3 else 3
        palette = b""
        if width <= 0 or height <= 0 or width % COLS or height % ROWS:
            raise ValueError("The sheet does not fit the player grid")
        chunks = []
        offset = 8
        while offset < len(data):
            size, name = struct.unpack_from(">I4s", data, offset)
            chunk_data = data[offset + 8:offset + 8 + size]
            if name == b"IDAT":
                chunks.append(chunk_data)
            if name == b"PLTE":
                palette = chunk_data
            offset += size + 12
        self.raw = zlib.decompress(b"".join(chunks))
        self.width = width // COLS
        self.height = height // ROWS
        self.stride = width * self.channels + 1
        self.palette = tuple(palette[i:i + 3] for i in range(0, len(palette), 3))
        if self.channels == 1 and not 1 <= len(self.palette) <= 256:
            raise ValueError("Invalid PNG palette")
        if len(self.raw) != height * self.stride or any(self.raw[::self.stride]):
            raise ValueError("Unsupported PNG scanline filters")

    def frame(self, index):
        if not 0 <= index < COLS * ROWS:
            raise ValueError("Frame index is outside the sheet")
        top, left = divmod(index, COLS)
        row = self.width * self.channels
        origin = top * self.height * self.stride + left * row + 1
        pixels = b"".join(
            self.raw[offset:offset + row]
            for offset in range(origin, origin + self.height * self.stride, self.stride)
        )
        if self.channels == 3:
            return pixels
        return b"".join(map(self.palette.__getitem__, pixels))

    def thumbnail(self, index=20, width=96, height=54):
        frame = self.frame(index)
        rows = []
        for y in range(height):
            source = (y * self.height // height) * self.width * 3
            pixels = []
            for x in range(width):
                offset = source + (x * self.width // width) * 3
                pixels.append(frame[offset:offset + 3])
            rows.append(b"\x00" + b"".join(pixels))

        def chunk(name, data):
            return (struct.pack(">I", len(data)) + name + data +
                    struct.pack(">I", zlib.crc32(name + data)))

        return (SIGNATURE + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)) +
                chunk(b"IDAT", zlib.compress(b"".join(rows))) + chunk(b"IEND", b""))
