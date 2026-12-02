import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import AclGraphAnalysis from "./AclGraphAnalysis";
import TopicDetailLayout from "./TopicDetailLayout";
import TopicDirectoryCard from "./TopicDirectoryCard";
import { SCHEDULING_PROBLEMS } from "./request-scheduling-data";
import "./request-scheduling.css";

const path = "/topics/request-scheduling";
const sections = [{ label: "导引", search: "" }, { label: "专题剖析", search: "view=analysis" }];

export function RequestSchedulingCard() {
  return <TopicDirectoryCard title="请求调度" path={path}
    description="从请求排队到每轮组批，理解连续批处理、Prefill / Decode 预算、公平性，以及优先级与 KV 压力的相互作用。"
    summary="4 个问题 · 3 篇论文 · 2 条工程 PR" detail="导引图解与可定位的来源卡片 · 姚世文"
    repositories={{ vllm: 2, "vllm-ascend": 0 }} sections={sections} />;
}

/** Token accounting only: one ordinary decode token per request, no speculative decoding. */
export function illustrativeBudget(budget: number, decodes: number, remainingPrefill: number) {
  const decodeTokens = Math.min(budget, decodes);
  const prefillTokens = Math.min(Math.max(0, budget - decodeTokens), remainingPrefill);
  return { decodeTokens, prefillTokens, unusedTokens: budget - decodeTokens - prefillTokens };
}

