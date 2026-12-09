#!/usr/bin/env python3
"""Read NoLifeNx files without the C++ client.

    python3 nxread.py list String.nx Skill.img
    python3 nxread.py get  String.nx Skill.img/23101001/name
    python3 nxread.py png  Skill.nx 2310.img/skill/23101001/icon out.png

Header layout (packed, from web-client/src/nlnx/file_impl.hpp):
    u32 magic, u32 node_count, u64 node_offset,
    u32 string_count, u64 string_offset,
    u32 bitmap_count, u64 bitmap_offset,
    u32 audio_count, u64 audio_offset

Node (20 bytes, node_impl.hpp): u32 name, u32 children, u16 num, u16 type,
then 8 payload bytes (int64/double/string index/vector/bitmap/audio).
Children are a contiguous run of `num` nodes starting at `children`.
"""
import ctypes
import mmap
import struct
import sys
import zlib

TYPES = {0: "none", 1: "int", 2: "real", 3: "string", 4: "vector", 5: "bitmap", 6: "audio"}


class Nx:
    def __init__(self, path):
        self.fh = open(path, "rb")
        self.data = mmap.mmap(self.fh.fileno(), 0, access=mmap.ACCESS_READ)
        (self.magic, self.node_count, self.node_offset, self.string_count, self.string_offset,
         self.bitmap_count, self.bitmap_offset, self.audio_count, self.audio_offset) = struct.unpack_from(
            "<IIQIQIQIQ", self.data, 0)

    def node(self, index):
        off = self.node_offset + index * 20
        name, children, num, ntype = struct.unpack_from("<IIHH", self.data, off)
        payload = self.data[off + 12:off + 20]
        return name, children, num, ntype, payload

    def string(self, index):
        (off,) = struct.unpack_from("<Q", self.data, self.string_offset + index * 8)
        (length,) = struct.unpack_from("<H", self.data, off)
        return self.data[off + 2:off + 2 + length].decode("utf-8", "replace")

    def value(self, index):
        name, children, num, ntype, payload = self.node(index)
        if ntype == 1:
            return struct.unpack("<q", payload)[0]
        if ntype == 2:
            return struct.unpack("<d", payload)[0]
        if ntype == 3:
            return self.string(struct.unpack_from("<I", payload, 0)[0])
        if ntype == 4:
            return struct.unpack("<ii", payload)
        if ntype == 5:
            return struct.unpack_from("<IHH", payload, 0)
        if ntype == 6:
            return struct.unpack_from("<II", payload, 0)
        return None

    def children(self, index):
        name, children, num, ntype, payload = self.node(index)
        return [(children + i, self.string(self.node(children + i)[0])) for i in range(num)]

    def resolve(self, path):
        index = 0
        for part in [p for p in path.split("/") if p]:
            found = None
            for child, cname in self.children(index):
                if cname == part:
                    found = child
                    break
            if found is None:
                return None
            index = found
        return index

    def bitmap_png(self, index):
        _, _, _, ntype, payload = self.node(index)
        if ntype != 5:
            return None
        bmp_index, width, height = struct.unpack_from("<IHH", payload, 0)
        (offset,) = struct.unpack_from("<Q", self.data, self.bitmap_offset + bmp_index * 8)
        length = width * height * 4
        # LZ4 blocks are a little longer than the raw pixels for tiny images
        # (a 1x1 canvas has a 5 byte block), so hand over a few extra bytes.
        src = self.data[offset + 4:offset + 4 + length + 32]
        raw = zlib_lz4(src, length)
        if raw is None or len(raw) != length:
            return None
        # The game keeps every canvas as BGRA. A PNG holds RGBA, so swap the
        # red and blue bytes; without this the brown dirt comes out blue.
        pixels = bytearray(raw)
        pixels[0::4], pixels[2::4] = pixels[2::4], pixels[0::4]
        raw = bytes(pixels)
        rows = b"".join(b"\x00" + raw[y * width * 4:(y + 1) * width * 4] for y in range(height))
        return png(width, height, rows)


def zlib_lz4(src, out_len):
    for lib in ("liblz4.so.1", "liblz4.so", "/workspace/homes/e9da1c116526f674f46b0a84/tools/mysql/lib/liblz4.so.1"):
        try:
            lz4 = ctypes.CDLL(lib)
        except OSError:
            continue
        lz4.LZ4_decompress_safe.restype = ctypes.c_int
        out = ctypes.create_string_buffer(out_len)
        n = lz4.LZ4_decompress_safe(src, out, len(src), out_len)
        if n < 0:
            n = lz4.LZ4_decompress_safe_partial(src, out, len(src), out_len, out_len)
        return out.raw[:n] if n > 0 else None
    return None


def png(width, height, rows):
    def chunk(tag, body):
        return struct.pack(">I", len(body)) + tag + body + struct.pack(">I", zlib.crc32(tag + body) & 0xFFFFFFFF)
    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b""))


def main():
    command, path = sys.argv[1], sys.argv[2]
    nx = Nx(path)
    if command == "list":
        index = nx.resolve(sys.argv[3]) if len(sys.argv) > 3 else 0
        if index is None:
            raise SystemExit("path not found")
        for child, name in nx.children(index):
            value = nx.value(child)
            print("%-22s %-7s %s" % (name, TYPES[nx.node(child)[3]], value))
    elif command == "get":
        index = nx.resolve(sys.argv[3])
        if index is None:
            raise SystemExit("path not found")
        print(nx.value(index))
    elif command == "png":
        index = nx.resolve(sys.argv[3])
        if index is None:
            raise SystemExit("path not found")
        data = nx.bitmap_png(index)
        if data is None:
            raise SystemExit("not a bitmap")
        open(sys.argv[4], "wb").write(data)
        print("wrote", sys.argv[4], len(data), "bytes")
    else:
        raise SystemExit("usage: nxread.py list|get|png <file.nx> <path> [out]")


if __name__ == "__main__":
    main()
