#!/usr/bin/env python3
"""Pull single files out of a split (multi-part) ZIP hosted on archive.org.

The GMS setups are WinZip split archives: MSSetupv154.exe + .z01 ... .z04. The
concatenation of those parts is one normal ZIP stream, so the central directory
at the end describes every file. This script reads that directory with HTTP
range requests and then fetches only the bytes of the file you asked for.

    python3 wzpick.py list Skill String
    python3 wzpick.py get Skill.wz ../downloads/v154full/Skill.wz
"""
import os
import struct
import subprocess
import sys
import zlib

BASE = "https://archive.org/download/GMSSetup146-157/GMS0154/"
PARTS = [
    ("MSSetupv154.exe", 1681066773),
    ("MSSetupv154.z01", 1677594135),
    ("MSSetupv154.z02", 1677623272),
    ("MSSetupv154.z03", 1677465415),
    ("MSSetupv154.z04", 85302531),
]
STARTS = []
_offset = 0
for _name, _size in PARTS:
    STARTS.append(_offset)
    _offset += _size
TOTAL = _offset


def fetch(off, n):
    """Read n bytes at absolute offset off, across part boundaries."""
    out = bytearray()
    while n > 0:
        index = max(i for i in range(len(PARTS)) if STARTS[i] <= off)
        within = off - STARTS[index]
        take = min(n, PARTS[index][1] - within)
        result = subprocess.run(
            ["curl", "-sS", "-L", "--max-time", "180", "-r",
             "%d-%d" % (within, within + take - 1), BASE + PARTS[index][0]],
            capture_output=True,
        )
        if result.returncode != 0:
            raise SystemExit("curl failed: " + result.stderr.decode("utf-8", "replace"))
        data = result.stdout
        if len(data) != take:
            raise SystemExit("short read: wanted %d, got %d" % (take, len(data)))
        out += data
        off += take
        n -= take
    return bytes(out)


def central_directory():
    tail = fetch(TOTAL - 70000, 70000)
    at = tail.rfind(b"PK\x05\x06")
    if at < 0:
        raise SystemExit("no end-of-central-directory record")
    count, cd_size, cd_off = struct.unpack_from("<HII", tail, at + 10)
    # WinZip splits store offsets relative to the part that holds the record.
    if cd_off + cd_size <= PARTS[-1][1] and STARTS[-1] + cd_off + cd_size == TOTAL - 22:
        cd_off += STARTS[-1]
    if cd_size == 0xFFFFFFFF or cd_off == 0xFFFFFFFF:
        loc = tail.rfind(b"PK\x06\x07")
        if loc < 0:
            raise SystemExit("zip64 locator missing")
        (eocd64_off,) = struct.unpack_from("<Q", tail, loc + 8)
        eocd64 = fetch(eocd64_off, 56)
        count, cd_size, cd_off = struct.unpack_from("<QQQ", eocd64, 32)
    return fetch(cd_off, cd_size), count


def entries():
    blob, count = central_directory()
    pos = 0
    while pos < len(blob) - 4 and blob[pos:pos + 4] == b"PK\x01\x02":
        (method,) = struct.unpack_from("<H", blob, pos + 10)
        csize, usize = struct.unpack_from("<II", blob, pos + 20)
        nlen, elen, clen = struct.unpack_from("<HHH", blob, pos + 28)
        (lho,) = struct.unpack_from("<I", blob, pos + 42)
        name = blob[pos + 46:pos + 46 + nlen].decode("cp437")
        extra = blob[pos + 46 + nlen:pos + 46 + nlen + elen]
        if 0xFFFFFFFF in (csize, usize, lho):
            i = 0
            while i + 4 <= len(extra):
                tag, size = struct.unpack_from("<HH", extra, i)
                if tag == 0x0001:
                    body = extra[i + 4:i + 4 + size]
                    vals = list(struct.unpack_from("<" + "Q" * (len(body) // 8), body))
                    k = 0
                    if usize == 0xFFFFFFFF:
                        usize = vals[k]; k += 1
                    if csize == 0xFFFFFFFF:
                        csize = vals[k]; k += 1
                    if lho == 0xFFFFFFFF:
                        lho = vals[k]; k += 1
                i += 4 + size
        yield name, method, csize, usize, lho
        pos += 46 + nlen + elen + clen


_stub = None


def stub_offset():
    """Offset of the zip data inside the self-extracting first part.

    The first part is an .exe, so every offset the central directory stores for
    entries that live in it is relative to where its zip stream starts, after
    the stub. Find that by locating the first local header whose name is one of
    the archive's entries.
    """
    global _stub
    if _stub is not None:
        return _stub
    all_entries = {entry[0]: entry for entry in entries()}
    step = 512 * 1024
    base = 0
    while base < 8 * 1024 * 1024:
        blob = fetch(base, step + 64)
        at = blob.find(b"PK\x03\x04")
        while at >= 0:
            off = base + at
            try:
                header = fetch(off, 30)
                nlen = struct.unpack_from("<H", header, 26)[0]
                if 0 < nlen < 200:
                    found = fetch(off + 30, nlen).decode("cp437", "replace")
                    if found in all_entries:
                        _stub = off - all_entries[found][4]
                        return _stub
            except SystemExit:
                pass
            at = blob.find(b"PK\x03\x04", at + 4)
        base += step
    raise SystemExit("zip data start not found")


def absolute_header(entry):
    """Find where a split archive's local header really starts."""
    name, method, csize, usize, lho = entry
    candidates = [stub_offset() + lho]
    candidates += [start + lho for start in STARTS[1:]]
    for off in candidates:
        header = fetch(off, 30)
        if header[:4] != b"PK\x03\x04":
            continue
        nlen = struct.unpack_from("<H", header, 26)[0]
        if fetch(off + 30, nlen).decode("cp437", "replace") == name:
            return off
    raise SystemExit("local header not found for " + name)


def local_data(entry, out_path):
    name, method, csize, usize, lho = entry
    lho = absolute_header(entry)
    header = fetch(lho, 30)
    nlen, elen = struct.unpack_from("<HH", header, 26)
    data_off = lho + 30 + nlen + elen
    print("%s: %d bytes compressed, offset %d, method %d" % (name, csize, data_off, method))
    inflater = zlib.decompressobj(-15) if method == 8 else None
    written = 0
    with open(out_path, "wb") as fh:
        done = 0
        while done < csize:
            chunk = min(8 << 20, csize - done)
            data = fetch(data_off + done, chunk)
            done += chunk
            if inflater is not None:
                data = inflater.decompress(data)
            fh.write(data)
            written += len(data)
            print("  in %d/%d, out %d" % (done, csize, written), flush=True)
    print("wrote", out_path, written, "bytes")


def main():
    command = sys.argv[1] if len(sys.argv) > 1 else "list"
    if command == "list":
        wanted = [w.lower() for w in sys.argv[2:]]
        for entry in entries():
            name = entry[0]
            if not wanted or any(w in name.lower() for w in wanted):
                print("%-28s %12d  method=%d" % (name, entry[3], entry[1]))
        return
    if command == "get":
        target = sys.argv[2]
        out_path = sys.argv[3] if len(sys.argv) > 3 else os.path.basename(target)
        for entry in entries():
            if entry[0].lower() == target.lower():
                local_data(entry, out_path)
                return
        raise SystemExit("not in archive: " + target)
    raise SystemExit("usage: wzpick.py list [filter] | get <name> [out]")


if __name__ == "__main__":
    main()
