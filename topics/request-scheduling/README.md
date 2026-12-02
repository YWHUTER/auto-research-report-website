# 请求调度专题

负责人：姚世文。入口：`/#/topics/request-scheduling`，专题剖析：`?view=analysis`。

首版覆盖单模型实例的连续批处理、Prefill/Decode 预算、多租户公平性、优先级传递与 KV 压力下的前进性。页面复用 ACL Graph 的摘要卡片、详情、问题导航、筛选、检索与键盘交互。导引新增流程图、批次更新对照及 token 预算示例，后者只做记账，不预测真实耗时。

## 内容与证据

- 4 个问题，3 篇论文，2 条 vLLM 工程 PR；不设固定材料配额。
- 原始论文：Orca（OSDI 2022）、Sarathi-Serve（OSDI 2024）、Fairness in Serving Large Language Models（arXiv:2401.00588v2，按此固定版本标注发表信息）。核读原始全文的方法、实验配置与限制章节。
- vLLM #62253、#61976：2026-12-02 核查元数据、描述和代码补丁，记录合并时间、head 与 merge SHA。#61976 的补丁只包含 scheduler.py；其描述提到的回归测试不宣称已经出现在该 PR 的测试文件中。
- 每张卡片按研究问题、优化方法、效果与边界组织，附原始链接、具体章节或代码位置、明确标注的中文摘要与实验条件。来源结果、综合分析、待验证方向分开写。
- 未进行 GPU/NPU 性能复现。原作者测试数字不属于本项目本地检查；未将通用主线修改描述为已经通过 Ascend 验证。
- “七问法”在收到的指南中未给出完整定义，已明确场景、触发条件、现有行为、影响和约束；需负责人提供准确口径后再对照，不能宣称完全符合未知定义。

## 维护与定位

内容位于 `src/pages/request-scheduling-data.ts`，遵循现有 `AclGraphProblem` 数据结构并运行其校验器。导引与目录卡片位于 `RequestSchedulingTopic.tsx`。

稳定链接示例：

- `/#/topics/request-scheduling?view=analysis&problem=prefill-decode-budget`
- `/#/topics/request-scheduling?view=analysis&problem=priority-and-kv&card=sched-vllm-61976`
- 社区语料入口：`?view=evidence&q=github%3Avllm-project%2Fvllm%2362253`

`public/word-reports/topics.json` 登记专题与两条真实 PR 身份，现有 `topic_index` 适配器即可纳入社区语料，无需修改语料白名单或伪造日报。这里的 `day`/coverage 是专题人工核查日，`version` 为源 PR head SHA，不是日报日期或版本。后续调整 PR 时同步维护索引与卡片，避免统计漂移。

## 验证

```text
npm test
npm run build
npm run build:community-corpus
git diff --check
```

新增测试覆盖索引身份一致性、预算交互、可书签详情与 Escape 关闭、语料入口检索、类型筛选及空状态恢复。浏览器另核查桌面与手机页面、详情键盘交互及布局，具体结果记录于提交 PR。
