#!/usr/bin/env python3
"""Merge two NoLifeNx files into one, keeping every image from both.

The browser client reads one `.nx` per game file, so a modern asset set (v154)
silently drops everything the v83 server still refers to: the maps, NPCs and
reactors that later versions deleted. This writes a third file that is the
union of both trees, with `--base` winning wherever a name exists in both.

    python3 scripts/nxmerge.py --base Map.nx --fill Map-v83.nx --out Map.merged.nx

Layout, from web-client/src/nlnx:

    header        52 bytes: magic, node count/offset, string count/offset,
                  bitmap count/offset, audio count/offset (u32/u64, packed)
    node table    node_count * 20 bytes: u32 name string index, u32 first child
                  node index, u16 child count, u16 type, then 8 payload bytes
    string table  string_count * u64 offsets; a string is u16 length + utf8
    bitmap table  bitmap_count * u64 offsets; a bitmap is u32 compressed length
                  followed by that many LZ4 bytes
    audio table   audio_count * u64 offsets; audio is raw bytes, its length is
                  in the referring node's payload

Node, string and bitmap indexes are rebuilt by this tool; bitmap and audio
payloads are copied byte for byte so their compression stays valid.
"""

import argparse
import mmap
import os
import struct
import sys
from collections import deque

NODE_SIZE = 20
HEADER_SIZE = 64  # 52 bytes of header, the rest is padding NoLifeNx leaves

TYPE_NONE, TYPE_INT, TYPE_REAL, TYPE_STRING, TYPE_VECTOR, TYPE_BITMAP, TYPE_AUDIO = range(7)


class Source:
    """One input file, read through a memory map."""

    def __init__(self, path, rank):
        self.path = path
        self.rank = rank  # 0 for --base, 1 for --fill: part of the string key
        self.handle = open(path, "rb")
        self.data = mmap.mmap(self.handle.fileno(), 0, access=mmap.ACCESS_READ)
        (self.magic, self.node_count, self.node_offset, self.string_count, self.string_offset,
         self.bitmap_count, self.bitmap_offset, self.audio_count, self.audio_offset) = \
            struct.unpack_from("<IIQIQIQIQ", self.data, 0)
        if self.magic != 0x34474B50:
            raise SystemExit("%s is not a PKG4 NX file" % path)
        self.size = os.path.getsize(path)
        self._names = {}
        self._bitmap_offsets = None
        self._audio_offsets = None

    def node(self, index):
        if not 0 <= index < self.node_count:
            raise SystemExit("%s: node index %r is out of range" % (self.path, index))
        offset = self.node_offset + index * NODE_SIZE
        name, children, count, ntype = struct.unpack_from("<IIHH", self.data, offset)
        return name, children, count, ntype, offset

    def child_indexes(self, index):
        _, children, count, _, _ = self.node(index)
        return range(children, children + count)

    def string_bytes(self, index):
        offset = struct.unpack_from("<Q", self.data, self.string_offset + index * 8)[0]
        length = struct.unpack_from("<H", self.data, offset)[0]
        return self.data[offset + 2:offset + 2 + length]

    def name(self, index):
        cached = self._names.get(index)
        if cached is None:
            cached = self.string_bytes(index).decode("utf-8", "replace")
            self._names[index] = cached
        return cached

    def bitmap_offsets(self):
        if self._bitmap_offsets is None:
            self._bitmap_offsets = [
                struct.unpack_from("<Q", self.data, self.bitmap_offset + i * 8)[0]
                for i in range(self.bitmap_count)
            ]
        return self._bitmap_offsets

    def audio_offsets(self):
        if self._audio_offsets is None:
            self._audio_offsets = [
                struct.unpack_from("<Q", self.data, self.audio_offset + i * 8)[0]
                for i in range(self.audio_count)
            ]
        return self._audio_offsets

    def bitmap_blob(self, index):
        """(offset, length) of the u32 length prefix plus the compressed bytes."""
        offset = self.bitmap_offsets()[index]
        length = struct.unpack_from("<I", self.data, offset)[0]
        end = offset + 4 + length
        if end > self.size:
            raise SystemExit("%s: bitmap %d runs past the end of the file" % (self.path, index))
        return offset, 4 + length


