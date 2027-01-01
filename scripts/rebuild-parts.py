# -*- coding: utf-8 -*-
"""把 data/bank.json 重组为《面试题.pdf》的四个部分。

PDF 结构（实测）：
  p12  LINUX 阶段
  p129 OpenStack
  p169 K8S
  p217 简历模拟面试题（项目与模拟面试）

脚本做三件事：
  1. 备份原题库为 bank.backup-11ch.json（只备份一次，不覆盖已有备份）
  2. 按 PART_MAP 把原有 11 章并入 4 个部分，每题加 sub 字段记住原子章节
  3. 第四部分补一批贴合简历（Zabbix 监控平台）的项目深挖题
"""
import json
import os
import shutil
import sys
from datetime import datetime

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BANK = os.path.join(BASE, "data", "bank.json")
BACKUP = os.path.join(BASE, "data", "bank.backup-11ch.json")

# 四部分 -> 原有子章节
PART_MAP = [
    ("第一部分 Linux 阶段", "Linux", [
        "Linux 系统与性能",
        "网络与协议排障",
        "Web 服务与中间件",
        "监控、告警与日志",
        "数据库与存储",
        "Shell、自动化与 CI/CD",
        "故障排查场景题",
        "安全与合规",
    ]),
    ("第二部分 OpenStack", "OpenStack", ["云平台、虚拟化与容灾"]),
    ("第三部分 K8S", "K8S", ["容器与 Kubernetes"]),
    ("第四部分 项目与模拟面试", "项目与模拟面试", ["软技能与行为面试", "简历项目深挖"]),
]

