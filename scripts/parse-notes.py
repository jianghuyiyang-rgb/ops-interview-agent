# -*- coding: utf-8 -*-
"""把《Linux笔记.pdf》按日期切成一段段，输出 data/notesbook.json 给章节带学用。
日期标题形如：二月十七日 简单介绍计算机 / 三月五日 磁盘管理
"""
import json
import re
import sys
import datetime
import pymupdf

SRC = sys.argv[1] if len(sys.argv) > 1 else r"D:\运维\Linux笔记.pdf"
OUT = sys.argv[2] if len(sys.argv) > 2 else r"C:\Users\15774\Doubao\chats\2026-12-26\new-chat-7\ops-interview-agent\data\notesbook.json"

PAGE_NO = re.compile(r"^\s*\d+\s*/\s*\d+\s*$")
DAY = re.compile(
    r"^\s*([一二三四五六七八九十]{1,3}月(?:[一二三四五六七八九十]{1,3}|[0-9]{1,2})日)\s*(.*)$"
)

doc = pymupdf.open(SRC)
total_pages = doc.page_count
days = []
cur = None
orphan = 0

for idx, page in enumerate(doc):
    pno = idx + 1
    for raw in page.get_text().split("\n"):
        line = raw.strip()
        if not line or PAGE_NO.match(line):
            continue
        m = DAY.match(line)
        if m:
            cur = {
                "date": m.group(1),
                "title": (m.group(2) or "").strip()[:80],
                "pageFrom": pno,
                "pageTo": pno,
                "paras": [],
            }
            days.append(cur)
            continue
        if cur is None:
            orphan += 1
            continue
        cur["paras"].append(line)
        cur["pageTo"] = pno

for d in days:
    d["chars"] = sum(len(p) for p in d["paras"])
    d["paras"] = [p for p in d["paras"] if p]

payload = {
    "source": SRC.split("\\")[-1].split("/")[-1],
    "totalPages": total_pages,
    "dayCount": len(days),
    "generatedAt": datetime.datetime.now().isoformat(timespec="seconds"),
    "days": days,
}

with open(OUT, "w", encoding="utf-8") as f:
    json.dump(payload, f, ensure_ascii=False, indent=1)

print("页数", total_pages, "| 日期段", len(days), "| 未归属行", orphan,
      "| 总字数", sum(d["chars"] for d in days))
print("前 8 段:")
for d in days[:8]:
    print(f"  {d['date']} {d['title']}  p{d['pageFrom']}-{d['pageTo']}  {d['chars']} 字  {len(d['paras'])} 行")
print("后 3 段:")
for d in days[-3:]:
    print(f"  {d['date']} {d['title']}  p{d['pageFrom']}-{d['pageTo']}  {d['chars']} 字")
import os
print("JSON 大小", round(os.path.getsize(OUT) / 1024, 1), "KB")
