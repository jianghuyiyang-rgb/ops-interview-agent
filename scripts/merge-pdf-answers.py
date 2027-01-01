# -*- coding: utf-8 -*-
"""把 PDF 正文里抽出的完整答案合并回题库，并清掉历史遗留的串题（答案里混进下一题内容）。

规则：
  1. 同一道题在 PDF 里可能出现多次（题干被高亮批注覆盖造成重复块），取答案最长的那份；
  2. 答案里若混进了别的题的题干，截断到那之前（老解析把下一题的行拼进来了）；
  3. 只在 PDF 版本"明显更完整"时替换：PDF 长度 >= 题库长度 * 1.15 且 >= 120 字；
     题库里手写的、更精炼的答案保持不动；
  4. PDF 上原来画的底色标注（黄 / 粉 / 红）用 [[hl:y|p|r]]…[[/hl]] 保留，前端渲染成底色。

用法：
  python merge-pdf-answers.py            # 预览
  python merge-pdf-answers.py --apply    # 写入 data/bank.json
"""
import json
import os
import re
import shutil
import sys
from datetime import datetime
import importlib.util

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BANK = os.path.join(BASE, "data", "bank.json")
PDFQA = os.path.join(BASE, "data", "pdf-qa.json")
BACKUP = os.path.join(BASE, "data", "bank.backup-before-answerfix.json")

PAT_QLINE = re.compile(r"(?:^|\n)\s*(\d{1,3})\s*[.、]\s*([^\n]{1,90})")


def norm(t):
    t = str(t).lower()
    return re.sub(r"[`'\"“”‘’（）()【】\[\]、，。？?：:；;！!\-—_\s/\\|.,\]]+", "", t)


def main():
    apply = "--apply" in sys.argv
    bank = json.load(open(BANK, "r", encoding="utf-8"))
    pdf = json.load(open(PDFQA, "r", encoding="utf-8"))["items"]

    items = {}
    for d in bank["domains"]:
        for it in d["items"]:
            items[it["id"]] = it

    # 题干前缀（归一化前 8 字）-> 题 id，用于识别"这是另一道题的开头"
    prefix = {}
    for it in items.values():
        n = norm(it.get("q", ""))
        if len(n) >= 8:
            prefix.setdefault(n[:8], set()).add(it["id"])

    # PDF 目录 425 条的题干前缀：文档自己的题名，比题库索引覆盖更全，用来判题界最准
    spec = importlib.util.spec_from_file_location("ex2", os.path.join(BASE, "scripts", "pdf-answer-extract2.py"))
    ex2 = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(ex2)
    toc_keys = set()
    for t in ex2.parse_toc():
        n = norm(t["q"])
        if len(n) >= 6:
            toc_keys.add(n[:6])
    print("目录题干前缀：", len(toc_keys), "条")
    bank_keys6 = set()
    for it in items.values():
        n = norm(it.get("q", ""))
        if len(n) >= 6:
            bank_keys6.add(n[:6])

    def is_other_question(body, own_id):
        n = norm(body)
        if len(n) < 8:
            return False
        owners = prefix.get(n[:8])
        return bool(owners) and own_id not in owners

    def clean_answer(a, own_id):
        """把混进来的下一题内容截掉（先剥掉 [[hl]] 底色标记再判断），并去掉相邻重复行"""
        out = []
        seen = set()
        for ln in a.split("\n"):
            plain = re.sub(r"\[\[hl:[a-z]\]\]|\[\[/hl\]\]", "", ln).strip()
            m = re.match(r"^\s*(\d{1,3})\s*[.、]\s*(.+)$", plain)
            if m:
                body = m.group(2).strip()
                nb = norm(body)
                # 这行是另一道题的开头，三种依据任一成立：
                #   a) 对得上题库里另一道题的题干；
                #   b) 对得上 PDF 目录里某条题名（6 字前缀）；
                #   c) 短标题式的「数字. 标题」行，且前半段已经攒了内容
                hit_bank = is_other_question(body, own_id)
                hit_toc = len(nb) >= 6 and (nb[:6] in toc_keys or nb[:6] in bank_keys6)
                looks_heading = (
                    len(body) <= 45
                    and not body.endswith(("。", "；", "！", "）", ")"))
                    and sum(len(x) for x in out) >= 80
                )
                if hit_bank or hit_toc or looks_heading:
                    break
            m2 = re.search(r"(?<!\d)(\d{1,3})\s*[.、]\s*([^。\n]{6,50})", plain)
            if m2 and is_other_question(m2.group(2), own_id):
                head = plain[: m2.start()].rstrip()
                if head:
                    out.append(head)
                break
            key = norm(plain)
            if key and key in seen:
                continue
            if key:
                seen.add(key)
            out.append(ln)
        return "\n".join(out).strip()

    best = {}
    for p in pdf:
        bid = p.get("bank_id")
        a = (p.get("a") or "").strip()
        if not bid or bid not in items or not a:
            continue
        cur_len = len(items[bid].get("a") or "")
        # 上限：PDF 抽取偶尔会把后面很多页都吞进来（题号边界失效），
        # 这类超长结果不要，宁可保留题库原答案
        cap = min(6000, max(1500, cur_len * 8))
        if len(a) > cap:
            continue
        if bid not in best or len(a) > len(best[bid]):
            best[bid] = a

    plan = []
    for bid, a in best.items():
        a = clean_answer(a, bid)
        cur_len = len(items[bid].get("a") or "")
        if len(a) >= 120 and len(a) >= cur_len * 1.15:
            plan.append((bid, cur_len, len(a), a))

    plan.sort(key=lambda x: -(x[2] - x[1]))
    print(f"PDF 里能对上题库的题：{len(best)} 道")
    print(f"判定需要补全的：{len(plan)} 道")
    print("差距最大的 15 道：")
    for bid, old, new, _ in plan[:15]:
        print(f"   {bid}  {old} -> {new} 字   {items[bid].get('q','')[:34]}")
    print("带底色标注的题数：", sum(1 for _, _, _, a in plan if "[[hl:" in a))

    if plan:
        sample = plan[0]
        print(f"\n示例 {sample[0]} 的前 400 字：")
        print(sample[3][:400])

    if not apply:
        print("\n只是预览，加 --apply 才写文件")
        return

    for bid, old, new, a in plan:
        items[bid]["a"] = a
        items[bid]["answerSource"] = "PDF 原文补全"

    bank["updatedAt"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    bank["answerFixedAt"] = bank["updatedAt"]
    if not os.path.exists(BACKUP):
        shutil.copy2(BANK, BACKUP)
        print("已备份 ->", BACKUP)
    json.dump(bank, open(BANK, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("已写入", BANK, f"（替换 {len(plan)} 道题的答案）")


if __name__ == "__main__":
    main()