# 第四部分新增：贴着简历（西安华盛生物制药 Zabbix 监控平台 / Linux / Chrony）的项目深挖题
EXTRA = [
    {
        "q": "你简历上这个 Zabbix 监控平台，最后接了多少台主机、多少监控项？这么多机器是怎么接进来的？",
        "a": "分三层答。**量化**：先说总数（主机 N 台、监控项 M 个、触发器 K 条），数字按你实际填，不要含糊说「挺多的」。\n\n**接入流程**：① 资产登记（主机名 / IP / 业务归属 / 负责人）→ ② 装 Agent 并改 `Server`、`ServerActive`、`Hostname` → ③ 连通性验证（`zabbix_get -s <ip> -k agent.ping` 返回 1）→ ④ Web 端建主机、套对应模板 → ⑤ 等一轮采集，确认最新数据非空。\n\n**批量手段**：Ansible 或批量 shell 推到全部机器，配好之后用自动发现（network discovery）保证新机器不漏。\n\n一句话收尾：**接入不是「装完就算」，要能证明每台都通了、都有数据**。",
        "level": "进阶",
        "follow": "如果 Hostname 配错会怎样？",
    },
    {
        "q": "Zabbix 里 Item、Trigger、Action、媒介 是什么关系？一条告警从采集到发到手机上走了哪些环节？",
        "a": "链路是四段：\n\n1. **Item（监控项）**：负责采集，比如 `system.cpu.util`、`vfs.fs.size[/,pfree]`，有采集间隔。\n2. **Trigger（触发器）**：用表达式判断采集值，比如 `avg(/host/system.cpu.util,5m)>80`，满足就产生 Event。\n3. **Action（动作）**：拿 Event 去匹配条件（主机组、触发器严重级别、时间段），命中就执行操作——发通知、跑远程命令。\n4. **Media（媒介）**：真正发出去的方式，邮件 / 短信 / 钉钉 / Webhook，绑在用户或用户组上。\n\n所以「告警收不到」也按这四段查：Item 有没有数据 → Trigger 表达式对不对、有没有被 disabled → Action 条件是否命中、是否在维护期 → 媒介和用户组是否配好。**逐段验证，不要一上来就怀疑网络。**",
        "level": "进阶",
        "follow": "维护期（maintenance）是怎么影响 Action 的？",
    },
    {
        "q": "主机数量到几百台以后，Zabbix Server 压力大、数据延迟、页面卡，你从哪几个方向优化？",
        "a": "四个方向，按见效速度排：\n\n1. **分摊采集**：上 Zabbix Proxy，按机房/网段分组，Proxy 本地采集后汇总给 Server，Server 不再直连每台 Agent。\n2. **减负**：把不重要的 Item 采集间隔从 1 分钟调成 5 分钟，删掉没人看的 Item，关掉用不上的模板。\n3. **改主动模式**：Agent 主动推（`ServerActive`）比 Server 轮询省连接和文件句柄，机器多时提升明显。\n4. **治数据库**：`history*` / `trends*` 大表按时间分区，过期用 `drop partition` 秒删；housekeeper 只留必要保留期（趋势留久、原始数据留短）。\n\n补一句：数据库和 Server 分机部署，别和业务抢一台。",
        "level": "进阶",
        "follow": "分区表为什么比 DELETE 快？",
    },
    {
        "q": "你调过哪些触发器阈值？告警太多（告警风暴）的时候你怎么降噪？",
        "a": "阈值思路：**按业务分级 + 加持续时间 + 看趋势**。\n\n- CPU 不用瞬时 90% 就报，用 `avg(5m)>80`，避开编译、备份这类短时尖刺。\n- 磁盘用双条件：使用率 >80% 预警，再加「按近 7 天增长率预计 3 天内写满」的预测告警。\n- 内存看 available 而不是 free，buff/cache 不算缺内存。\n\n降噪手段：① 同类告警合并（同一台机 10 个 Item 一起炸，只发一条）② 依赖关系（网断了别再逐台报 agent 不可达）③ 维护窗口内静默 ④ 分级路由——P0 打电话，P2 进群，P3 只进日报。\n\n口径：**告警的目的是让人行动，不是让人屏蔽**。",
        "level": "进阶",
        "follow": "告警依赖（trigger dependency）具体怎么配？",
    },
    {
        "q": "CPU 使用率告警响了，但业务方说没问题，你怎么判断是真故障还是误报？",
        "a": "三步定性：\n\n1. **看形态**：拉曲线，是单点尖刺还是持续高位；持续 >10 分钟才值得叫醒人。\n2. **看成分**：`top` / `pidstat 1` 区分 user、sys、iowait。user 高是业务算力不够，sys 高看系统调用/中断，iowait 高其实是磁盘慢，不是 CPU。\n3. **对业务**：看同一时段的 QPS、RT、错误率。业务指标平，说明这台机的负载被容量兜住了；业务指标也抖，才是真问题。\n\n结论分三种：短时尖刺 → 调阈值加持续条件；单机热点 → 查是不是流量都打到一台（负载均衡权重/会话粘性）；真容量不足 → 扩容或限流。\n\n**别只回一句「CPU 高但业务正常」就结束，要给结论和动作。**",
        "level": "项目",
        "follow": "load 高但 CPU 不高，可能是什么原因？",
    },
    {
        "q": "磁盘告警为什么一般设 80% 而不是 95%？除了使用率你还会看哪些磁盘指标？",
        "a": "80% 是为了**留出处置窗口**：清理日志、扩容、迁数据都要时间，等到 95% 往往只剩几小时；写满后 ext4 会保留 5% 给 root，业务进程直接报 `No space left on device`，还可能触发数据库只读。\n\n还要看的指标：\n\n- **inode 使用率**：`df -i`。小文件多的目录（session、缓存）常常 inode 先满，空间还很空但已经写不进。\n- **增长速率 / 预测写满时间**：比绝对水位更有用。\n- **IO 等待与延迟**：`iostat -x 1`，`%util` 和 `await`。\n- **inode/磁盘的挂载点归属**：先确认是哪个分区、哪个业务目录。\n\n答题时给一条实操：先 `du -sh /* | sort -h` 找大头，再看是不是日志没轮转或删除后文件被进程占用（`lsof | grep deleted`）。",
        "level": "进阶",
        "follow": "删了文件空间没释放怎么处理？",
    },
    {
        "q": "Zabbix 的历史数据表越来越大，页面越用越慢，你怎么治理？",
        "a": "顺序是**先分区，再定保留期，最后才谈优化查询**。\n\n1. **分区表**：`history`、`history_uint`、`trends` 按天/月分区，过期数据直接 `ALTER TABLE ... DROP PARTITION`，瞬间完成；`DELETE` 会锁表、写 undo，越删越慢。\n2. **保留期**：趋势数据留长（1 年，体积小），原始 history 留短（7~30 天），housekeeper 别再全表扫。\n3. **查询侧**：页面慢常常是「一次拉一年数据」，缩短时间范围、减少同屏主机数；数据库层看慢日志补索引。\n4. **物理层**：history 单独放 SSD，Server 和 DB 分机。\n\n一句话：**Zabbix 数据库的问题 90% 是保留策略和分区没做，不是 SQL 写法问题。**",
        "level": "项目",
        "follow": "trends 和 history 分别存什么？",
    },
    {
        "q": "你用 Zabbix 监控网络设备，是 SNMP 还是 ICMP？设备告警了怎么区分是设备挂了还是链路断了？",
        "a": "两者都用，分工不同：**SNMP 拿状态和性能**（端口 up/down、流量、CPU、内存、光衰），**ICMP 只做存活探测**。只 ping 通不代表设备健康，端口 err-disable 了照样 ping 得通。\n\n区分设备 vs 链路，三个交叉验证：\n\n1. **换源探测**：从另一个网段/另一台机器 ping 同一设备，一边通一边不通 → 链路问题。\n2. **看上游**：登录上游交换机看接入口状态、光功率、有没有 CRC 错包。\n3. **看范围**：同网段/同交换机下多台设备同时失联 → 上游链路或整段网络，不是单台设备。\n\n再补一点：设备重启也会造成短时不可达，看 SNMP 的 `sysUpTime` 归零就能确认是重启而不是断链。",
        "level": "项目",
        "follow": "SNMP v2c 和 v3 的区别？",
    },
    {
        "q": "Zabbix 和 Prometheus 你怎么选？为什么现在很多公司更愿意用 Prometheus？",
        "a": "**Zabbix**：Agent 生态成熟，主机、网络设备、中间件开箱即用，Web 界面直接配，适合传统 IDC、物理机、交换机多的环境。\n\n**Prometheus**：拉模型 + 多维标签 + PromQL，天然适配容器和 K8s 的动态扩缩容（服务发现自动纳管），告警规则是代码（rules.yml），能做很细的聚合和比率计算，配合 Grafana 出图。\n\n选型落到自己身上最好：**我的环境以物理机 + 网络设备为主，业务还没全上容器，所以用 Zabbix 成本最低；如果要上 K8s，我会在集群里跑 Prometheus + Grafana，Zabbix 继续管主机和网络设备，两边通过 Alertmanager 统一收口。**\n\n这样答，既有判断力，又不会显得只会一个工具。",
        "level": "进阶",
        "follow": "拉模型相对推模型有什么优缺点？",
    },
    {
        "q": "你提到的「标准化监控接入流程」具体是什么？一台新机器上线到纳入监控闭环，你要做哪几步？",
        "a": "六步，缺一步就不算闭环：\n\n1. **资产登记**：主机名、IP、机房、业务归属、负责人，先进 CMDB 或台账。\n2. **Agent 部署**：统一用 Ansible 推，配置模板化（Server 地址、Hostname 规范）。\n3. **挂模板**：按业务类型挂（Web / DB / 缓存 / 中间件），别一律套默认模板。\n4. **阈值分级**：按业务重要度定 P0~P3，不同级别走不同通知渠道。\n5. **告警路由**：Action 里绑到对应业务负责人，别都堆到运维一个人头上。\n6. **验证与复盘**：故意造一次真实告警（比如临时压测 CPU），确认「发得出、收得到、有人接」，并记进文档。\n\n闭环的定义是：**出问题能第一时间知道、知道是谁的事、事后有记录可复盘**。只做前四步，等于装了个看板。",
        "level": "项目",
        "follow": "如果业务方不肯接告警怎么办？",
    },
    {
        "q": "讲一个你排查时间最长或者最有成就感的故障，从头到尾完整讲一遍。",
        "a": "用 STAR 讲，控制在 3 分钟：\n\n- **现象**：谁、什么时候、反馈什么（「早上 9 点业务说系统卡」比「系统有问题」有说服力）。\n- **影响面**：多少用户、是否影响交易、有没有临时缓解。\n- **排查路径**：按层往下——先看监控和告警（有没有同时段异常指标）→ 系统层（`top` / `free` / `iostat` / `ss -s`）→ 应用层（日志、错误码、连接数）→ 依赖层（DB、缓存、下游接口）。每一步说清「用什么命令、看到什么、排除什么」。\n- **根因**：一句话说清，比如「连接池上限 100，慢 SQL 把连接占满，新请求排队超时」。\n- **处置**：临时止血（限流 / 重启 / 摘节点）+ 根治（改配置 / 加索引 / 扩容）。\n- **复盘**：新增了什么监控、改了什么流程，**保证同类问题下次能提前发现**。\n\n面试官最想听的不是你多辛苦，而是**你的排查是不是有章法、结论是不是有依据**。",
        "level": "项目",
        "follow": "如果当时没有监控，你第一步做什么？",
    },
    {
        "q": "简历写了 NTP / Chrony 时间同步，为什么运维里时间准确这么重要？遇到过时间不同步引发的问题吗？",
        "a": "时间偏了会连锁出事：\n\n- **排障失效**：多台机器日志时序错位，拼不出真实因果，容易查错方向。\n- **认证失败**：TLS 证书校验、Kerberos、JWT 过期判断都依赖时间，偏差大会直接报证书无效。\n- **集群异常**：Redis Sentinel、etcd、Kafka 依赖时间做选举和租约，时钟跳变会触发误切换。\n- **数据错乱**：监控曲线错位、备份时间戳混乱、定时任务重复或漏跑。\n\n做法：内网统一一台（或两台）chrony 指向外部源，其余机器全部指向内网源，防火墙只放行内网源出 123/UDP；用 `chronyc tracking` 看 offset 和 stratum，`chronyc sources -v` 看同步状态，把 `offset > 100ms` 直接做成监控项。\n\n虚拟机还要注意：宿主机的时钟同步和 VM 内的 chrony 打架，容易周期性跳变。",
        "level": "进阶",
        "follow": "chrony 和 ntpd 的区别？",
    },
]


