// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import TopicPages, { type TopicIndex } from "./TopicPages";
import index from "../../public/word-reports/topics.json";
import { SCHEDULING_PROBLEMS } from "./request-scheduling-data";
import { validateAclGraphProblems } from "./aclgraph-analysis";

afterEach(cleanup);
beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });
function open(search = "") {
  return render(<MemoryRouter initialEntries={[`/topics/request-scheduling${search}`]}>
    <Routes><Route path="/topics/:topicId" element={<TopicPages index={index as unknown as TopicIndex} />} /></Routes>
  </MemoryRouter>);
}

describe("request scheduling topic", () => {
  it("validates source cards and keeps index identities in agreement with rendered PR material", () => {
    expect(validateAclGraphProblems(SCHEDULING_PROBLEMS)).toEqual([]);
    const cards = SCHEDULING_PROBLEMS.flatMap(p => p.prs);
    const topic = index.topics.find(t => t.id === "request-scheduling")!;
    expect(topic.entries.map(e => e.workId).sort()).toEqual(cards.map(c => c.prId).sort());
    expect(topic.counts.total).toBe(cards.length);
  });

  it("distinguishes an illustrative token budget from runtime and defers an oversized full prefill", () => {
    open();
    expect(screen.getByText(/不是性能模拟器/)).toBeTruthy();
    expect(screen.getByText(/Decode：3 token；Prefill：5 token；未使用：0 token/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "整段 Prefill（对照）" }));
    expect(screen.getByText(/Decode：3 token；Prefill：0 token；未使用：5 token/)).toBeTruthy();
    fireEvent.change(screen.getByRole("slider", { name: "本轮 token 预算" }), { target: { value: "16" } });
    expect(screen.getByText(/Decode：3 token；Prefill：12 token；未使用：1 token/)).toBeTruthy();
  });

  it("opens a bookmarked PR detail with original conditions and closes with Escape", () => {
    open("?view=analysis&problem=priority-and-kv&card=sched-vllm-61976");
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText(/68 项环境失败/)).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("heading", { name: /设置了优先级/ })).toBeTruthy();
  });

  it("supports corpus entry links, type filters and reset after empty search", () => {
    open("?view=evidence&q=github%3Avllm-project%2Fvllm%2362253");
    expect(screen.getAllByRole("button", { name: /点击打开完整分析/ })).toHaveLength(1);
    const search = screen.getByRole("searchbox", { name: "筛选论文或 PR 卡片" });
    fireEvent.change(search, { target: { value: "does-not-exist" } });
    expect(screen.getByText("当前筛选条件下没有匹配的论文或 PR 卡片")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重置筛选" }));
    fireEvent.click(screen.getByRole("button", { name: "仅看论文 (3)" }));
    expect(screen.getAllByRole("button", { name: /点击打开完整分析/ })).toHaveLength(3);
  });
});
