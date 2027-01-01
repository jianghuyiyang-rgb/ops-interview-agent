# -*- coding: utf-8 -*-
"""按《面试题.pdf》目录的顺序，把正文里每道题的完整答案抽出来（含页面上原有的底色标注）。

为什么这么绕：
  * 正文里的题号不可靠（重复、乱序、缺号），拿题号连续性切题会切得很碎；
  * 目录 425 条是唯一稳定有序的序列，用它当游标在正文里逐条往下找题干最稳；
  * 用户当年在 PDF 上画的高亮批注（黄 / 粉 / 红）是独立块，浮在正文上，
    用 get_text('text') 会把它插进答案中间造成语义错位，必须按块坐标 (页, y) 排序后原位并入；
  * 页脚页码要剔除。

输出 data/pdf-qa.json：{ items: [ {part, no, q, a, page, bank_id} ] }
"""
import difflib
import json
import os
import re
from collections import Counter

import pymupdf

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PDF = r"D:\运维\面试题.pdf"
OUT = os.path.join(BASE, "data", "pdf-qa.json")
BANK = os.path.join(BASE, "data", "bank.json")
TOC_END = 14

PARTS = [
    (12, 128, "Linux"),
    (129, 168, "OpenStack"),
    (169, 216, "K8S"),
    (217, 243, "项目与模拟面试"),
]
DOMAIN = {
    "Linux": "第一部分 Linux 阶段",
    "OpenStack": "第二部分 OpenStack",
    "K8S": "第三部分 K8S",
    "项目与模拟面试": "第四部分 项目与模拟面试",
}

PAT_TOC = re.compile(r"^\s*(\d{1,3})\s*[.、]\s*(.+?)\s*\.{2,}\s*(\d+)\s*$")
PAT_HEAD = re.compile(r"^\s*(LINUX\s*阶段|Linux\s*阶段|OpenStack|K8S|K8s|简历模拟面试题)\s*\.{2,}")
PAT_Q = re.compile(r"^\s*(\d{1,3})\s*[.、]\s*([^\n]{1,90})")


def norm(t):
    t = str(t).lower()
    return re.sub(r"[`'\"“”‘’（）()【】\[\]、，。？?：:；;！!\-—_\s/\\|.,]+", "", t)


def part_of(page1):
    for a, b, name in PARTS:
        if a <= page1 <= b:
            return name
    return None


def clean(t):
    t = t.replace("\u3000", " ").replace("\xa0", " ")
    t = re.sub(r"[ \t]+", " ", t)
    return t.strip()


def color_tag(fill):
    if not fill:
        return "y"
    r, g, b = (list(fill) + [0, 0, 0])[:3]
    if r > 0.95 and g > 0.85 and b < 0.6:
        return "y"
    if r > 0.9 and g > 0.4 and b > 0.6:
        return "p"
    if r > 0.8 and g < 0.3 and b < 0.3:
        return "r"
    return "y"


def parse_toc():
    doc = pymupdf.open(PDF)
    items, part = [], "Linux"
    for i in range(0, TOC_END):
        for line in doc[i].get_text("text").splitlines():
            s = line.rstrip()
            if not s.strip():
                continue
            h = PAT_HEAD.match(s)
            if h:
                n = h.group(1).replace(" ", "").lower()
                part = "Linux" if "linux" in n else ("OpenStack" if "openstack" in n else ("K8S" if n.startswith("k8") else "项目与模拟面试"))
                continue
            m = PAT_TOC.match(s)
            if m:
                items.append({"part": part, "no": int(m.group(1)), "q": m.group(2).strip(), "n": norm(m.group(2))})
    return items


def build_flow():
    """把全文按 (页, y) 拉成一条线性流，正文块和高亮批注块混在一根线上"""
    doc = pymupdf.open(PDF)
    flat = []
    for pi in range(TOC_END, len(doc)):
        page1 = pi + 1
        page = doc[pi]
        footer_y = page.rect.height - 50
        annots = list(page.annots() or [])
        rects = [a.rect for a in annots]
        rows = []
        ann_norms = []
        for a in annots:
            info = a.info or {}
            txt = clean(info.get("content") or "")
            if not txt:
                try:
                    txt = clean(page.get_textbox(a.rect))
                except Exception:
                    txt = ""
            if not txt:
                continue
            ann_norms.append(norm(txt))
            colors = a.colors or {}
            fill = colors.get("fill") or colors.get("stroke") or []
            rows.append((round(a.rect.y0, 1), txt, True, color_tag(fill)))
        for b in page.get_text("blocks"):
            x0, y0, x1, y1, txt = b[0], b[1], b[2], b[3], b[4]
            tx = clean(txt)
            if not tx or y0 >= footer_y:
                continue
            # 落在批注框里的块、以及内容和批注重复的块都剔掉（批注是那段文字的另一份）
            if any(r.x0 - 2 <= x0 <= r.x1 + 2 and r.y0 - 2 <= y0 <= r.y1 + 2 for r in rects):
                continue
            ntx = norm(tx)
            if ntx and any(ntx and (ntx in an or an in ntx) and min(len(ntx), len(an)) >= 6 for an in ann_norms if an):
                continue
            rows.append((round(y0, 1), tx, False, ""))
        rows.sort(key=lambda r: r[0])
        for y, txt, is_hl, tag in rows:
            flat.append({"page": page1, "y": y, "text": txt, "hl": is_hl, "tag": tag})
    return flat


