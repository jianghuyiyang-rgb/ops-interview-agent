# -*- coding: utf-8 -*-
"""把题库里被截断的答案（结尾是「…」的）从《面试题.pdf》正文重新抽全。

背景：早期建库时按字数截断，192 条答案结尾带省略号，读起来「没说完」。
现在按 PDF 正文的题目顺序，把每题从「题干行之后」到「下一题题干之前」的完整正文补回去。

用法：
  python refill-answers-from-pdf.py            # 干跑，只打印样例统计
  python refill-answers-from-pdf.py --apply    # 写入 data/bank.json
  python refill-answers-from-pdf.py --apply --all   # 连没截断的题也一起用 PDF 原文刷新
"""
import json
import os
import re
import shutil
import sys
from datetime import datetime

import pymupdf

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BANK = os.path.join(BASE, "data", "bank.json")
BACKUP = os.path.join(BASE, "data", "bank.backup-before-refill.json")
PDF = r"D:\运维\面试题.pdf"

PAT_NO = re.compile(r"^\s*\d{1,3}\s*[\.、]\s*")
PAT_PAGENO = re.compile(r"^\s*\d{1,3}\s*$")


def norm(t):
    t = str(t).lower()
    return re.sub(r"[`'\"“”‘’（）()【】\[\]、，。？?：:；;！!\-—_\s/\\|.…⋯]+", "", t)


def build_lines():
    """把 PDF 每页拆成行，保留 (page, line)，并拼成连续列表"""
    doc = pymupdf.open(PDF)
    out = []
    for pi, page in enumerate(doc):
        for line in page.get_text("text").splitlines():
            out.append({"page": pi + 1, "text": line})
    return out


def line_key(text):
    """题干匹配键：去掉行首题号后归一化"""
    return norm(PAT_NO.sub("", text))


def locate(lines, key, start):
    """从 start 之后找题干行，返回行索引；找不到返回 -1"""
    k = key[:12]
    if not k:
        return -1
    for i in range(start, len(lines)):
        if line_key(lines[i]["text"]).startswith(k):
            return i
    return -1


def clean_answer(chunk):
    """把一题的正文行整理成可读答案"""
    rows = []
    for r in chunk:
        t = r["text"].rstrip()
        if not t.strip():
            rows.append("")
            continue
        if PAT_PAGENO.match(t):  # 页脚页码
            continue
        rows.append(t.strip())

    # 页脚/页眉噪声：整页只有页码的情况上面已处理，这里再兜一层重复的水印行
    drop = {"运维面试题", "面试题"}
    rows = [t for t in rows if t not in drop]

    # 合并软换行：命令/列表/编号行单独保留，其余按中文习惯拼接
    keep_alone = re.compile(r"^(#|>|\$|\s*[-*•]|\s*\d+[\)\.、]|\s*\(|\s*（|\s*[A-Za-z_/][^\s]*\s*[=#]|\s*[a-zA-Z_\-]+\s*:|\s*kubectl|\s*ovs-|\s*docker|\s*systemctl|\s*ip\s|\s*netstat|\s*ss\s|\s*tcpdump|\s*vim|\s*cat\s|\s*echo|\s*grep)")
    out = []
    for t in rows:
        if not t:
            if out and out[-1] != "":
                out.append("")
            continue
        if keep_alone.match(t) or len(t) <= 12 and re.search(r"[#:]", t):
            out.append(t)
            continue
        if out and out[-1] and not out[-1].endswith(("。", "；", "!", "！", "?", "？", ":", "：")) \
                and not keep_alone.match(out[-1]):
            prev = out[-1]
            if re.search(r"[A-Za-z0-9]$", prev) and re.match(r"^[A-Za-z0-9]", t):
                out[-1] = prev + " " + t
            else:
                out[-1] = prev + t
        else:
            out.append(t)
    while out and out[-1] == "":
        out.pop()
    return "\n".join(out).strip()


def main():
    apply = "--apply" in sys.argv
    do_all = "--all" in sys.argv

    data = json.load(open(BANK, "r", encoding="utf-8"))
    flat = [(d["name"], it) for d in data["domains"] for it in d["items"]]
    lines = build_lines()
    print(f"PDF 共 {len(lines)} 行")

    # 按题库顺序定位每题在正文中的起始行（游标单调递增，避免前后错位）
    cursor = 0
    starts = []
    for name, it in flat:
        k = norm(it.get("q", ""))
        idx = locate(lines, k, cursor)
        if idx >= 0:
            cursor = idx + 1
        starts.append(idx)

    hit = sum(1 for s in starts if s >= 0)
    print(f"题库 {len(flat)} 题，正文定位成功 {hit} 题")

    changed = 0
    skipped_short = 0
    no_locate = 0
    samples = []
    for i, (name, it) in enumerate(flat):
        a = (it.get("a") or "").strip()
        truncated = a.endswith("…") or a.endswith("...") or a.endswith("⋯")
        if not (truncated or do_all):
            continue
        s = starts[i]
        if s < 0:
            no_locate += 1
            continue
        # 终点：后面第一道已定位的题
        end = None
        for j in range(i + 1, len(flat)):
            if starts[j] > s:
                end = starts[j]
                break
        if end is None:
            end = min(len(lines), s + 120)
        chunk = lines[s + 1:end]
        new_a = clean_answer(chunk)
        if len(new_a) < max(30, int(len(a) * 0.9)):
            skipped_short += 1
            if len(samples) < 6:
                samples.append((it["id"], "SKIP-TOO-SHORT", a[-40:], new_a[:80]))
            continue
        if not apply:
            changed += 1
            if len(samples) < 8:
                samples.append((it["id"], it.get("q", "")[:26], a[-40:], new_a[:220]))
            continue
        it["a"] = new_a
        changed += 1

    print(f"\n{'将补全' if not apply else '已补全'} {changed} 题；定位失败 {no_locate} 题；抽出来反而更短而跳过 {skipped_short} 题")
    print("\n样例：")
    for s in samples:
        print("---", s[0], s[1])
        print("   旧尾:", s[2].replace("\n", " "))
        print("   新文:", s[3].replace("\n", " ")[:200])

    if not apply:
        print("\n干跑结束，加 --apply 才写文件")
        return

    data["updatedAt"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    if not os.path.exists(BACKUP):
        shutil.copy2(BANK, BACKUP)
        print("已备份 ->", BACKUP)
    json.dump(data, open(BANK, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("已写入", BANK)


if __name__ == "__main__":
    main()
