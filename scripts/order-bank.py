# -*- coding: utf-8 -*-
"""恢复题库显示顺序 + 统一难度三档。

规矩（用户要求）：
  1. 每个部分内部按题目原始编号（id 数字）升序，恢复《面试题.pdf》里的先后顺序，
     不要因为分类搬动把顺序打乱；
  2. 后来从全网搜集的题（source 有值）编号本来就排在原始题之后，因此自然落到各部分末尾；
  3. 难度只保留三档：基础 / 进阶 / 高阶，原来的「深入」「项目」并入「高阶」。

用法：python order-bank.py [--apply]
"""
import json
import os
import re
import sys
from datetime import datetime

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BANK = os.path.join(BASE, "data", "bank.json")

LEVEL_MAP = {
    "基础": "基础",
    "进阶": "进阶",
    "高阶": "高阶",
    "深入": "高阶",
    "项目": "高阶",
    "中级": "进阶",
    "简单": "基础",
    "困难": "高阶",
}


def num(item_id):
    m = re.match(r"^Q(\d+)$", str(item_id or ""))
    return int(m.group(1)) if m else 10 ** 9


def main():
    apply = "--apply" in sys.argv
    with open(BANK, "r", encoding="utf-8") as f:
        data = json.load(f)

    for d in data["domains"]:
        before = [it["id"] for it in d["items"]]
        d["items"].sort(key=lambda it: num(it["id"]))
        after = [it["id"] for it in d["items"]]
        changed = "重排" if before != after else "已是顺序"
        print(f"{d['name']}: {len(d['items'])} 题 · {changed} · {after[0]} → {after[-1]}")

    fixed = 0
    for d in data["domains"]:
        for it in d["items"]:
            lv = it.get("level") or "基础"
            new_lv = LEVEL_MAP.get(lv, "进阶")
            if new_lv != lv:
                it["level"] = new_lv
                fixed += 1
    print(f"\n难度归并 {fixed} 题到三档")

    if not apply:
        print("\n只是预览，加 --apply 才写文件")
        return

    data["total"] = sum(len(d["items"]) for d in data["domains"])
    data["domainCount"] = len(data["domains"])
    data["updatedAt"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with open(BANK, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    print("已写入 data/bank.json")


if __name__ == "__main__":
    main()
