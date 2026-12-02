import { validateAclGraphProblems, type AclGraphProblem } from "./aclgraph-analysis";

// Source checks: 2026-12-02. Chinese evidence excerpts below are labelled paraphrases.
// PR states are a snapshot; paper evaluations are not local reproductions.
export const SCHEDULING_PROBLEMS: readonly AclGraphProblem[] = [
  {
    id: "iteration-batching", index: 1, slug: "iteration-batching", shortTitle: "连续批处理", priorityBadge: "调度粒度",
    title: "长短输出混跑时，为什么不能等整批结束再接收新请求？",
    gap: {
      background: "在线生成中，请求持续到达，输出长度事先未知。若批次成员直到整批完成才变化，已完成请求留下空位，后来请求仍需排队；批中长请求拉长等待时间。这里要决定的是每次模型迭代让哪些请求执行，而非更改生成算法。",
      existingLimitations: "现有工作与进展：Orca 将调度粒度缩小到一次迭代，完成即退出、新请求可加入，并通过 selective batching 适配不同长度。它解决批次成员固定的问题；到达顺序准入和容量预留仍不等于租户公平，也没有自动消除长 Prefill 对 Decode 的影响。证据：本问题 Orca 卡片 §4、§6。",
      researchOpportunity: "综合分析与待验证方向：在同一模型、显存预算和到达轨迹下，比较固定批次与迭代级批次的排队时间、利用率及 p99 TTFT；再改变输出长度分布，区分批次填充收益和调度开销。连续批处理本身已有解决方案，不将其描述为尚未解决的缺口。",
      keyTakeaway: "连续批处理改变批次成员更新的时机；排队顺序、每轮 token 预算和 KV 容量是另外的决策。",
    },
    papers: [{
      id: "sched-orca", kind: "paper", paperId: "usenix:osdi22:orca",
      title: "Orca: A Distributed Serving System for Transformer-Based Generative Models",
      url: "https://www.usenix.org/conference/osdi22/presentation/yu",
      authors: ["Gyeong-In Yu", "Joo Seong Jeong", "Geon-Woo Kim", "Soojeong Kim", "Byung-Gon Chun"],
      venueOrYear: "OSDI 2022 · pp. 521–538", venueName: "OSDI 2022", venueTier: "top_venue", publicationStatus: "accepted", readDepth: "fulltext",
      summaryLine: "以一次迭代为调度单位，让结束与新到请求在批次边界退出或加入，减少固定批次的等待和空位。",
      problem: { scenario: "持续到达、输出长短不一的 Transformer 生成请求。", existingGap: "请求级固定批次无法随单个请求完成而及时更新。", impact: "新请求等待整批，短请求完成与设备利用率受到长请求牵制。" },
      method: { keyIdea: "每轮选择请求并执行一次模型迭代；不同算子选择适合的批处理方式。", designPoints: [
        { title: "迭代级调度", challengeAddressed: "批次生命周期被最长请求固定。", mechanism: "调度器在迭代边界重新选择请求，结束请求移出池，新请求按准入条件参与下一轮。" },
        { title: "Selective batching 与容量检查", challengeAddressed: "变长状态和后续 KV 增长限制组批。", mechanism: "对可批处理的算子组织联合执行；Algorithm 1 按到达时间选择，并在初次执行时预留 KV slots，避免仅按请求数准入。" },
      ] },
      effectsAndLimits: { performanceSummary: "原文实验显示迭代级调度能够改善固定批次服务的延迟与吞吐；结果还包含内核、并行和执行系统设计的贡献，不能全部归因于排队策略。", experimentalConditions: "§6 使用 Azure A100 40GB GPU 节点和不同规模 GPT 模型，与当时 FasterTransformer 等系统比较；详见原文实验配置和负载。", limitations: "历史系统及基线；不外推到当前 vLLM。输出长度未知、容量预留及 Prefill 干扰仍需独立处理。", engineeringApplicability: "可作为 vLLM 等迭代级调度的概念参照；本文不是 vLLM 或 Ascend 的合入记录，设备内核与容量策略须按实际版本核验。" },
      evidenceRefs: [{ refId: "ORCA-4-6", section: "原始全文 §4（含 Algorithm 1）、§6；核读 2026-12-02", sourceUrl: "https://www.usenix.org/system/files/osdi22-yu.pdf", quoteExcerpt: "中文摘要（非逐字引文）：一次调度只执行一次模型迭代；Select 按到达时间和批次上限选请求，首次执行时检查并预留 KV slots。实验同时评估整体服务系统。", metrics: ["未在本项目复现实验；未把论文历史基线作为当前引擎性能结论。"] }],
    }], prs: [],
  },
  {
    id: "prefill-decode-budget", index: 2, slug: "prefill-decode-budget", shortTitle: "长短请求混跑", priorityBadge: "每轮预算",
    title: "长输入到来时，如何接入 Prefill 又避免已在生成的请求长时间停顿？",
    gap: {
      background: "同一模型实例同时服务文档长输入和交互式生成。完整 Prefill 的一次执行可能很长，运行中的 Decode 虽然进入了混合批次，仍要等这一轮完成才能返回下一个 token；过度偏向 Decode 又会增加新请求的首 token 等待。",
      existingLimitations: "现有工作与进展：Sarathi-Serve 把 Prefill 分块，以 token 预算限制迭代规模，优先容纳运行中的 Decode，再用余量安排 Prefill。分块降低停顿，但小块增加调度、内核启动与历史 KV 读取开销。vLLM V1 官方调优文档也说明了 Decode 优先与预算分块策略，具体默认值随版本变化。证据：Sarathi 卡片 §4–5、导引中的 vLLM 文档。",
      researchOpportunity: "待验证方向：固定模型与硬件，对不同输入长度、并发和 token 预算做二维扫描；同时记录 p95/p99 TTFT、ITL 与满足 SLO 的完成请求速率。只有测得固定预算在负载切换中不足，再评估自适应预算；不能凭直觉宣称越小越快。",
      keyTakeaway: "token 数不是耗时的精确等价物；预算应由模型、硬件、上下文与延迟目标共同校准。",
    },
    papers: [{
      id: "sched-sarathi", kind: "paper", paperId: "usenix:osdi24:sarathi-serve",
      title: "Taming Throughput-Latency Tradeoff in LLM Inference with Sarathi-Serve",
      url: "https://www.usenix.org/conference/osdi24/presentation/agrawal",
      authors: ["Amey Agrawal", "Nitin Kedia", "Ashish Panwar", "Jayashree Mohan", "Nipun Kwatra", "Bhargav Gulavani", "Alexey Tumanov", "Ramachandran Ramjee"],
      venueOrYear: "OSDI 2024 · pp. 117–134", venueName: "OSDI 2024", venueTier: "top_venue", publicationStatus: "accepted", readDepth: "fulltext",
      summaryLine: "用分块 Prefill 与受预算约束的混合批次缓和长输入对 Decode 的干扰，明确吞吐和逐 token 延迟的权衡。",
      problem: { scenario: "长 Prefill 与运行中的 Decode 共用模型实例。", existingGap: "将完整 Prefill 插入迭代会放大该轮耗时，仅提高批大小不能同时保证交互延迟。", impact: "生成停顿、尾部 token 间隔增大；只保护 Decode 又会延长新请求等待。" },
      method: { keyIdea: "将长输入分成多轮处理，使用与延迟目标匹配的 token 预算构造混合批次。", designPoints: [
        { title: "Chunked prefill", challengeAddressed: "单轮长输入占用时间过长。", mechanism: "分块处理因果注意力的输入，保留前序块的 KV；不是截断输入，也不丢弃上下文。" },
        { title: "Stall-free batching", challengeAddressed: "吞吐和运行中 Decode 的延迟互相牵制。", mechanism: "Algorithm 3 先计入 Decode，再容纳未完成 Prefill 和新请求；用剩余预算限制块大小。预算由 profiling 和部署条件决定。" },
      ] },
      effectsAndLimits: { performanceSummary: "原文在尾延迟约束下提高可服务负载；其 stall-free 指不因插入完整 Prefill 而暂停 Decode，并不意味着混合迭代与纯 Decode 等时。", experimentalConditions: "§5、Table 1–2 覆盖 Mistral-7B/A100、Yi-34B/TP2、LLaMA2-70B 与 Falcon-180B，以及 ShareGPT 和 arXiv summarization 轨迹；不同配置的结果应分别阅读。", limitations: "小块会增加历史 KV 读取和固定执行开销。论文的旧版 vLLM 对比不能代表今天启用 chunked prefill 的 vLLM；本专题未复现硬件性能。", engineeringApplicability: "vLLM V1 官方文档存在相似的 Decode 优先和预算分块机制；这是方法层对照，不据此断言当前代码由该论文或某个 PR 直接实现。Ascend 的块大小与图模式需单独测量。" },
      evidenceRefs: [{ refId: "SARATHI-4-5", section: "原始全文 §4.1–4.3、Algorithm 3、§5.4；核读 2026-12-02", sourceUrl: "https://www.usenix.org/system/files/osdi24-agrawal.pdf", quoteExcerpt: "中文摘要（非逐字引文）：先安排运行中的 Decode，用剩余预算放入 Prefill 块；较小预算改善逐 token 延迟，但会增加分块开销，预算选择依赖部署与 SLO。", metrics: ["评价口径是延迟约束下的 serving capacity；不把不同模型与并行配置的倍数混用。"] },
        { refId: "VLLM-BUDGET", section: "官方 Optimization and Tuning → Chunked Prefill（滚动文档，核查 2026-12-02）", sourceUrl: "https://docs.vllm.ai/en/stable/configuration/optimization/#chunked-prefill", quoteExcerpt: "中文摘要（非逐字引文）：V1 在可用时启用分块，优先 Decode，并在 max_num_batched_tokens 的余量内安排 Prefill。调参同时影响 ITL、TTFT 与吞吐。", metrics: ["部署时另存实际 vLLM 版本与启动参数；不将滚动文档默认值冻结为永久规则。"] }],
    }], prs: [],
  },
  {
    id: "tenant-fairness", index: 3, slug: "tenant-fairness", shortTitle: "多用户公平性", priorityBadge: "共享目标",
    title: "请求数相同但输入输出长度不同，怎样判断多个用户获得的服务是否公平？",
    gap: {
      background: "多个租户共用连续批处理引擎，输入长度、输出长度和请求速率不同。FCFS 保证到达顺序，却可能让高频租户占据队列；按每分钟请求数限流又忽略单次工作的差异，并可能在空闲时限制利用率。",
      existingLimitations: "现有工作与进展：VTC 对输入和输出的服务成本分别计量，为每个租户更新虚拟计数器，优先服务累计服务较少者；重新进入活跃队列时抬升计数器，避免累积无限闲置信用。其公平性结论依赖成本函数、批次容量与论文假设，不代表每个请求延迟相等。证据：VTC 卡片 §3–5、附录 C。",
      researchOpportunity: "综合分析与待验证方向：先明确按 token、设备时间还是业务权重分配资源，再在突发流量和不同上下文下核对成本模型误差。论文已讨论加权与 profiling 成本；这些方向已有先例。跨实例计数同步可以作为后续评估项，尚无本专题实验证据。",
      keyTakeaway: "公平性需要先定义服务成本与租户边界；优先级、平均延迟和公平共享不能互相替代。",
    },
    papers: [{
      id: "sched-vtc", kind: "paper", paperId: "arxiv:2401.00588v2", arxivId: "2401.00588v2",
      title: "Fairness in Serving Large Language Models", url: "https://arxiv.org/html/2401.00588v2",
      authors: ["Ying Sheng", "Shiyi Cao", "Dacheng Li", "Banghua Zhu", "Zhuohan Li", "Danyang Zhuo", "Joseph E. Gonzalez", "Ion Stoica"],
      venueOrYear: "arXiv:2401.00588v2 · 2024-06-05（按此版本解读）", venueName: "arXiv", venueTier: "preprint", publicationStatus: "preprint", readDepth: "fulltext",
      summaryLine: "用输入／输出 token 的加权成本跟踪租户已获服务，以虚拟计数器调度并处理租户间歇到达。",
      problem: { scenario: "共享服务中的租户流量与请求长度高度异质。", existingGap: "RPM 忽略工作量差异；FCFS 不隔离高频租户；普通最小计数策略可能积累闲置信用。", impact: "轻负载租户被挤压，或空闲容量无法被有效使用。" },
      method: { keyIdea: "VTC 按已获得服务而非简单请求数量选择下一位租户，执行过程中动态计费。", designPoints: [
        { title: "虚拟服务计数器", challengeAddressed: "输出长度未知，事先难以精确计算任务成本。", mechanism: "输入准入时计入输入成本，每个 Decode 步骤计入输出成本；按最小计数租户选择其最早请求。" },
        { title: "Counter lift", challengeAddressed: "低负载阶段形成的低计数可能被当成无限信用。", mechanism: "租户重新进入等待队列时参考活跃计数抬升基线，结合持续排队状态定义公平性。" },
      ] },
      effectsAndLimits: { performanceSummary: "原文通过服务差异与首 token 延迟评价隔离和工作保持性；形式化界限是在论文模型下的服务差异界，不是任意硬件上的延迟保证。", experimentalConditions: "v2 §5：Llama-2-7B/A10G 24GB、合成与 LMSYS 轨迹；消融用 Llama-2-13B/A100 80GB；实验输入／输出成本权重分别为 1、2。", limitations: "线性 token 成本不等于精确设备时间；内存准入、非抢占批次和跨实例部署会影响适用范围。不能直接认定等价于当前 vLLM 的内置 priority policy。", engineeringApplicability: "论文原型与调度思想；未核实为 vLLM 主线或 Ascend 原生功能。生产集成需要可信租户身份、成本计量及版本化验证。" },
      evidenceRefs: [{ refId: "VTC-3-5", section: "v2 全文 §3–5、Algorithm 2、附录 C；核读 2026-12-02", sourceUrl: "https://arxiv.org/html/2401.00588v2", quoteExcerpt: "中文摘要（非逐字引文）：VTC 依据输入、输出的加权 token 成本更新计数器；新活跃租户执行 counter lift；实验使用服务差异与 TTFT，讨论跨系统集成的限制。", metrics: ["权重 1:2 属于该组实验设置，不作为跨设备通用成本比例。", "本专题未复现公平性轨迹或理论证明。"] }],
    }], prs: [],
  },
  {
    id: "priority-and-kv", index: 4, slug: "priority-and-kv", shortTitle: "优先级与显存压力", priorityBadge: "工程正确性",
    title: "设置了优先级，为什么请求仍可能在入口转换或 KV 抢占后失去应有的调度机会？",
    gap: {
      background: "在线接口、Beam Search 派生请求与引擎调度器组成完整链路。若入口未转发 priority，或低优先级请求在运行队列中自抢占后提前终止调度循环，高优先级请求即便有剩余 token 预算也可能得不到本轮执行。",
      existingLimitations: "现有工作与进展：vLLM #62253 补齐在线／离线 Beam Search 的优先级传递；#61976 在 priority 模式自抢占后继续扫描后续运行请求。两项都已合入，修复的是具体正确性问题；PR 的 CPU／模拟引擎验证不证明 GPU 端到端尾延迟一定降低，也不自动提供公平性或无饥饿保证。",
      researchOpportunity: "已有修复，不虚构新增缺口。后续验证可组合在线／离线入口、header/body、Beam 扩展、KV 压力与取消事件，检查元数据保持和有预算时的前进性；若无复现异常，应记录为已有解决情况。长期低优先级饥饿需单独定义并测试。",
      keyTakeaway: "策略名称不足以证明实际行为；要同时检查入口传参、运行队列顺序、预算和资源释放时机。",
    }, papers: [],
    prs: [{
      id: "sched-vllm-62253", kind: "pr", prId: "github:vllm-project/vllm#62253", repository: "vllm-project/vllm", number: 62253,
      title: "[Bugfix][Frontend] Preserve scheduling priority for online and offline beam search", displayTitle: "在线与离线 Beam Search 保留请求调度优先级",
      url: "https://github.com/vllm-project/vllm/pull/62253", state: "merged", mergedAt: "2026-10-19T12:16:13Z", vllmStatus: "merged_core", ascendApplicability: "unverified",
      ascendEvidence: "已核查 vLLM 前端补丁；未验证 vLLM Ascend 依赖版本是否包含合并提交，也未进行 NPU 推理。", hardwareDependency: "前端元数据传递；CPU 模拟引擎验证",
      summaryLine: "将 body/header 解析后的 priority 传给每次 Beam 扩展，并为离线接口保留逐 prompt 优先级。",
      problem: "普通采样会解析有效优先级，但在线 Beam 分支跳过该步骤，扩展调用退回引擎默认 priority=0；离线 Beam 接口也缺少对应传参。",
      optimization: "在线 completions/chat 分支调用 _get_priority，经 beam_search 传给每次 generate；离线复用 _priority_to_seq，在 prompt 和活动 Beam 筛选中保持同一优先级。没有修改模型打分或 Beam 选择算法。",
      effectsAndLimits: { resultSummary: "作者报告组合在线／离线及相邻测试 129 passed，ASGI 模拟复现 16/16 正确；这证明参数传播路径，不是调度性能基准。", experimentalConditions: "PR Validation：CPU、缓存 GPT2 tokenizer、确定性假引擎；阅读 head b65a754dca7be282941b7acedf3d3ead810276be，合并提交 283d48f4ebb404b00e76264ad8f759d7e9a05dfd；状态核查 2026-12-02。", limitations: "未做 GPU 推理、真实 dispatch benchmark 或模型质量评价；网站开发环境未复跑 vLLM 测试。" },
      evidenceRefs: [{ refId: "PR62253", section: "PR Overview / Validation / Details 与 Files changed；核查 2026-12-02", sourceUrl: "https://github.com/vllm-project/vllm/pull/62253/files", quoteExcerpt: "中文摘要（非逐字引文）：有效优先级被转发到每次 Beam 扩展，默认零值和 header 覆盖规则保持；离线逐 prompt 优先级跟随活动 Beam 筛选。验证范围为元数据传播。", metrics: ["129 passed 为原作者报告，非本专题本地运行。", "合入状态不代表网站读者的已安装版本一定包含该修复。"] }],
    }, {
      id: "sched-vllm-61976", kind: "pr", prId: "github:vllm-project/vllm#61976", repository: "vllm-project/vllm", number: 61976,
      title: "[Bugfix][Core] Keep scheduling running requests after a priority self-preemption", displayTitle: "低优先级请求自抢占后继续调度后续运行请求",
      url: "https://github.com/vllm-project/vllm/pull/61976", state: "merged", mergedAt: "2026-10-25T16:31:09Z", vllmStatus: "merged_core", ascendApplicability: "unverified",
      ascendEvidence: "补丁位于 vLLM V1 核心调度器；未验证 Ascend 依赖提交、实际 Scheduler 类或 NPU 运行结果。", hardwareDependency: "V1 priority 策略与 KV 块分配；CPU 路径检查",
      summaryLine: "当 KV 不足使当前低优先级请求抢占自身时，继续扫描队列，避免有预算的后续高优先级请求被整轮跳过。",
      problem: "running 按准入顺序而非优先级排列。当前请求成为最低优先级 victim 并被移除后，原来的 break 提前退出循环，使后面的请求在预算尚余时也得不到 token。",
      optimization: "在 new_blocks is None 分支判断 PRIORITY 且当前请求已 PREEMPTED，使用 continue。victim 已从列表删除，原 req_index 指向后续请求；其他分配失败仍结束循环，不把 FCFS 路径一并改写。",
      effectsAndLimits: { resultSummary: "作者报告 CPU stall check 的 hybrid 布局从 40 个 seed 中 1 个停顿变为 0 个；full-attention 两边均为 0。完整 core 测试两边均存在 68 项环境失败，不能称为全量通过。", experimentalConditions: "原文 Test Plan / Test Result：低预算、priority/FCFS、混合布局；补丁 head 8fc06f2473ceca66945a3fc236484b238d8bb8c1，合并提交 ceb01b6ddf6e19510ba138f810d38dd70e665f52；核查 2026-12-02。", limitations: "补丁页仅显示 scheduler.py 的条件继续分支；原作者描述的新回归测试不能等同于当前 PR 已包含该测试文件。CPU 随机检查不证明 GPU 吞吐提升或所有抢占路径无饥饿。" },
      evidenceRefs: [{ refId: "PR61976", section: "PR Purpose / Test Result 与 scheduler.py 补丁；核查 2026-12-02", sourceUrl: "https://github.com/vllm-project/vllm/pull/61976/files", quoteExcerpt: "中文摘要（非逐字引文）：仅在 priority 自抢占后继续循环；其他资源分配失败保留 break。作者报告相同环境失败集合，没有将完整 core 测试宣称为全绿。", metrics: ["hybrid stall check：main 1/40，补丁 0/40（作者 CPU 结果）。", "来源报告与本专题验证分别记录；未在本机复跑。"] }],
    }],
  },
];

const errors = validateAclGraphProblems(SCHEDULING_PROBLEMS);
if (errors.length) throw new Error(`Invalid request scheduling data:\n${errors.join("\n")}`);
