# -*- coding: utf-8 -*-
"""从《面试题.pdf》正文里按题号切分，抽出每题完整答案。

要点（都是踩过的坑）：
  1. 按 block 的 (y, x) 排序拼正文，不能用 get_text('text') 的视觉行序，
     否则用户画的高亮批注（浮在页面上的独立块）会被插进答案中间造成语义错位；
  2. 页脚页码块（y 靠近页底）要剔掉；
  3. 高亮批注是用户当年用阅读器画的重点（黄 / 粉 / 红三种底色），要按 y 位置
     原位并入答案流，用 [[hl]]…[[/hl]] 包住，前端渲染成底色标注；
  4. 答案要跨页累积，不能在翻页时丢掉当前题；
  5. 题号必须连续（上一题 +1），否则答案里的 "1. xxx" 编号列表会被误判成新题。

输出 data/pdf-qa.json：{ items: [ {part, no, q, a, page} ] }
"""
import json
import os
import re
from collections import Counter

import pymupdf

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PDF = r"D:\运维\面试题.pdf"
OUT = os.path.join(BASE, "data", "pdf-qa.json")
TOC_END = 14

PARTS = [
    (12, 128, "Linux"),
    (129, 168, "OpenStack"),
    (169, 216, "K8S"),
    (217, 243, "项目与模拟面试"),
]

PAT_Q = re.compile(r"^\s*(\d{1,3})\s*[.、]\s*([^\n]{1,90})")


def norm(t):
    t = str(t).lower()
    return re.sub(r"[`'\"“”‘’（）()【】\[\]、，。？?：:；;！!\-—_\s/\\|.,]+", "", t)


def bank_prefixes():
    """题库题干 -> 归一化前缀，用来在 PDF 里精确认题界（比题号连续判断可靠得多）"""
    bank = json.load(open(os.path.join(BASE, "data", "bank.json"), "r", encoding="utf-8"))
    idx = {}
    for d in bank["domains"]:
        for it in d["items"]:
            n = norm(it.get("q", ""))
            if len(n) < 6:
                continue
            key = n[:8]
            idx.setdefault(key, []).append((n, it["id"]))
    return idx


def match_question(txt, idx):
    """这块文本是不是某道题的题干？是就返回 (题库id, 题干原文)"""
    # 块文本开头通常带题号（"41. 安装系统…"），题库题干里没有题号，先剥掉再比
    body = re.sub(r"^\s*\d{1,3}\s*[.、]\s*", "", txt)
    n = norm(body)
    if not n:
        return None
    for full, bid in idx.get(n[:8], []):
        if n.startswith(full) or full.startswith(n[:max(6, len(full) - 2)]):
            return (bid, clean(body))
    return None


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
    """把 PDF 底色归一成三种：黄 / 粉 / 红"""
    if not fill:
        return "y"
    r, g, b = (fill + [0, 0, 0])[:3]
    if r > 0.95 and g > 0.85 and b < 0.6:
        return "y"  # 黄
    if r > 0.9 and g > 0.4 and b > 0.6:
        return "p"  # 粉
    if r > 0.8 and g < 0.3 and b < 0.3:
        return "r"  # 红
    return "y"


def main():
    doc = pymupdf.open(PDF)
    items = []
    cur = None
    last_no = {}
    hl_count = 0
    idx = bank_prefixes()
    print("题库题干前缀索引：", len(idx), "组")

    def flush():
        nonlocal cur
        if cur:
            items.append(cur)
            cur = None

    for pi in range(TOC_END, len(doc)):
        page1 = pi + 1
        part = part_of(page1)
        if not part:
            continue
        page = doc[pi]
        footer_y = page.rect.height - 50

        annots = list(page.annots() or [])
        annot_rects = [a.rect for a in annots]
        flows = []  # (y, 文本, 是否高亮, 颜色tag)

        # 高亮批注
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
            colors = a.colors or {}
            fill = colors.get("fill") or colors.get("stroke") or []
            flows.append((round(a.rect.y0, 1), txt, True, color_tag(list(fill) if fill else [])))
            hl_count += 1

        # 正文块（跳过落在批注矩形内的、跳过页脚）
        for b in page.get_text("blocks"):
            x0, y0, x1, y1, txt = b[0], b[1], b[2], b[3], b[4]
            tx = clean(txt)
            if not tx:
                continue
            if y0 >= footer_y:
                continue
            if any(r.x0 - 2 <= x0 <= r.x1 + 2 and r.y0 - 2 <= y0 <= r.y1 + 2 for r in annot_rects):
                continue
            flows.append((round(y0, 1), tx, False, ""))

        flows.sort(key=lambda f: f[0])

        for y, txt, is_hl, tag in flows:
            m = PAT_Q.match(txt)
            start = None
            if m and len(txt) <= 110:
                no = int(m.group(1))
                prev = last_no.get(part)
                # 题号只许小幅前进（PDF 有重复编号和跳号，但不会一下跳到很远），
                # 否则答案里的 "1. xxx" 编号列表会被误判成新题
                if prev is None:
                    start = no <= 6
                else:
                    start = prev <= no <= prev + 3
            if start:
                body = re.sub(r"^\s*\d{1,3}\s*[.、]\s*", "", clean(txt))
                prev = last_no.get(part)
                last_no[part] = int(m.group(1))
                hit = match_question(txt, idx)
                # 只有对得上题库的题才落库，避免把切碎的行当新题
                if hit:
                    flush()
                    bid, qtext = hit
                    cur = {"part": part, "no": int(m.group(1)), "q": qtext, "bank_id": bid, "page": page1, "parts": []}
                    if is_hl:
                        cur["parts"].append((f"[[hl:{tag}]]{clean(txt)}[[/hl]]", True))
                    continue
                # 对不上题库：如果当前题还没建，就当题干（保留，便于后续人工看）
                if cur is None:
                    cur = {"part": part, "no": int(m.group(1)), "q": body, "bank_id": None, "page": page1, "parts": []}
                continue
            if is_hl:
                if cur is not None:
                    cur["parts"].append((f"[[hl:{tag}]]{txt}[[/hl]]", True))
                continue
            if cur is None:
                continue
            cur["parts"].append((txt, False))

    flush()

    # 拼答案：中文不额外加空格，块之间直接用原文衔接
    for it in items:
        buf = []
        for txt, is_hl in it["parts"]:
            if buf and not buf[-1].endswith(("[[/hl]]",)):
                buf.append("")
            buf.append(txt)
        a = "\n".join(x for x in buf if x is not None).strip()
        a = re.sub(r"\n{3,}", "\n\n", a)
        it["a"] = a
        it["len"] = len(a)
        del it["parts"]

    print("切成题目数：", len(items))
    print("按部分：", dict(Counter(it["part"] for it in items)))
    print("高亮批注块：", hl_count, " 带批注的题：", sum(1 for it in items if "[[hl:" in it["a"]))
    empty = [it for it in items if it["len"] < 20]
    print("答案过短的题：", len(empty), [f"{it['part']}-{it['no']}" for it in empty[:12]])
    for it in items[:3]:
        print(f"\n--- {it['part']} 第{it['no']}题 p{it['page']} {it['q']}")
        print(it["a"][:300])

    json.dump({"items": items}, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("\n已写入", OUT, os.path.getsize(OUT), "字节")


if __name__ == "__main__":
    main()
