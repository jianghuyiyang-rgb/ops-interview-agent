# -*- coding: utf-8 -*-
"""把混在「第一部分 Linux 阶段」里的 K8S / OpenStack 题移回对应部分。

Q192「Service 这种资源对象」这类题原本挂在「Linux 系统与性能 / 网络与协议排障」下，
按《面试题.pdf》四部分划分后留在 Linux 阶段就不对了。这里用点名的方式移动，
不用关键词自动判（避免「微信报警」因为答案里有 secret 被误判成 K8s 题）。

用法：python refine-parts.py [--apply]
"""
import json
import os
import sys
from datetime import datetime

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BANK = os.path.join(BASE, "data", "bank.json")

# 明确属于 K8s / 容器体系的题
MOVE_K8S = [
    "Q185", "Q186", "Q187", "Q188", "Q189", "Q190", "Q191", "Q192", "Q193", "Q194",
    "Q195", "Q196", "Q197", "Q198", "Q199", "Q200", "Q201", "Q202", "Q203", "Q204",
    "Q205", "Q206", "Q207", "Q208", "Q209", "Q210", "Q211", "Q212", "Q213",
    "Q246", "Q247", "Q392", "Q541", "Q549", "Q595", "Q598",
]
# 明确属于 OpenStack / 虚拟化的题
MOVE_OS = ["Q142", "Q152", "Q153", "Q157", "Q160"]

PART_LINUX = "第一部分 Linux 阶段"
PART_OS = "第二部分 OpenStack"
PART_K8S = "第三部分 K8S"


def main():
    apply = "--apply" in sys.argv
    with open(BANK, "r", encoding="utf-8") as f:
        data = json.load(f)
    parts = {d["name"]: d for d in data["domains"]}
    if not all(k in parts for k in (PART_LINUX, PART_OS, PART_K8S)):
        print("题库不是四部分结构，先跑 rebuild-parts.py")
        return

    targets = {}
    for qid in MOVE_K8S:
        targets[qid] = (PART_K8S, "容器与 Kubernetes")
    for qid in MOVE_OS:
        targets[qid] = (PART_OS, "云平台、虚拟化与容灾")

    moves = []
    for it in list(parts[PART_LINUX]["items"]):
        if it["id"] in targets:
            moves.append((it, targets[it["id"]]))

    print(f"待移动 {len(moves)} 题")
    for it, (part, sub) in moves[:8]:
        print(f"  {it['id']} [{it.get('sub','')}] -> {part} | {it['q'][:36]}")
    if len(moves) > 8:
        print(f"  ... 另有 {len(moves) - 8} 题")

    if not apply:
        print("\n只是预览，加 --apply 才写文件")
        return

    for it, (part, sub) in moves:
        parts[PART_LINUX]["items"].remove(it)
        it["sub"] = sub
        parts[part]["items"].append(it)

    data["total"] = sum(len(d["items"]) for d in data["domains"])
    data["updatedAt"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with open(BANK, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)

    print("\n已写入：")
    for d in data["domains"]:
        print("  %-22s %3d 题" % (d["name"], len(d["items"])))


if __name__ == "__main__":
    main()