def main():
    with open(BANK, "r", encoding="utf-8") as f:
        bank = json.load(f)

    if not os.path.exists(BACKUP):
        shutil.copy2(BANK, BACKUP)
        print("已备份 ->", BACKUP)

    old = {d["name"]: d for d in bank["domains"]}
    old_ids = []
    for d in bank["domains"]:
        old_ids.extend(i["id"] for i in d["items"])
    max_num = max([int(i[1:]) for i in old_ids if i.startswith("Q") and i[1:].isdigit()] or [0])

    new_domains = []
    mapped_sub = set()
    for part_name, short, subs in PART_MAP:
        items = []
        for sub in subs:
            src = old.get(sub)
            if not src:
                continue
            mapped_sub.add(sub)
            for it in src["items"]:
                it2 = dict(it)
                it2["sub"] = sub
                items.append(it2)
        new_domains.append({
            "name": part_name,
            "short": short,
            "subs": [s for s in subs if s in mapped_sub or s not in old],
            "items": items,
        })

    missing = [n for n in old if n not in mapped_sub]
    if missing:
        print("!! 未归属的旧章节:", missing)
        raise SystemExit(1)

    # 第四部分补题
    part4 = new_domains[3]
    added = 0
    for idx, ex in enumerate(EXTRA):
        max_num += 1
        item = {
            "id": "Q%03d" % max_num if max_num >= 100 else "Q%02d" % max_num,
            "level": ex.get("level", "进阶"),
            "hot": False,
            "title": ex["q"],
            "q": ex["q"],
            "a": ex["a"],
            "follow": ex.get("follow", ""),
            "sub": "简历项目深挖",
        }
        part4["items"].append(item)
        added += 1

    total = sum(len(d["items"]) for d in new_domains)
    out = {
        "total": total,
        "domainCount": len(new_domains),
        "domains": new_domains,
        "updatedAt": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "structure": "按《面试题.pdf》四部分：Linux 阶段 / OpenStack / K8S / 项目与模拟面试",
    }
    with open(BANK, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)

    print("重划分完成：%d 个部分，共 %d 题（新增 %d）" % (len(new_domains), total, added))
    for d in new_domains:
        print("  %-22s %3d 题  | %s" % (d["name"], len(d["items"]), " / ".join(d["subs"])))


if __name__ == "__main__":
    main()
