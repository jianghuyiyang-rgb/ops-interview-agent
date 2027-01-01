# -*- coding: utf-8 -*-
"""补全最后 6 道题干太短、正文里对不上位置的题（答案取自 PDF 原文，手工整理）。

Q139 微信报警（Linux p121）、Q171 OVN（OpenStack p162-163）、
Q199 鉴权概述 / Q200 请求属性 / Q202 鉴权模块（K8S p190-193）、Q369 Containerd（K8S p214-215）
"""
import json
import os
import shutil
from datetime import datetime

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BANK = os.path.join(BASE, "data", "bank.json")
BACKUP = os.path.join(BASE, "data", "bank.backup-before-remain6.json")

ANSWERS = {
    "Q139": """首先要有企业微信，然后需要几个参数，从企业微信后台获取：Agetid、Secret、成员账号、组织部门 ID、应用 ID。
使用 Python 或者 shell 脚本来实现微信报警，就是一个获取企业微信接口、再调用接口来发送信息的过程。

补充：脚本拿到 zabbix 传来的告警内容后，按企业微信的接口格式拼 JSON（touser / toparty / agentid / msgtype=text / content），带上 access_token 往 qyapi.weixin.qq.com 的 message/send 接口发 POST 即可。

PDF 里这道题后面还紧接了两问，一并写全：
- zabbix 客户端如何批量安装：用 ansible + shell 脚本自动化部署 zabbix-agent 软件包和管理配置文件。
- zabbix 分布式是如何做的：使用 zabbix proxy。zabbix proxy 可以代替 zabbix server 收集性能和可用性数据，然后把数据汇报给 zabbix server，并且在一定程度上分担了 zabbix server 的压力。当所有 agent 和 proxy 都报告给一个 zabbix server 并且所有数据都集中收集时，使用 proxy 是实现集中式和分布式监控的最简单方法。
zabbix proxy 仅仅需要一条 tcp 连接到 zabbix server，所以防火墙上只需要加上一条规则即可。proxy 收集到数据之后，首先将数据缓存在本地，然后在一定的时间之后传递给 zabbix server，这样就不会因为服务器的任何临时通信问题而丢失数据。这个时间由 proxy 配置文件中的 ProxyLocalBuffer 和 ProxyOfflineBuffer 参数决定。""",

    "Q171": """OpenvSwitch（OVS）以其丰富的功能和相对优秀的性能，成为 OpenStack 中广泛使用的虚拟交换机。OVS 甚至可以说是网络虚拟化里最重要的工业级开源产品。
OVS 模仿物理交换机设备的工作流程，实现了很多物理交换机当时才支持的许多网络功能。
OVN 提供了许多原生的虚拟网络功能，提升了 OVS 的工作效率和性能。
OVN 是 OpenvSwitch 项目组为 OpenvSwitch 开发的 SDN 控制器。

同其他 SDN 产品相比，OVN 对 OpenvSwitch 及 OpenStack 有更好的兼容性和性能。OVN 项目组的演讲里提到 OVN 存在的意义（目标）：
1. 可用于生产环境
2. 简洁的设计
3. 支持 1000 台以上的物理机环境（也支持相当数量的虚拟机/容器环境）
4. 基于已有的 OpenStack OVS 插件来提升性能和稳定性
5. 成为 OpenStack + OVS 集成场景下的首选方案

OVN 对运行平台没有额外的要求，只要能够运行 OVS，就可以运行 OVN，所以从 OVS 升级到 OVN 是非常简单快捷的。原有的网络、路由等数据不会丢失，也不需要对这些数据导入导出来做数据迁移。
OVN 可以和很多 CMS（Cloud Management System）集成到一起，尤其是 OpenStack Neutron，这些 CMS 只需要添加一个 plugin 来配置 OVN 即可。""",

    "Q199": """在 Kubernetes 中，你必须在鉴权（授予访问权限）之前进行身份验证（登录）。
Kubernetes 期望请求中存在 REST API 常见的属性。这意味着 Kubernetes 鉴权适用于现有的组织范围或云提供商范围的访问控制系统，除了 Kubernetes API 之外，它还可以处理其他 API。
Kubernetes 使用 API 服务器对 API 请求进行鉴权。它根据所有策略评估所有请求属性来决定允许或拒绝请求。一个 API 请求的所有部分都必须被某些策略允许才能继续，这意味着默认情况下拒绝权限。
当系统配置了多个鉴权模块时，Kubernetes 将按顺序使用每个模块。如果任何鉴权模块批准或拒绝请求，则立即返回该决定，并且不会与其他鉴权模块协商。如果所有模块对请求没有意见，则拒绝该请求。被拒绝响应返回 HTTP 状态代码 403。""",

    "Q200": """Kubernetes 仅审查以下 API 请求属性：
- 用户：身份验证期间提供的 user 字符串。
- 组：经过身份验证的用户所属的组名列表。
- 额外信息：由身份验证层提供的任意字符串键到字符串值的映射。
- API：指示请求是否针对 API 资源。
- 请求路径：各种非资源端点的路径，如 /api 或 /healthz。
- API 请求动词：API 动词 get、list、create、update、patch、watch、proxy、redirect、delete 和 deletecollection 用于资源请求。
- HTTP 请求动词：HTTP 动词 get、post、put 和 delete 用于非资源请求。
- Resource：正在访问的资源的 ID 或名称（仅限资源请求）。对于使用 get、update、patch 和 delete 动词的资源请求，你必须提供资源名称。
- 子资源：正在访问的子资源（仅限资源请求）。
- 名字空间：正在访问的对象的名称空间（仅适用于名字空间资源请求）。
- API 组：正在访问的 API 组（仅限资源请求），空字符串表示核心 API 组。

补充：动词怎么定 —— 非资源请求（/api/v1/... 或 /apis/<group>/<version>/... 之外的端点）用 HTTP 方法的小写形式作为动词，例如对 /api 或 /healthz 的 GET 请求动词为 get；资源请求的映射是 POST→create、GET/HEAD→get（单个资源）/ list（集合）、PUT→update、PATCH→patch、DELETE→delete（单个资源）/ deletecollection（集合）。""",

    "Q202": """- Node：一个专用鉴权组件，根据调度到 kubelet 上运行的 Pod 为 kubelet 授予权限。
- ABAC：基于属性的访问控制，定义了一种访问控制范型，通过使用将属性组合在一起的策略，将访问权限授予用户。策略可以使用任何类型的属性（用户属性、资源属性、对象、环境属性等）。
- RBAC：基于角色的访问控制，是一种基于企业内个人用户的角色来管理对计算机或网络资源的访问的方法。在此上下文中，权限是单个用户执行特定任务的能力，例如查看、创建或修改文件。被启用之后，RBAC 使用 rbac.authorization.k8s.io API 组来驱动鉴权决策，从而允许管理员通过 Kubernetes API 动态配置权限策略。要启用 RBAC，请使用 --authorization-mode=RBAC 启动 API 服务器。
- Webhook：WebHook 是一个 HTTP 回调，发生某些事情时调用的 HTTP POST，通过 HTTP POST 进行简单的事件通知。实现 WebHook 的 Web 应用程序会在发生某些事情时将消息发布到 URL。

补充：--authorization-mode 可选 ABAC、RBAC、Webhook、Node、AlwaysDeny（仅用于测试）、AlwaysAllow（不需要鉴权时用），可以同时选多个，模块按顺序检查，较靠前的模块优先级更高来允许或拒绝请求。""",

    "Q369": """基于 docker 提供 CNCF（云原生计算基金会）的容器运行组件。containerd 没有提供跟 docker、podman 一样构建推送管理镜像的功能，只包含其中的容器运行功能。
但 Containerd 是 Docker 的一部分，提供的 CRI 都是由 Docker 提供的。
docker 当年的实现被拆分出了几个标准化的模块，标准化的目的是模块可被其他实现替换，不由任何一个厂商控制。docker 的组成部分：docker client、dockerd、containerd、docker-shim、runc。
所以 containerd 是 docker 的基础组件之一。
containerd 被捐赠给 CNCF 社区后，社区给其添加了镜像管理模块和 CRI 模块，这样 containerd 不只可以管理容器的生命周期，还可以直接作为 K8s 的运行时使用。
在 Kubernetes 平台中，为了解决与容器运行时（例如 docker）集成的问题，早期社区推出 CRI（Container Runtime Interface，容器运行时接口），以支持更多的容器运行时，比如红帽的 CRI-O、Podman。当我们使用 docker 作为容器运行时之后，Kubernetes 计划弃用的是 kubelet 中的 dockershim，即 kubelet 实现中的组件之一，它能够与 docker engine 进行通信。
自 Kubernetes 1.20 开始逐步弃用 Docker。以前 kubelet 使用一个名为 dockershim 的模块，该模块实现了对 Docker 的 CRI 支持，后续版本将删除 dockershim。
- Dockershim 作用：把外部收到的请求转化成 Docker Daemon 能听懂的请求，让 Docker Daemon 执行创建、删除等容器操作。
- CRI：定义了容器和镜像两个接口，实现这两个接口目前主流的是 CRI-O、Containerd（目前 Kubernetes 使用的即为 Containerd）。主要作用：容器操作接口（创建、启动、停止）、镜像操作（拉取、删除）、Pod sandbox 接口。

补充启动链路：docker cli / docker daemon → docker engine → containerd → docker-shim → runc。""",
}


def main():
    data = json.load(open(BANK, "r", encoding="utf-8"))
    hit = 0
    for d in data["domains"]:
        for it in d["items"]:
            if it["id"] in ANSWERS:
                old = len(it.get("a") or "")
                it["a"] = ANSWERS[it["id"]].strip()
                print(f"{it['id']} {it['q'][:24]}  {old} -> {len(it['a'])} 字")
                hit += 1
    print("共更新", hit, "题")
    if hit != len(ANSWERS):
        raise SystemExit("有题没找到，检查 id")

    data["updatedAt"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    if not os.path.exists(BACKUP):
        shutil.copy2(BANK, BACKUP)
        print("已备份 ->", BACKUP)
    json.dump(data, open(BANK, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("已写入", BANK)


if __name__ == "__main__":
    main()
