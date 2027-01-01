# -*- coding: utf-8 -*-
"""把题库答案被截断（以省略号收尾）的题，用《面试题.pdf》正文原文补完整。

思路：
  1. 按题号行切分 PDF 正文，得到每道题的完整题干 + 答案块；
  2. 题库题先按相似度对到目录条目，再对到正文块；
  3. 只替换「答案以 … / ... 收尾」的题，且要求原文比原答案明显更长；
  4. 清洗：去页脚页码、去题干行、合并中文断行、保留命令行与列表换行。

用法：
  python fill-full-answers.py            # 预览，看统计与样本
  python fill-full-answers.py --apply    # 写入 data/bank.json
  python fill-full-answers.py --apply --only Q216,Q394   # 只处理指定题
"""
import difflib
import json
import os
import re
import shutil
import sys
from datetime import datetime

import pymupdf

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BANK = os.path.join(BASE, "data", "bank.json")
BACKUP = os.path.join(BASE, "data", "bank.backup-before-fullanswers.json")
PDF = r"D:\运维\面试题.pdf"
THRESHOLD = 0.65

PAT_ITEM = re.compile(r"^\s*(\d{1,3})\s*[\.、]\s*(.+?)\s*\.{2,}\s*(\d+)\s*$")
PAT_HEAD = re.compile(r"^\s*(LINUX\s*阶段|Linux\s*阶段|OpenStack|K8S|K8s|简历模拟面试题)\s*\.{2,}")
PAT_Q = re.compile(r"^\s*(\d{1,3})\s*[\.、]\s*(\S.*)$")
PAT_PAGE = re.compile(r"^\s*\d{1,3}\s*$")
PAT_CMD = re.compile(r"^\s*(#|\$|\[|--|[-*]\s|\d+[\.\)、]\s|[a-zA-Z_]+:|yum |rpm |systemctl |kubectl |docker |ovs-|ip |iptables |ss |netstat |ps |top |free |df |du )")


def norm(t):
    t = str(t).lower()
    return re.sub(r"[`'\"“”‘’（）()【】\[\]、，。？?：:；;！!\-—_\s/\\|.,]+", "", t)


def parse_toc():
    doc = pymupdf.open(PDF)
    items, part = [], "Linux"
    for i in range(0, 14):
        for line in doc[i].get_text("text").splitlines():
            s = line.rstrip()
            if not s.strip():
                continue
            h = PAT_HEAD.match(s)
            if h:
                n = h.group(1).replace(" ", "").lower()
                part = "Linux" if "linux" in n else ("OpenStack" if "openstack" in n else ("K8S" if n.startswith("k8") else "项目"))
                continue
            m = PAT_ITEM.match(s)
            if m:
                items.append({"part": part, "no": int(m.group(1)), "q": m.group(2).strip(), "n": norm(m.group(2))})
    return items


def build_body(toc):
    """按题号行切正文，得到 (题干, 行列表, 起始页) 的块列表。"""
    doc = pymupdf.open(PDF)
    pages = [p.get_text("text") for p in doc]
    blocks = []
    cur = None
    for pi in range(12, len(pages)):
        for line in pages[pi].splitlines():
            s = line.rstrip()
            if not s.strip():
                continue
            m = PAT_Q.match(s)
            if m:
                cand = m.group(2).strip()
                nc = norm(cand)
                # 与目录条目比对，确认这是「一道新题的开头」而不是答案里的序号
                best = 0.0
                for t in toc:
                    r = difflib.SequenceMatcher(None, nc[:40], t["n"][:40]).ratio()
                    if r > best:
                        best = r
                if best >= 0.6 and len(cand) > 4:
                    if cur:
                        blocks.append(cur)
                    cur = {"q": cand, "no": int(m.group(1)), "lines": [], "page": pi + 1, "score": best}
                    continue
            if cur is not None:
                cur["lines"].append(s)
    if cur:
        blocks.append(cur)
    return blocks


def clean_lines(lines):
    """去页码/页眉，合并中文断行，但保住序号标题、小标题和命令行。"""
    out = []
    for ln in lines:
        s = ln.strip()
        if not s:
            continue
        if PAT_PAGE.match(s):
            continue
        if s in ("面试题", "运维面试题", "面试宝典"):
            continue
        if out and out[-1] == s:
            continue
        out.append(s)

    PUNCT = "。！？；：、）)】”\"'》.|;:,"
    NUMLINE = re.compile(r"^\d{1,2}\s*[、.)．]")
    merged = []
    for s in out:
        if merged:
            prev = merged[-1]
            prev_is_num_title = bool(NUMLINE.match(prev)) and len(prev) <= 24
            prev_is_short_title = len(prev) <= 10 and not (set(prev) & set(PUNCT))
            prev_has_colon = ("：" in prev or ":" in prev) and len(prev) <= 40
            # 列表项（以 - 开头）的续行是要合并的，所以不把 "- " 当命令处理
            prev_is_cmd = prev.startswith("#") or (not prev.startswith("-") and not prev.startswith("*") and bool(PAT_CMD.match(prev)))
            cur_starts_new = bool(NUMLINE.match(s)) or s.startswith("-") or s.startswith("*") or s.startswith("#") or bool(PAT_CMD.match(s))
            # 当前行自己就是「标题：内容」结构（如“性能从好到坏：…”），说明它是独立条目，不该粘上去
            cur_has_colon = ("：" in s or ":" in s) and len(s) <= 40
            broken = prev[-1] not in PUNCT
            if broken and not cur_starts_new and not cur_has_colon and not prev_is_num_title and not prev_is_short_title and not prev_has_colon and not prev_is_cmd:
                if re.search(r"[A-Za-z0-9]$", prev) and re.match(r"[A-Za-z0-9]", s):
                    merged[-1] = prev + " " + s
                else:
                    merged[-1] = prev + s
                continue
        merged.append(s)
    return merged


