#!/usr/bin/env python3
"""
Deduplicate seg_16_04_2026_metadata.json by (image_basename, expression),
keeping the record with the highest expression_mask_count.

Saves: backend/data/seg_16_04_2026_metadata_deduplicated.json
Also:  plots distribution of expression_mask_count in bins of 50
       saved as backend/data/mask_count_distribution.png
"""
import json, os, re, sys, time
import matplotlib.pyplot as plt
import matplotlib.ticker as ticker
import numpy as np

SRC  = os.path.join(os.path.dirname(__file__), "data", "seg_16_04_2026_metadata.json")
DST  = os.path.join(os.path.dirname(__file__), "data", "seg_16_04_2026_metadata_deduplicated.json")
PLOT = os.path.join(os.path.dirname(__file__), "data", "mask_count_distribution.png")

CHUNK    = 16 << 20
SEP      = b"\n},\n{"
RE_IMG   = re.compile(rb'"image_path"\s*:\s*"([^"]+)"')
RE_EXPR  = re.compile(rb'"expression"\s*:\s*"([^"]+)"')
RE_COUNT = re.compile(rb'"expression_mask_count"\s*:\s*(\d+)')


def process_segment(raw: bytes, first: bool, last: bool) -> bytes:
    if first:
        raw = raw[raw.find(b"{"):]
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
        print(f"❌ {SRC} not found"); sys.exit(1)

    src_mb = os.path.getsize(SRC) / (1 << 20)
    print(f"📄 Streaming {SRC}  ({src_mb:,.0f} MB) …", flush=True)

    best = {}     # (basename, expr) -> (count, raw_bytes)
    total = 0
    leftover = b""
    is_first = True
    t0 = time.time()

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

                key   = (os.path.basename(m_img.group(1).decode()), m_expr.group(1).decode())
                count = int(m_cnt.group(1)) if m_cnt else 0

                if key not in best or count > best[key][0]:
                    best[key] = (count, raw)

                if total % 50_000 == 0:
                    print(f"   … {total:,}  |  {time.time()-t0:.0f}s  |  unique={len(best):,}", flush=True)

            if eof and leftover:
                raw      = process_segment(leftover, is_first, True)
                is_first = False
                total   += 1
                prefix   = raw[:400]
                m_img    = RE_IMG.search(prefix)
                m_expr   = RE_EXPR.search(prefix)
                m_cnt    = RE_COUNT.search(prefix)
                if m_img and m_expr:
                    key   = (os.path.basename(m_img.group(1).decode()), m_expr.group(1).decode())
                    count = int(m_cnt.group(1)) if m_cnt else 0
                    if key not in best or count > best[key][0]:
                        best[key] = (count, raw)
                leftover = b""
                break

    elapsed = time.time() - t0
    print(f"✅ Scanned {total:,} records in {elapsed:.1f}s", flush=True)
    print(f"   Unique pairs : {len(best):,}  |  Duplicates removed : {total - len(best):,}", flush=True)

    # Parse and save
    print(f"💾 Parsing & writing {len(best):,} records …", flush=True)
    counts = []
    result = []
    for cnt, raw in best.values():
        try:
            rec = json.loads(raw)
            result.append(rec)
            counts.append(cnt)
        except json.JSONDecodeError:
            pass

    with open(DST, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)

    dst_mb = os.path.getsize(DST) / (1 << 20)
    print(f"✅ Saved → {DST}  ({dst_mb:.1f} MB)", flush=True)

    # ── Distribution plot ─────────────────────────────────────────────────────
    counts = np.array(counts)
    bin_size = 50
    max_count = int(counts.max())
    bins = np.arange(0, max_count + bin_size + 1, bin_size)
    hist, edges = np.histogram(counts, bins=bins)

    fig, ax = plt.subplots(figsize=(14, 6))
    bar_colors = plt.cm.viridis(np.linspace(0.2, 0.85, len(hist)))
    ax.bar(edges[:-1], hist, width=bin_size - 1, color=bar_colors, align="edge")

    ax.set_xlabel("expression_mask_count  (bin size = 50)", fontsize=12)
    ax.set_ylabel("Number of unique queries", fontsize=12)
    ax.set_title(
        f"Mask-count distribution after deduplication\n"
        f"{len(result):,} unique queries  |  min={counts.min()}  max={counts.max()}  avg={counts.mean():.0f}",
        fontsize=13, fontweight="bold"
    )
    ax.xaxis.set_major_locator(ticker.MultipleLocator(100))
    ax.yaxis.set_major_formatter(ticker.FuncFormatter(lambda x, _: f"{int(x):,}"))
    ax.grid(axis="y", alpha=0.3)

    # Annotate top bars
    top_n = sorted(zip(hist, edges[:-1]), reverse=True)[:5]
    for h, e in top_n:
        ax.text(e + bin_size / 2, h + max(hist) * 0.005,
                f"{int(h):,}", ha="center", va="bottom", fontsize=8)

    plt.tight_layout()
    plt.savefig(PLOT, dpi=150, bbox_inches="tight")
    print(f"📊 Plot saved → {PLOT}", flush=True)

    # Text summary
    print(f"\n{'Bin':>10}  {'Queries':>10}")
    print("-" * 24)
    for h, e in zip(hist, edges[:-1]):
        if h > 0:
            print(f"{int(e):>4}–{int(e+bin_size):<4}  {int(h):>10,}")


if __name__ == "__main__":
    main()
