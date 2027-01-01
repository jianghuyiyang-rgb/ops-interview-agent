# -*- coding: utf-8 -*-
"""按「改造前的原始显示顺序」重排四个部分。

为什么不能按 id 排：原始题库里不同主题的编号是交错的（同一子章节的题 id 不连续），
按 id 升序会把第一部分切成 55 段，看着乱。

真正可靠的原顺序在 bank.backup-11ch.json（重划分之前的 11 章结构）里：
把所有题的数组位置按「第1章第1题、第1章第2题……第2章第1题……」
连续编号成 order，新结构里每个部分内部按 order 排序，就完全等同于当初看到的样子。

后搜集的题（source 有值）按用户要求排在各部分末尾，组内仍按原顺序。
本轮新增的简历项目深挖题不在备份里，天然排最后。

用法：python restore-order.py [--apply]
"""
import json
import os
import sys
from datetime import datetime

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BANK = os.path.join(BASE, "data", "bank.json")
BACKUP = os.path.join(BASE, "data", "bank.backup-11ch.json")


def main():
    apply = "--apply" in sys.argv
    if not os.path.exists(BACKUP):
        print("找不到 bank.backup-11ch.json，无法还原原顺序")
        return

    with open(BACKUP, "r", encoding="utf-8") as f:
        old = json.load(f)
    with open(BANK, "r", encoding="utf-8") as f:
        cur = json.load(f)

    # 原始顺序：跨章节连续编号
    order = {}
    seq = 0
    for d in old["domains"]:
        for it in d["items"]:
            seq += 1
            order[it["id"]] = seq
    print(f"备份里 {len(order)} 题，原始顺序 1..{seq}")

    BIG = 10 ** 6
    for d in cur["domains"]:
        before = [it["id"] for it in d["items"]]
        d["items"].sort(key=lambda it: (
            1 if it.get("source") else 0,          # 原始题在前，后搜集的在后
            order.get(it["id"], BIG),              # 各自组内按原顺序
        ))
        after = [it["id"] for it in d["items"]]
        # 统计分段数
        seg = 0
        prev = None
        for it in d["items"]:
            if it.get("sub") != prev:
                seg += 1
                prev = it.get("sub")
        flag = "重排" if before != after else "已是原顺序"
        print(f"{d['name']}: {len(d['items'])} 题 · {flag} · 子章节 {seg} 段 · 首 {after[0]} 末 {after[-1]}")

    if not apply:
        print("\n只是预览，加 --apply 才写文件")
        return

    cur["updatedAt"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with open(BANK, "w", encoding="utf-8") as f:
        json.dump(cur, f, ensure_ascii=False, indent=1)
    print("已写入 data/bank.json")


if __name__ == "__main__":
    main()
