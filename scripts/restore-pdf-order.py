# -*- coding: utf-8 -*-
"""把题库恢复成《面试题.pdf》的原始显示顺序。

规则（用户要求）：
  1. 顺序以 PDF 目录里的出现次序为准，不自己乱排；
  2. 题干重复的只留一条（保留 PDF 里位置靠前的那条）；
  3. 后来搜集/新写的题，按四个部分归类，排在所属部分的最后，保持原有相对顺序；
  4. 难度沿用 基础 / 进阶 / 高阶 三档。

用法：
  python restore-pdf-order.py           # 预览
  python restore-pdf-order.py --apply   # 写入 data/bank.json
"""
import difflib
import json
import os
import re
import shutil
import sys
from collections import Counter
from datetime import datetime

import pymupdf

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BANK = os.path.join(BASE, "data", "bank.json")
BACKUP = os.path.join(BASE, "data", "bank.backup-before-order.json")
PDF = r"D:\运维\面试题.pdf"

DOMAIN = {
    "Linux": "第一部分 Linux 阶段",
    "OpenStack": "第二部分 OpenStack",
    "K8S": "第三部分 K8S",
    "项目与模拟面试": "第四部分 项目与模拟面试",
}
PART_ORDER = {v: i for i, v in enumerate(DOMAIN.values())}
THRESHOLD = 0.65

PAT_ITEM = re.compile(r"^\s*(\d{1,3})\s*[\.、]\s*(.+?)\s*\.{2,}\s*\d+\s*$")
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
                items.append({"part": part, "no": int(m.group(1)), "q": m.group(2).strip(), "n": norm(m.group(2))})
    return items


def main():
    apply = "--apply" in sys.argv
    toc = parse_toc()
    print(f"目录条目 {len(toc)} 条：", dict(Counter(t["part"] for t in toc)))

    with open(BANK, "r", encoding="utf-8") as f:
        data = json.load(f)

    flat = []
    seq = 0
    for d in data["domains"]:
        for it in d["items"]:
            seq += 1
            flat.append({"item": it, "from": d["name"], "seq": seq})
    print("题库现有", len(flat), "题")

    # 1) 每题找在 PDF 目录里的位置
    best_cache = {}
    matched, unmatched = 0, 0
    for row in flat:
        n = norm(row["item"].get("q", ""))
        if n in best_cache:
            score, idx, part = best_cache[n]
        else:
            score, idx, part = 0.0, -1, None
            for i, t in enumerate(toc):
                r = difflib.SequenceMatcher(None, n, t["n"]).ratio()
                if r > score:
                    score, idx, part = r, i, t["part"]
            best_cache[n] = (score, idx, part)
        row["score"] = score
        if score >= THRESHOLD:
            row["pdf_idx"] = idx
            row["pdf_part"] = DOMAIN[part]
            matched += 1
        else:
            row["pdf_idx"] = None
            row["pdf_part"] = row["from"]
            unmatched += 1

    print(f"对回 PDF 原序 {matched} 题；后来搜集的 {unmatched} 题排到各部分末尾")

    # 2) 排序：PDF 里有的按 PDF 位置，没有的按所属部分 + 原顺序垫后
    def key(r):
        if r["pdf_idx"] is not None:
            return (PART_ORDER[r["pdf_part"]], 0, r["pdf_idx"], r["seq"])
        return (PART_ORDER[r["pdf_part"]], 1, r["seq"], r["seq"])

    flat.sort(key=key)

    # 3) 去重（题干归一化后相同只留一条，保留排在前面的）
    seen = {}
    deduped = []
    removed = []
    for r in flat:
        k = norm(r["item"].get("q", ""))
        if not k:
            continue
        if k in seen:
            removed.append((seen[k], r["item"]["id"], r["item"].get("q", "")[:40]))
            continue
        seen[k] = r["item"]["id"]
        deduped.append(r)

    print(f"去重删除 {len(removed)} 题")
    for old, new, q in removed:
        print(f"   删 {new}（与 {old} 重复）：{q}")

    # 4) 难度统一成三档
    LEVEL = {"基础": "基础", "进阶": "进阶", "高阶": "高阶", "深入": "高阶", "项目": "高阶", "高级": "高阶"}
    fixed = 0
    for r in deduped:
        lv = r["item"].get("level") or "基础"
        new_lv = LEVEL.get(lv, "进阶")
        if new_lv != lv:
            r["item"]["level"] = new_lv
            fixed += 1

    # 5) 重建四个部分
    buckets = {name: [] for name in DOMAIN.values()}
    for r in deduped:
        buckets[r["pdf_part"]].append(r["item"])

    # 每题的 sub 保留；某部分只有一个 sub 时补成该部分的主题名
    SUB_FIX = {"第二部分 OpenStack": "云平台、虚拟化与容灾", "第三部分 K8S": "容器与 Kubernetes"}
    for name, items in buckets.items():
        for it in items:
            if not it.get("sub"):
                it["sub"] = SUB_FIX.get(name, "综合")

    new_domains = []
    for name in DOMAIN.values():
        items = buckets[name]
        subs = []
        for it in items:
            if it.get("sub") not in subs:
                subs.append(it.get("sub"))
        new_domains.append({"name": name, "subs": subs, "items": items})

    total = sum(len(d["items"]) for d in new_domains)
    out = {
        "total": total,
        "domainCount": len(new_domains),
        "domains": new_domains,
        "updatedAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "structure": "按《面试题.pdf》四部分原顺序；新搜集题排在所属部分末尾",
    }

    print("\n结果：")
    for d in new_domains:
        lv = Counter(i.get("level") for i in d["items"])
        print(f"  {d['name']:<24} {len(d['items']):>3} 题   基础 {lv.get('基础',0)} / 进阶 {lv.get('进阶',0)} / 高阶 {lv.get('高阶',0)}")
    print(f"  合计 {total} 题（难度改档 {fixed} 题）")
    print("\n前 8 题预览：")
    for i in new_domains[0]["items"][:8]:
        print(f"   {i['id']} [{i['level']}] {i.get('q','')[:42]}")

    if not apply:
        print("\n只是预览，加 --apply 才写文件")
        return

    if not os.path.exists(BACKUP):
        shutil.copy2(BANK, BACKUP)
        print("已备份 ->", BACKUP)
    with open(BANK, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    print("已写入", BANK)


if __name__ == "__main__":
    main()
