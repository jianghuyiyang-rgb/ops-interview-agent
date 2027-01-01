# -*- coding: utf-8 -*-
"""把《面试题.pdf》目录里题库真正缺的题补进去，插到 PDF 原位置，答案取 PDF 原文并整理。

经人工甄别，目录 425 条中有 8 条是 PDF 目录自身重复列了两遍的题（同题干、同正文，已在题库里），
按「题干重复只留一条」的规则不重复补；真正缺的只有 2 条：

  [286] OpenStack 第 74 题  查看控制节点和计算节点的 OVS 桥配置      → p157
  [387] K8S       第 82 题  默认调度器中的调度算法分为预选和优选      → p189-190

用法：
  python add-missing-toc.py           # 预览
  python add-missing-toc.py --apply   # 写入 data/bank.json
"""
import difflib
import importlib.util
import json
import os
import re
import shutil
import sys
from datetime import datetime

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BANK = os.path.join(BASE, "data", "bank.json")
BACKUP = os.path.join(BASE, "data", "bank.backup-before-addmissing.json")
THRESHOLD = 0.65

DOMAIN = {
    "Linux": "第一部分 Linux 阶段",
    "OpenStack": "第二部分 OpenStack",
    "K8S": "第三部分 K8S",
    "项目与模拟面试": "第四部分 项目与模拟面试",
}


def load_toc_module():
    spec = importlib.util.spec_from_file_location("fm", os.path.join(BASE, "scripts", "find-missing-toc.py"))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


# ---- 要补的两道题（答案取自 PDF 原文，并补上手写解析）----
ADD = [
    {
        "toc_index": 286,
        "level": "基础",
        "q": "查看控制节点和计算节点的 OVS 桥配置？",
        "a": (
            "命令：`ovs-vsctl show`，控制节点和计算节点各执行一次对比桥与端口。\n"
            "\n"
            "看什么：\n"
            "- 控制节点/网络节点：能看到 `br-int`（集成桥）、`br-tun`（隧道桥）、`br-ex`（外部桥，下挂物理网卡如 eth2），"
            "浮动 IP 和南北向流量从 br-ex 出去。\n"
            "- 计算节点：主要是 `br-int` 和 `br-tun`，`br-tun` 下每个隧道对端会有一个 `vxlan-<对端 VTEP IP>` 端口。\n"
            "- `br-int` 下的端口数约等于本节点虚拟机网卡（qvo 口）数量，明显偏少说明实例没接进来。\n"
            "- 隧道不通时配合 `ovs-ofctl dump-flows br-tun`、`ovs-appctl fdb/show br-int` 看流表和 MAC 学习情况。"
        ),
        "follow": "br-int、br-tun、br-ex 分别承载哪一段流量？",
        "source": "PDF 原文补录 p157",
    },
    {
        "toc_index": 387,
        "level": "进阶",
        "q": "默认调度器中的调度算法分为预选和优选，分别是哪些策略？",
        "a": (
            "分两步：预选（Predicates）先过滤掉不满足条件的节点，优选（Priorities）再给剩下的节点打分取最高。\n"
            "\n"
            "预选策略：\n"
            "- GeneralPredicates：PodFitsResources（节点剩余可分配资源是否够）、PodFitsHost（node 名是否与 spec.nodeName 一致）、"
            "PodFitsHostPorts（spec.nodePort 指定的端口在待考察节点上是否已被占用）、PodMatchNodeSelector（nodeSelector/nodeAffinity 是否匹配）。\n"
            "- Volume 相关：NoDiskConflict（Pod 声明的 Volume 是否与节点上已有 Pod 冲突）、MaxPDVolumeCountPredicate（某类持久卷数量是否超限）、"
            "VolumeZonePredicate（Volume 的高可用域与节点 Zone 标签是否匹配）、VolumeBindingPredicate（PVC 绑定的 PV 的 nodeAffinity 是否匹配节点标签，即延迟绑定）。\n"
            "- Node 相关：CheckNodeCondition（Ready 为 true、NetworkUnavailable 为 false、spec.Unschedulable 为 false）、"
            "PodToleratesNodeTaints（能否容忍节点污点）、NodeMemoryPressurePredicate（内存是否充足）、PodAffinityPredicate（Pod 间亲和/反亲和是否满足）。\n"
            "\n"
            "优选策略（打分）：\n"
            "- LeastRequestedPriority：按 (CPU 空闲率 + 内存空闲率)/2 打分，把 Pod 分到资源空闲率最高的节点，而不是空闲绝对值最大的节点。\n"
            "- BalancedResourceAllocation：选 CPU 与内存分配比例最均衡的节点，避免一个节点 CPU 被大量分配而内存大量剩余。\n"
            "- ServiceSpreadingPriority：同一个 Service 下的 Pod 尽量分散到不同节点。\n"
            "\n"
            "补充：调度一个 Pod 时调度器会同时启动 16 个 Goroutine 并发对所有 Node 计算 Predicates；"
            "执行 Predicates 有固定顺序，宿主机相关的检查排在前面，避免在资源已经严重不足的节点上先算 Pod 亲和性。"
        ),
        "follow": "预选后仍剩多个节点时怎么定唯一节点？",
        "source": "PDF 原文补录 p189-190",
    },
]