class Output:
    """Collects the merged file: nodes and strings in memory, blobs on disk."""

    def __init__(self, blob_path, node_capacity):
        # Preallocated: growing a 400 MB bytearray node by node reallocates it
        # over and over, which dominated the run time.
        self.nodes = bytearray(node_capacity * NODE_SIZE)
        self.used = 0
        self.strings = bytearray()
        self.string_offsets = []
        self.string_index = {}  # (source rank, string index) -> new index
        self.bitmap_offsets = []  # relative to the start of the blob section
        self.bitmap_index = {}
        self.audio_offsets = []
        self.audio_index = {}
        self.blob_path = blob_path
        self.blobs = open(blob_path, "wb", buffering=1 << 22)
        self.blob_pos = 0

    def string(self, source, index):
        key = (source.rank, index)
        new = self.string_index.get(key)
        if new is None:
            new = len(self.string_offsets)
            self.string_index[key] = new
            self.string_offsets.append(len(self.strings))
            raw = source.string_bytes(index)
            self.strings += struct.pack("<H", len(raw)) + raw
        return new

    def _blob(self, source, offset, length, table):
        table.append(self.blob_pos)
        self.blobs.write(source.data[offset:offset + length])
        self.blob_pos += length
        return len(table) - 1

    def bitmap(self, source, index):
        key = (source.rank, index)
        new = self.bitmap_index.get(key)
        if new is None:
            offset, length = source.bitmap_blob(index)
            new = self._blob(source, offset, length, self.bitmap_offsets)
            self.bitmap_index[key] = new
        return new

    def audio(self, source, index, length):
        key = (source.rank, index)
        new = self.audio_index.get(key)
        if new is None:
            offset = source.audio_offsets()[index]
            if not 0 < length <= source.size - offset:
                # No node told us the length: take everything up to the next blob.
                ends = sorted(set(source.audio_offsets()) | {source.size})
                following = [end for end in ends if end > offset]
                length = (following[0] if following else source.size) - offset
            new = self._blob(source, offset, length, self.audio_offsets)
            self.audio_index[key] = new
        return new