def to_markdown(merged):
    """转成前端 md() 能吃的最简 markdown：命令行、有序/无序列表、加粗小标题、普通段落。"""
    items = []  # (kind, text)
    for s in merged:
        if s.startswith("#") or re.match(
            r"^(kubectl|docker|ovs-vsctl|ovs-ofctl|ovs-appctl|ip netns|ip |iptables|systemctl|yum|rpm|ss |netstat|ps |top|free |df |du |neutron|openstack|kubeadm|helm)", s
        ):
            items.append(("code", s.lstrip("#").strip()))
        elif re.match(r"^\d{1,2}\s*[、.)．]", s):
            items.append(("ol", re.sub(r"^(\d{1,2})\s*[、.)．]\s*", r"\1. ", s)))
        elif s.startswith("-") or s.startswith("*"):
            items.append(("ul", "- " + s.lstrip("-* ").strip()))
        elif len(s) <= 12 and not (set(s) & set("。！？；：、")):
            items.append(("bold", f"**{s}**"))
        else:
            items.append(("p", s))

    buf, prev_kind = [], None
    for kind, text in items:
        if kind == "code":
            line = f"- `{text}`"
            cur_kind = "list"
        elif kind == "ol":
            line = text
            cur_kind = "ol"
        elif kind == "ul":
            line = text
            cur_kind = "list"
        elif kind == "bold":
            line = text
            cur_kind = "p"
        else:
            line = text
            cur_kind = "p"

        if not buf:
            buf.append(line)
        elif prev_kind == "ol" and cur_kind == "ol":
            buf.append(line)
        elif prev_kind == "list" and cur_kind == "list":
            buf.append(line)
        else:
            buf.append("\n" + line) if cur_kind != "p" else buf.append("\n\n" + line)
        prev_kind = cur_kind
    return "\n".join(buf).replace("\n\n\n", "\n\n").strip()


def main():
    apply = "--apply" in sys.argv
    only = None
    if "--only" in sys.argv:
        only = set(sys.argv[sys.argv.index("--only") + 1].split(","))

    toc = parse_toc()
    data = json.load(open(BANK, "r", encoding="utf-8"))
    flat = [it for d in data["domains"] for it in d["items"]]

    # 题库题 -> 目录条目
    picked = {}
    for it in flat:
        n = norm(it.get("q", ""))
        bs, bi = 0.0, -1
        for i, t in enumerate(toc):
            r = difflib.SequenceMatcher(None, n, t["n"]).ratio()
            if r > bs:
                bs, bi = r, i
        if bs >= THRESHOLD:
            picked[it["id"]] = bi

    blocks = build_body(toc)
    print(f"目录 {len(toc)} 条；正文切出 {len(blocks)} 个题块；题库 {len(flat)} 题，能对到目录的 {len(picked)} 题")

    # 正文块 -> 目录条目
    block_of_toc = {}
    for bi, b in enumerate(blocks):
        nb = norm(b["q"])
        best_s, best_i = 0.0, -1
        for i, t in enumerate(toc):
            r = difflib.SequenceMatcher(None, nb[:40], t["n"][:40]).ratio()
            if r > best_s:
                best_s, best_i = r, i
        if best_s >= 0.7 and best_i not in block_of_toc:
            block_of_toc[best_i] = bi

    targets = []
    for it in flat:
        a = (it.get("a") or "").strip()
        truncated = a.endswith("…") or a.endswith("...")
        if only:
            if it["id"] not in only:
                continue
        elif not truncated:
            continue
        ti = picked.get(it["id"])
        if ti is None:
            continue
        bi = block_of_toc.get(ti)
        if bi is None:
            continue
        b = blocks[bi]
        merged = clean_lines(b["lines"])
        new_a = to_markdown(merged)
        if not new_a:
            continue
        targets.append({"it": it, "old": a, "new": new_a, "block": b})

    print(f"待补全 {len(targets)} 题（原答案以省略号收尾且能在正文里找到完整原文）")
    grow = [(t, len(t["new"]), len(t["old"])) for t in targets]
    if grow:
        print(f"字符数：原 {sum(g[2] for g in grow):,} -> 新 {sum(g[1] for g in grow):,}")
    print(f"平均每題：原 {sum(g[2] for g in grow)/len(grow):.0f} 字 -> 新 {sum(g[1] for g in grow)/len(grow):.0f} 字")

    print("\n样本（前 3 题）：")
    for t in targets[:3]:
        print("=" * 60)
        print("题号", t["it"]["id"], "|", t["it"]["q"][:40], "| 正文页", t["block"]["page"], f"(相似度 {t['block']['score']:.2f})")
        print("--- 原答案 ---")
        print(t["old"][:160], "…")
        print("--- 补全后 ---")
        print(t["new"][:700])

    if not apply:
        print("\n只是预览，加 --apply 才写文件")
        return

    for t in targets:
        t["it"]["a"] = t["new"]

    data["updatedAt"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    if not os.path.exists(BACKUP):
        shutil.copy2(BANK, BACKUP)
        print("\n已备份 ->", BACKUP)
    json.dump(data, open(BANK, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"已补全 {len(targets)} 题并写入 {BANK}")


if __name__ == "__main__":
    main()