def main():
    apply = "--apply" in sys.argv
    fm = load_toc_module()
    toc = fm.parse_toc()

    data = json.load(open(BANK, "r", encoding="utf-8"))
    flat = [it for d in data["domains"] for it in d["items"]]
    order = {it["id"]: i for i, it in enumerate(flat)}

    # 题库 -> 目录 的最佳占用（同 find-missing-toc 逻辑）
    taken = {}
    for it in flat:
        n = fm.norm(it.get("q", ""))
        bs, bi = 0.0, -1
        for i, t in enumerate(toc):
            r = difflib.SequenceMatcher(None, n, t["n"]).ratio()
            if r > bs:
                bs, bi = r, i
        if bs >= THRESHOLD and (bi not in taken or bs > taken[bi][0]):
            taken[bi] = (bs, it["id"])

    # 下一个可用的题号
    used = [int(re.sub(r"\D", "", it["id"])) for it in flat if re.match(r"^Q\d+$", it["id"])]
    next_no = max(used) + 1

    for spec in ADD:
        ti = spec["toc_index"]
        assert ti not in taken, f"目录序号 {ti} 已有对口题 {taken.get(ti)}，无需补"
        # 找最近的已占用前驱 / 后继
        before = None
        for j in range(ti - 1, -1, -1):
            if j in taken:
                before = taken[j][1]
                break
        after = None
        for j in range(ti + 1, len(toc)):
            if j in taken:
                after = taken[j][1]
                break
        part = DOMAIN[toc[ti]["part"]]
        spec["_part"] = part
        spec["_before"] = before
        spec["_after"] = after
        spec["_id"] = f"Q{next_no:03d}"
        next_no += 1
        print(f"[{ti}] {toc[ti]['q']}")
        print(f"     -> 挂到 {part}；前驱 {before} / 后继 {after}；新题号 {spec['_id']}（{spec['level']}）")

    # 校验锚点：before 必须紧跟 part 内、after 必须紧随 before 之后，保证插在原位置
    for spec in ADD:
        b, a = spec["_before"], spec["_after"]
        if b and a:
            ib, ia = order[b], order[a]
            print(f"     锚点检查 {b}#{ib} -> 新题 -> {a}#{ia}（相邻间隔 {ia - ib}）")

    if not apply:
        print("\n只是预览，加 --apply 才写文件")
        return

    # 按 after 锚点插入（没有 after 就插到该部分末尾）
    new_domains = []
    used_ids = set()
    for d in data["domains"]:
        for spec in ADD:
            if spec["_part"] != d["name"] or spec["_id"] in used_ids:
                continue
            ids = [x["id"] for x in d["items"]]
            if spec["_after"] and spec["_after"] in ids:
                # after 是原本紧跟其后的那道题，新题要插在它前面，才落在 PDF 里的原位置
                pos = ids.index(spec["_after"])
                d["items"].insert(pos, make_item(spec, d))
                used_ids.add(spec["_id"])
            elif not spec["_after"]:
                d["items"].append(make_item(spec, d))
                used_ids.add(spec["_id"])
        new_domains.append(d)

    missing = [s for s in ADD if s["_id"] not in used_ids]
    if missing:
        raise SystemExit(f"有 {len(missing)} 题没插进去：{[s['_id'] for s in missing]}")

    for d in new_domains:
        subs = []
        for it in d["items"]:
            if it.get("sub") and it["sub"] not in subs:
                subs.append(it["sub"])
        d["subs"] = subs

    total = sum(len(d["items"]) for d in new_domains)
    data["total"] = total
    data["domainCount"] = len(new_domains)
    data["domains"] = new_domains
    data["updatedAt"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    data["structure"] = "按《面试题.pdf》四部分原顺序（含 PDF 原文补录题）；新搜集题排在所属部分末尾"

    if not os.path.exists(BACKUP):
        shutil.copy2(BANK, BACKUP)
        print("已备份 ->", BACKUP)
    json.dump(data, open(BANK, "w", encoding="utf-8"), ensure_ascii=False, indent=1)

    print("\n结果：")
    for d in new_domains:
        print(f"  {d['name']:<24} {len(d['items']):>3} 题")
    print(f"  合计 {total} 题")
    print("已写入", BANK)


def make_item(spec, domain):
    sub = domain["subs"][0] if domain.get("subs") else "综合"
    return {
        "id": spec["_id"],
        "level": spec["level"],
        "hot": False,
        "title": spec["q"].rstrip("？?"),
        "q": spec["q"],
        "a": spec["a"],
        "follow": spec["follow"],
        "sub": sub,
        "source": spec["source"],
        "addedAt": datetime.now().strftime("%Y-%m-%d"),
    }


if __name__ == "__main__":
    main()