def build(out, base, fill):
    """Write the merged tree breadth first.

    NoLifeNx addresses a node's children as one contiguous run of node records,
    so the table is laid out level by level: every node's children are written
    together and their own children come later. A parent is patched with the
    position of its run once that run is written. Matching children are paired
    by name, which is what lets the two trees merge all the way down.
    """
    nodes = out.nodes
    pack = struct.pack_into
    queue = deque([(0, 0, 0)])  # byte position, base index, fill index
    out.used = NODE_SIZE  # slot 0 is the root record, written first

    while queue:
        position, base_index, fill_index = queue.popleft()
        source, node_index = (base, base_index) if base_index is not None else (fill, fill_index)
        name_index, _, _, ntype, offset = source.node(node_index)
        payload = source.data[offset + 12:offset + 20]

        name = out.string(source, name_index)
        if ntype == TYPE_STRING:
            value = struct.unpack_from("<I", payload)[0]
            payload = struct.pack("<I", out.string(source, value)) + b"\0" * 4
        elif ntype == TYPE_BITMAP:
            bitmap, width, height = struct.unpack_from("<IHH", payload)
            payload = struct.pack("<IHH", out.bitmap(source, bitmap), width, height)
        elif ntype == TYPE_AUDIO:
            audio, length = struct.unpack_from("<II", payload)
            payload = struct.pack("<II", out.audio(source, audio, length), length)
        if len(payload) != 8:
            raise SystemExit("%s: node %d has a %d byte payload"
                             % (source.path, node_index, len(payload)))

        children = []
        if base_index is not None:
            matching = {}
            if fill_index is not None:
                for child in fill.child_indexes(fill_index):
                    matching[fill.name(fill.node(child)[0])] = child
            for child in base.child_indexes(base_index):
                # pop, so a name that appears twice cannot pick up the same
                # fill subtree twice
                children.append((child, matching.pop(base.name(base.node(child)[0]), None)))
            for child in matching.values():
                children.append((None, child))
        else:
            for child in fill.child_indexes(fill_index):
                children.append((None, child))

        if len(children) > 0xFFFF:
            raise SystemExit("%s: %d children do not fit the format" % (source.path, len(children)))
        first_child = out.used // NODE_SIZE
        pack("<IIHH", nodes, position, name, first_child if children else 0,
             len(children), ntype)
        pack("<8s", nodes, position + 12, payload)

        if out.used + NODE_SIZE * len(children) > len(nodes):
            nodes.extend(bytearray(NODE_SIZE * len(children) * 2))
        for child_base, child_fill in children:
            queue.append((out.used, child_base, child_fill))
            out.used += NODE_SIZE


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base", required=True, help="file whose data wins")
    parser.add_argument("--fill", required=True, help="file that only adds missing images")
    parser.add_argument("--out", required=True)
    parser.add_argument("--keep-blobs", action="store_true", help="keep the temporary blob file")
    args = parser.parse_args()

    base = Source(args.base, 0)
    fill = Source(args.fill, 1)
    print("base %s: %d nodes, %d strings, %d bitmaps"
          % (args.base, base.node_count, base.string_count, base.bitmap_count), flush=True)
    print("fill %s: %d nodes, %d strings, %d bitmaps"
          % (args.fill, fill.node_count, fill.string_count, fill.bitmap_count), flush=True)

    blob_path = args.out + ".blobs"
    out = Output(blob_path, base.node_count + fill.node_count)
    build(out, base, fill)
    out.blobs.close()
    del out.nodes[out.used:]
    node_count = len(out.nodes) // NODE_SIZE

    node_offset = HEADER_SIZE
    string_table_offset = node_offset + len(out.nodes)
    string_offset = string_table_offset + len(out.string_offsets) * 8
    bitmap_table_offset = string_offset + len(out.strings)
    audio_table_offset = bitmap_table_offset + len(out.bitmap_offsets) * 8
    blob_offset = audio_table_offset + len(out.audio_offsets) * 8

    header = struct.pack(
        "<IIQIQIQIQ",
        0x34474B50,
        node_count, node_offset,
        len(out.string_offsets), string_table_offset,
        len(out.bitmap_offsets), bitmap_table_offset,
        len(out.audio_offsets), audio_table_offset,
    )
    header += b"\0" * (HEADER_SIZE - len(header))

    def table(offsets):
        return b"".join(struct.pack("<Q", blob_offset + offset) for offset in offsets)

    string_table = b"".join(struct.pack("<Q", string_offset + offset)
                            for offset in out.string_offsets)
    bitmap_table = table(out.bitmap_offsets)
    audio_table = table(out.audio_offsets)

    with open(args.out, "wb", buffering=1 << 22) as output:
        output.write(header)
        output.write(out.nodes)
        output.write(string_table)
        output.write(out.strings)
        output.write(bitmap_table)
        output.write(audio_table)
        written = output.tell()
        if written != blob_offset:
            raise SystemExit("section layout mismatch: header said %d, wrote %d"
                             % (blob_offset, written))
        with open(blob_path, "rb") as blobs:
            while True:
                chunk = blobs.read(1 << 23)
                if not chunk:
                    break
                output.write(chunk)

    if not args.keep_blobs:
        os.remove(blob_path)

    print("wrote %s: %d nodes (%d new from fill), %d strings, %d bitmaps, %d audio"
          % (args.out, node_count, node_count - base.node_count, len(out.string_offsets),
             len(out.bitmap_offsets), len(out.audio_offsets)), flush=True)
    print("size %d bytes (base %d, fill %d)" % (os.path.getsize(args.out), base.size, fill.size))


if __name__ == "__main__":
    sys.exit(main())
