#!/usr/bin/env python3
"""
Single pass through seg_16_04_2026_metadata.json:
  1. Deduplicate by (image_basename, expression) — keep the record with
     the highest expression_mask_count.
  2. From the deduplicated set, keep the top 10 000 by expression_mask_count.

Output: backend/data/seg_16_04_2026_metadata_hardest.json
"""
import json, os, re, sys, time, heapq

SRC   = os.path.join(os.path.dirname(__file__), "data", "seg_16_04_2026_metadata.json")
DST   = os.path.join(os.path.dirname(__file__), "data", "seg_16_04_2026_metadata_hardest.json")
TOP_K = 10_000
CHUNK = 16 << 20   # 16 MiB sequential reads

SEP      = b"\n},\n{"
RE_IMG   = re.compile(rb'"image_path"\s*:\s*"([^"]+)"')
RE_EXPR  = re.compile(rb'"expression"\s*:\s*"([^"]+)"')
RE_COUNT = re.compile(rb'"expression_mask_count"\s*:\s*(\d+)')


def process_segment(raw: bytes, first: bool, last: bool) -> bytes:
    if first:
        idx = raw.find(b"{")
        raw = raw[idx:]
    else:
        raw = b"{" + raw
    if last:
        raw = raw.rstrip()
        if raw.endswith(b"]"):
            raw = raw[: raw.rfind(b"}") + 1]
    else:
        raw = raw + b"\n}"
    return raw


def main():
    if not os.path.isfile(SRC):
        print(f"❌ Source not found: {SRC}"); sys.exit(1)

    src_mb = os.path.getsize(SRC) / (1 << 20)
    print(f"📄 Streaming {SRC}  ({src_mb:,.0f} MB) …", flush=True)

    # dedup dict: (image_basename, expression) -> (mask_count, raw_bytes)
    best: dict = {}
    total = 0
    t0    = time.time()

    leftover = b""
    is_first = True

    with open(SRC, "rb") as fh:
        while True:
            chunk = fh.read(CHUNK)
            eof   = len(chunk) < CHUNK

            if not chunk:
                break

            data  = leftover + chunk
            parts = data.split(SEP)
            leftover = parts[-1]

            for seg in parts[:-1]:
                raw      = process_segment(seg, is_first, False)
                is_first = False
                total   += 1

                prefix = raw[:400]
                m_img  = RE_IMG.search(prefix)
                m_expr = RE_EXPR.search(prefix)
                m_cnt  = RE_COUNT.search(prefix)

                if not (m_img and m_expr):
                    continue

                bn    = os.path.basename(m_img.group(1).decode())
                expr  = m_expr.group(1).decode()
                count = int(m_cnt.group(1)) if m_cnt else 0
                key   = (bn, expr)

                if key not in best or count > best[key][0]:
                    best[key] = (count, raw)

                if total % 50_000 == 0:
                    elapsed = time.time() - t0
                    print(f"   … {total:,}  |  {elapsed:.0f}s  |  "
                          f"{total/elapsed:,.0f} rec/s  |  unique={len(best):,}",
                          flush=True)

            if eof and leftover:
                raw      = process_segment(leftover, is_first, True)
                is_first = False
                total   += 1
                prefix   = raw[:400]
                m_img    = RE_IMG.search(prefix)
                m_expr   = RE_EXPR.search(prefix)
                m_cnt    = RE_COUNT.search(prefix)
                if m_img and m_expr:
                    bn    = os.path.basename(m_img.group(1).decode())
                    expr  = m_expr.group(1).decode()
                    count = int(m_cnt.group(1)) if m_cnt else 0
                    key   = (bn, expr)
                    if key not in best or count > best[key][0]:
                        best[key] = (count, raw)
                leftover = b""
                break

    elapsed = time.time() - t0
    print(f"✅ Scanned {total:,} records in {elapsed:.1f}s", flush=True)
    print(f"   Unique (image, query) pairs : {len(best):,}", flush=True)
    print(f"   Duplicates removed          : {total - len(best):,}", flush=True)

    # Pick top-K from deduplicated set
    top = heapq.nlargest(TOP_K, best.values(), key=lambda x: x[0])
    top.sort(key=lambda x: x[0], reverse=True)

    min_c, max_c = top[-1][0], top[0][0]
    print(f"   expression_mask_count range : {min_c} – {max_c}", flush=True)

    print(f"💾 Parsing & writing {len(top):,} records …", flush=True)
    result = []
    for count, raw in top:
        try:
            result.append(json.loads(raw))
        except json.JSONDecodeError as e:
            print(f"   ⚠ parse error (count={count}): {e}", flush=True)

    with open(DST, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)

    dst_mb = os.path.getsize(DST) / (1 << 20)
    print(f"✅ Saved {len(result):,} records → {DST}  ({dst_mb:.1f} MB)", flush=True)


if __name__ == "__main__":
    main()
