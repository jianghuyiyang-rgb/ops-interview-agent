# -*- coding: utf-8 -*-
"""找出《面试题.pdf》目录里、但在题库中没有对应题的那些条目。

做法：对每个目录条目，反向在题库里找最相似的题（归一化 + 相似度）。
若最相似者也已被更靠前的目录条目占用，就认为该目录条目在题库里缺题。

输出：条目序号、部分、目录题号、题干、目录页码、在正文哪一页出现（用于后续补题）。
"""
import difflib
import json
import os
import re
from collections import Counter

import pymupdf

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BANK = os.path.join(BASE, "data", "bank.json")
PDF = r"D:\运维\面试题.pdf"
THRESHOLD = 0.65

PAT_ITEM = re.compile(r"^\s*(\d{1,3})\s*[\.、]\s*(.+?)\s*\.{2,}\s*(\d+)\s*$")
PAT_HEAD = re.compile(r"^\s*(LINUX\s*阶段|Linux\s*阶段|OpenStack|K8S|K8s|简历模拟面试题)\s*\.{2,}")


def norm(t):
    t = str(t).lower()
    return re.sub(r"[`'\"“”‘’（）()【】\[\]、，。？?：:；;！!\-—_\s/\\|.,]+", "", t)


def parse_toc():
    doc = pymupdf.open(PDF)
    items = []
    part = "Linux"
    for i in range(0, 14):
        for line in doc[i].get_text("text").splitlines():
            s = line.rstrip()
            if not s.strip():
                continue
            h = PAT_HEAD.match(s)
            if h:
                n = h.group(1).replace(" ", "")
                low = n.lower()
                if "linux" in low:
                    part = "Linux"
                elif "openstack" in low:
                    part = "OpenStack"
                elif low.startswith("k8"):
                    part = "K8S"
                else:
                    part = "项目与模拟面试"
                continue
            m = PAT_ITEM.match(s)
            if m:
                items.append({
                    "part": part,
                    "no": int(m.group(1)),
                    "q": m.group(2).strip(),
                    "page": int(m.group(3)),
                    "n": norm(m.group(2)),
                })
    return items


def body_text():
    doc = pymupdf.open(PDF)
    pages = []
    for p in doc:
        pages.append(p.get_text("text"))
    return pages


def locate(pages, q, start_page):
    """在正文里找题干出现的位置，返回 (页号1based, 行索引)"""
    key = norm(q)[:12]
    if not key:
        return None, None
    best = None
    for pi in range(start_page - 1, len(pages)):
        lines = pages[pi].splitlines()
        for li, line in enumerate(lines):
            if norm(line).startswith(key):
                return pi + 1, li
            if key in norm(line) and best is None:
                best = (pi + 1, li)
    return (best if best else (None, None))


def main():
    toc = parse_toc()
    print(f"目录条目 {len(toc)} 条：", dict(Counter(t["part"] for t in toc)))

    with open(BANK, "r", encoding="utf-8") as f:
        data = json.load(f)

    flat = []
    for d in data["domains"]:
        for it in d["items"]:
            flat.append({"item": it, "from": d["name"], "n": norm(it.get("q", ""))})
    print("题库现有", len(flat), "题")

    # 每个题库题在目录里的最佳位置（题库 -> 目录）
    taken = {}  # toc index -> best (score, bank id)
    for row in flat:
        best_s, best_i = 0.0, -1
        for i, t in enumerate(toc):
            r = difflib.SequenceMatcher(None, row["n"], t["n"]).ratio()
            if r > best_s:
                best_s, best_i = r, i
        if best_s >= THRESHOLD:
            cur = taken.get(best_i)
            if not cur or best_s > cur[0]:
                taken[best_i] = (best_s, row["item"]["id"])

    missing = [(i, t) for i, t in enumerate(toc) if i not in taken]
    print(f"\n目录里题库没有对应的条目：{len(missing)} 条")
    print("（注意：部分可能是 PDF 目录自身的重复/缺陷条目，需人工甄别）\n")

    pages = body_text()
    prev_part = None
    for i, t in missing:
        # 该条目在本部分内的序号
        idx_in_part = sum(1 for j, x in enumerate(toc[: i + 1]) if x["part"] == t["part"])
        pg, li = locate(pages, t["q"], max(1, t["page"] - 2))
        print(f"[{i}] 第 {t['part']} 部分 第 {idx_in_part} 条 | 目录题号 {t['no']} | 目录页 {t['page']} | 正文命中页 {pg}")
        print(f"     题干：{t['q']}")
        # 附近同理的库内题（最近的已匹配条目），方便判断是不是目录写重了
        near = []
        for j in list(range(i - 1, -1, -1)) + list(range(i + 1, len(toc))):
            if j in taken:
                near.append((j, toc[j]["q"], taken[j][1]))
            if len(near) >= 3:
                break
        for j, q, bid in near:
            print(f"     邻条 [{j}] {q[:30]} -> {bid}")
        print()


if __name__ == "__main__":
    main()