function SchedulingGuide() {
  const [chunked, setChunked] = useState(true);
  const [budget, setBudget] = useState(8);
  const allocation = illustrativeBudget(budget, 3, 12);
  return <div className="sched-guide">
    <section className="sched-intro">
      <p className="sched-kicker">REQUEST SCHEDULING · 阅读导引</p>
      <h2>每一轮，让谁执行、执行多少？</h2>
      <p>请求调度把等待中的请求变成可执行的模型批次。它要同时考虑到达顺序、服务目标、token 预算与 KV 缓存容量；请求多，并不意味着这一轮可以全部运行。</p>
      <p>本专题聚焦<strong>单个模型实例内</strong>的准入、组批与运行队列。跨实例路由、P/D 分离、KV 驱逐算法和算子内核分别属于相邻专题；这里只讨论它们给调度带来的约束。</p>
      <nav className="sched-reading" aria-label="请求调度阅读路径">
        {SCHEDULING_PROBLEMS.map(p => <Link key={p.id} to={`${path}?view=analysis&problem=${p.id}`}>{String(p.index).padStart(2, "0")} · {p.shortTitle} ↗</Link>)}
      </nav>
    </section>

    <section aria-labelledby="sched-flow-title">
      <h2 id="sched-flow-title">01 · 调度器处于推理流程的什么位置</h2>
      <figure className="sched-figure">
        <ol className="sched-flow">
          <li><strong>请求到达</strong><span>输入长度、优先级、租户与取消状态</span></li>
          <li><strong>等待与准入</strong><span>选择请求，检查 token 与 KV 预算</span></li>
          <li><strong>本轮模型执行</strong><span>Prefill 块 + 运行中的 Decode</span></li>
          <li><strong>更新状态</strong><span>输出 token；完成则释放，否则下轮再调度</span></li>
        </ol>
        <figcaption>流程概念图：第 4 步返回第 2 步，形成迭代循环。KV 不足时可能推迟准入或触发抢占；被取消／完成的请求应退出运行队列。依据 Orca §4 和所列 vLLM 调度器补丁整理。</figcaption>
      </figure>
      <dl className="sched-terms">
        <div><dt>Prefill</dt><dd>处理输入、建立 KV 状态并产生首 token。长输入可分多轮处理。</dd></div>
        <div><dt>Decode</dt><dd>基于已有状态继续生成。这里以普通自回归每请求每轮一个 token 为例。</dd></div>
        <div><dt>Token 预算</dt><dd>限制本轮安排的 token 总数；不等同于最大请求数、上下文长度或 KV 容量。</dd></div>
        <div><dt>抢占与恢复</dt><dd>暂停请求以释放资源；恢复可能付出重算或传输代价，取决于引擎版本。</dd></div>
      </dl>
    </section>

    <section aria-labelledby="sched-batching-title">
      <h2 id="sched-batching-title">02 · 批次在迭代边界更新</h2>
      <figure className="sched-figure">
        <div className="sched-batch-grid">
          <div><h3>固定批次</h3><ol><li>轮 1：A、B</li><li>轮 2：A、空位（B 完成）</li><li>轮 3：A、空位；C 等待</li><li>整批完成后：C 加入</li></ol></div>
          <div><h3>连续批处理</h3><ol><li>轮 1：A、B</li><li>轮 2：A、C（B 已退出）</li><li>轮 3：A、C</li><li>下一轮继续按资源准入</li></ol></div>
        </div>
        <figcaption>教学示意：B 在轮 1 后完成，C 在轮 2 前到达，假设容量允许 C 加入。这里只表示批次成员变化，未计入 C 的 Prefill 耗时，不能据此计算加速比。方法参照 Orca §4。</figcaption>
      </figure>
    </section>

    <section aria-labelledby="sched-budget-title">
      <h2 id="sched-budget-title">03 · 同样有三个 Decode，长输入怎样进入本轮</h2>
      <p>已有 A、B、C 三个 Decode，新请求 D 尚有 12 个输入 token 未处理。切换组批方式，观察它是否能在预算内参与。</p>
      <div className="sched-controls" role="group" aria-label="组批方式">
        <button type="button" aria-pressed={chunked} onClick={() => setChunked(true)}>分块 Prefill</button>
        <button type="button" aria-pressed={!chunked} onClick={() => setChunked(false)}>整段 Prefill（对照）</button>
        <label>本轮 token 预算 <output htmlFor="sched-budget">{budget}</output><input id="sched-budget" aria-label="本轮 token 预算" type="range" min="4" max="16" step="1" value={budget} onChange={e => setBudget(Number(e.target.value))} /></label>
      </div>
      <figure className="sched-figure" aria-label="本轮 token 分配">
        <div className="sched-tokens" aria-hidden="true">
          {Array.from({ length: 3 }, (_, i) => <span className="sched-token-decode" key={`d${i}`}>{["A", "B", "C"][i]}</span>)}
          {Array.from({ length: chunked ? allocation.prefillTokens : budget >= 15 ? 12 : 0 }, (_, i) => <span className="sched-token-prefill" key={`p${i}`}>D</span>)}
        </div>
        <p aria-live="polite">Decode：3 token；Prefill：{chunked ? allocation.prefillTokens : budget >= 15 ? 12 : 0} token；未使用：{chunked ? allocation.unusedTokens : budget >= 15 ? budget - 15 : budget - 3} token。</p>
        <figcaption>{chunked ? `分块允许 D 使用剩余预算，本轮后还有 ${12 - allocation.prefillTokens} 个输入 token，后续轮次继续处理。` : budget >= 15 ? "预算容纳全部 12 个输入 token，D 可以整段进入；这一轮的实际耗时仍需测量。" : "预算不足以容纳 D 的完整输入，保留 Decode，并将 D 推迟。该对照不代表所有禁用分块的引擎策略。"} 这是普通解码的 token 记账示例，忽略 KV 限制、多模态、推测 token 与执行耗时；不是性能模拟器。依据 Sarathi-Serve Algorithm 3 整理。</figcaption>
      </figure>
    </section>

    <section aria-labelledby="sched-measure-title">
      <h2 id="sched-measure-title">04 · 怎样评价一次调度改进</h2>
      <div className="sched-table-wrap"><table><caption>同时观察延迟、吞吐与资源代价</caption><thead><tr><th>指标</th><th>它回答什么</th><th>比较时固定什么</th></tr></thead><tbody>
        <tr><th>TTFT</th><td>从发起请求到首 token 有多慢，含排队与 Prefill。</td><td>到达时刻、输入长度、缓存冷热、流式协议</td></tr>
        <tr><th>ITL / TPOT</th><td>生成中 token 间隔／平均逐 token 耗时；二者统计口径要注明。</td><td>输出长度、上下文、批大小、百分位口径</td></tr>
        <tr><th>吞吐与 SLO goodput</th><td>每秒完成多少工作，其中多少请求同时满足指定的 TTFT / ITL 目标。</td><td>请求分布、SLO 阈值、模型与 GPU / NPU</td></tr>
        <tr><th>服务公平与抢占</th><td>各租户获得多少服务，谁因资源压力重算或饥饿。</td><td>租户权重、成本函数、KV 容量和引擎版本</td></tr>
      </tbody></table></div>
      <p>建议验证：固定模型、硬件、软件提交、并行度和采样配置，先测短输入，再混入长输入与突发流量；最后引入 KV 压力。报告原始分布、失败／取消请求和成本，避免只比较平均延迟。此处是实验计划，本专题没有 GPU / NPU 实测结果。</p>
    </section>

    <section className="sched-sources" aria-labelledby="sched-sources-title">
      <h2 id="sched-sources-title">来源与阅读边界</h2>
      <p>整理：姚世文 · 核查日期：2026-12-02。论文卡片基于原始全文的方法、实验与边界章节核读；中文证据均为明确标注的归纳。PR 状态与补丁已核查，作者测试和本项目页面测试分开记录。</p>
      <ul>
        <li><a href="https://www.usenix.org/system/files/osdi22-yu.pdf" target="_blank" rel="noopener noreferrer">Orca · 原始论文 §4、§6</a></li>
        <li><a href="https://www.usenix.org/system/files/osdi24-agrawal.pdf" target="_blank" rel="noopener noreferrer">Sarathi-Serve · §4–5</a></li>
        <li><a href="https://arxiv.org/html/2401.00588v2" target="_blank" rel="noopener noreferrer">VTC · 固定 v2 全文 §3–5、附录 C</a></li>
        <li><a href="https://docs.vllm.ai/en/stable/configuration/optimization/" target="_blank" rel="noopener noreferrer">vLLM V1 · 官方调优文档（滚动版本）</a></li>
      </ul>
      <Link to={`${path}?view=analysis`}>进入专题剖析，查看问题、论文与 PR 完整证据 →</Link>
    </section>
  </div>;
}

export default function RequestSchedulingTopic() {
  const [query] = useSearchParams();
  const analysis = ["analysis", "evidence", "report"].includes(query.get("view") ?? "") || query.has("problem") || query.has("card");
  return <TopicDetailLayout title="请求调度" subtitle="单实例内的准入、连续批处理与服务目标 · 姚世文"
    sections={sections.map(s => ({ label: s.label, to: { pathname: path, search: s.search }, current: (s.search ? analysis : !analysis) ? "page" : undefined }))}>
    {analysis ? <AclGraphAnalysis key={query.get("q") ?? ""} initialKeyword={query.get("q") ?? ""} problems={SCHEDULING_PROBLEMS} heading="围绕每轮调度决策，连接问题、方法和工程证据" progressLabel="现有工作与进展" /> : <SchedulingGuide />}
  </TopicDetailLayout>;
}