def bank_index():
    bank = json.load(open(BANK, "r", encoding="utf-8"))
    out = []
    for d in bank["domains"]:
        for it in d["items"]:
            out.append({"id": it["id"], "n": norm(it.get("q", "")), "q": it.get("q", ""), "domain": d["name"]})
    return out


def main():
    toc = parse_toc()
    flat = build_flow()
    bank = bank_index()
    print(f"目录 {len(toc)} 条（{dict(Counter(t['part'] for t in toc))}），正文块流 {len(flat)} 块")

    # 目录条目 -> 题库题（相似度 0.65）
    for t in toc:
        best, bs = None, 0.0
        for b in bank:
            r = difflib.SequenceMatcher(None, t["n"], b["n"]).ratio()
            if r > bs:
                bs, best = r, b
        t["bank_id"] = best["id"] if bs >= 0.65 else None
        t["q_bank"] = best["q"] if bs >= 0.65 else t["q"]

    # 用目录当游标在正文里找题干起点
    starts = []
    pos = 0
    miss = 0
    for t in toc:
        key = t["n"][:12]
        found = None
        for j in range(pos, min(len(flat), pos + 80)):
            nf = norm(flat[j]["text"])
            if len(nf) < 4:
                continue
            if key and key in nf[:60]:
                found = j
                break
        if found is None:
            miss += 1
            continue
        starts.append({"idx": found, "toc": t})
        pos = found + 1
    print(f"在正文里定位到题干 {len(starts)} 条，没定位到 {miss} 条")

    # 第四部分（简历模拟面试题）在目录里没有条目，从 p217 起按题号连续性补切
    extra = []
    prev = {}
    for j, f in enumerate(flat):
        if not (217 <= f["page"] <= 243):
            continue
        m = PAT_Q.match(f["text"])
        if not m or len(f["text"]) > 110:
            continue
        no = int(m.group(1))
        p = prev.get("n")
        if p is None or p <= no <= p + 3:
            prev["n"] = no
            extra.append({"idx": j, "toc": {"part": "项目与模拟面试", "no": no, "q": clean(m.group(2)), "n": norm(m.group(2)), "bank_id": None}})
    print(f"第四部分按题号补切 {len(extra)} 条")

    marks = sorted(starts + extra, key=lambda x: x["idx"])

    items = []
    for k, mk in enumerate(marks):
        end = marks[k + 1]["idx"] if k + 1 < len(marks) else len(flat)
        body = []
        for f in flat[mk["idx"] + 1: end]:
            if f["hl"]:
                body.append(f"[[hl:{f['tag']}]]{f['text']}[[/hl]]")
            else:
                body.append(f["text"])
        a = "\n".join(body).strip()
        a = re.sub(r"\n{3,}", "\n\n", a)
        t = mk["toc"]
        items.append({
            "part": t["part"],
            "no": t["no"],
            "q": t.get("q_bank") or t["q"],
            "a": a,
            "len": len(a),
            "page": flat[mk["idx"]]["page"],
            "bank_id": t.get("bank_id"),
        })

    print("成题：", len(items), " 带底色标注：", sum(1 for it in items if "[[hl:" in it["a"]))
    print("对不上题库的：", sum(1 for it in items if not it["bank_id"]))
    print("\n抽查 3 道：")
    for it in items[:2] + items[-1:]:
        print(f"--- {it['part']} 第{it['no']}题 p{it['page']} bank={it['bank_id']} {it['q'][:30]}（{it['len']} 字）")
        print(it["a"][:260], "\n")

    json.dump({"items": items}, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("已写入", OUT, os.path.getsize(OUT), "字节")


if __name__ == "__main__":
    main()
