# -*- coding: utf-8 -*-
"""对目录里缺题的条目：核查题库里最相近的题（含分数），并把 PDF 正文原文抽出来。

输出仅供人工甄别与补题取材，不改任何数据。
"""
import difflib
import json
import os
import re
import sys

import pymupdf

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BANK = os.path.join(BASE, "data", "bank.json")
PDF = r"D:\运维\面试题.pdf"
OUT = os.path.join(BASE, "data", "missing-toc-raw.txt")
THRESHOLD = 0.65

PAT_ITEM = re.compile(r"^\s*(\d{1,3})\s*[\.、]\s*(.+?)\s*\.{2,}\s*(\d+)\s*$")
PAT_HEAD = re.compile(r"^\s*(LINUX\s*阶段|Linux\s*阶段|OpenStack|K8S|K8s|简历模拟面试题)\s*\.{2,}")
# 正文里的题号行：形如 "25. 简述Linux 操作系统常见的文件系统有？"
PAT_BODY_Q = re.compile(r"^\s*(\d{1,3})\s*[\.、]\s*(\S.*)$")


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
                part = "Linux" if "linux" in low else ("OpenStack" if "openstack" in low else ("K8S" if low.startswith("k8") else "项目与模拟面试"))
                continue
            m = PAT_ITEM.match(s)
            if m:
                items.append({"part": part, "no": int(m.group(1)), "q": m.group(2).strip(),
                              "page": int(m.group(3)), "n": norm(m.group(2))})
    return items


def main():
    toc = parse_toc()
    data = json.load(open(BANK, "r", encoding="utf-8"))
    flat = [it for d in data["domains"] for it in d["items"]]
    flatn = [(it, norm(it.get("q", ""))) for it in flat]

    taken = {}
    for it, n in flatn:
        bs, bi = 0.0, -1
        for i, t in enumerate(toc):
            r = difflib.SequenceMatcher(None, n, t["n"]).ratio()
            if r > bs:
                bs, bi = r, i
        if bs >= THRESHOLD:
            if bi not in taken or bs > taken[bi][0]:
                taken[bi] = (bs, it["id"])

    missing = [(i, t) for i, t in enumerate(toc) if i not in taken]

    doc = pymupdf.open(PDF)
    pages = [p.get_text("text") for p in doc]

    lines_out = []
    lines_out.append(f"目录 425 条，题库缺对应 {len(missing)} 条\n")

    for i, t in missing:
        lines_out.append("=" * 70)
        lines_out.append(f"目录序号[{i}] {t['part']} 第{t['no']}题 目录页 {t['page']}")
        lines_out.append(f"题干：{t['q']}")

        # top3 相似题库题
        sims = sorted(((difflib.SequenceMatcher(None, t["n"], n).ratio(), it["id"], it.get("q", "")) for it, n in flatn), reverse=True)[:3]
        lines_out.append("题库最相近：")
        for s, iid, q in sims:
            lines_out.append(f"   {s:.3f}  {iid}  {q[:60]}")

        # 正文定位：在目录页附近往后找题干（前 10 个归一化字符）
        key = t["n"][:10]
        hit = None
        for pi in range(max(0, t["page"] - 3), len(pages)):
            for li, line in enumerate(pages[pi].splitlines()):
                if norm(line).startswith(key):
                    hit = (pi, li)
                    break
            if hit:
                break
        if not hit:
            lines_out.append("正文未定位到\n")
            continue
        pi, li = hit
        lines_out.append(f"正文命中：第 {pi + 1} 页 第 {li} 行")
        # 抽答案：从题干行之后，到「下一条目录条目的题干」出现之前，最多跨 5 页
        stop_key = toc[i + 1]["n"][:10] if i + 1 < len(toc) else ""
        buf = []
        pl, pli = pi, li + 1
        page_budget = 5
        done = False
        while pl < len(pages) and page_budget >= 0:
            ls = pages[pl].splitlines()
            while pli < len(ls):
                line = ls[pli]
                if stop_key and norm(line).startswith(stop_key):
                    done = True
                    break
                buf.append(line)
                pli += 1
            if done:
                break
            pl += 1
            pli = 0
            page_budget -= 1
        text = "\n".join(buf).strip()
        lines_out.append("正文原文：")
        lines_out.append(text[:2600])
        lines_out.append("")

    open(OUT, "w", encoding="utf-8").write("\n".join(lines_out))
    print("已写入", OUT, os.path.getsize(OUT), "字节")


if __name__ == "__main__":
    main()
