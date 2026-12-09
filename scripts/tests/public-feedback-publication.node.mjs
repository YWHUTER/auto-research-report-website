// Run explicitly with the same Chromium installation used by the snapshot publisher.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { isPinnedPublicRoute, preservedPublicVersion, previousPublicIndex, sha256 } from "../public-feedback-release.mjs";

const exec = promisify(execFile);
const root = fileURLToPath(new URL("../../", import.meta.url));
const route = "/topics/feedback-acceptance";
const historyPath = "/topics/pinned-acceptance";
const oldVersion = "a".repeat(64), newVersion = "b".repeat(64);
const pinnedRoute = `${historyPath}?view=report&version=${oldVersion}`;
const editionRoute = `${pinnedRoute}&edition=2026-11-18`;
const newPinnedRoute = `${historyPath}?view=report&version=${newVersion}`;
const historyCss = ".history-figure { display:block; width:120px; height:80px; fill:rgb(180, 20, 30); }";
function historyFixture() {
  const content = { text: "固定版本中的首段。", second: "固定版本中的第二段。", context: "固定图形上下文", shape: "square", graphic: true, reversed: false };
  return { links: [historyPath, pinnedRoute, editionRoute], current: { ...content, text: "当前页首版。" },
    versions: { [oldVersion]: content, [newVersion]: { ...content, text: "新固定版本的正文。" } } };
}
const shell = `
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter, Route, Routes, useSearchParams } from "react-router-dom";
import TopicPages from "./pages/TopicPages";
import { PageContentFeedback, PinnedPublicPage } from "./pages/PageContentFeedback";
import "./base.css";
import history from "./publication-history-fixture.json";
import "./publication-history-fixture.css";
function Topics() {
  const [index, setIndex] = useState();
  useEffect(() => { fetch("/word-reports/topics.json").then(r => r.json()).then(setIndex); }, []);
  return <TopicPages index={index}/>;
}
function HistoricalReader() {
  const [params, setParams] = useSearchParams();
  const content = history.versions[params.get("version")] ?? history.current;
  useEffect(() => { if (content.redirect) setParams({}, { replace: true }); }, [content, setParams]);
  const paragraphs = [content.text, content.second];
  if (content.reversed) paragraphs.reverse();
  return <article><h1>固定报告{params.has("edition") ? " · 独立旧版" : ""}</h1>
    <h2>{content.context}</h2>{paragraphs.map((text, i) => <p key={i}>{text}</p>)}
    {content.graphic && <svg className="history-figure" role="img" aria-label="固定版本图形" viewBox="0 0 120 80">
      <rect x="0" y="0" width={content.shape === "square" ? 120 : 60} height="80"/>
    </svg>}
  </article>;
}
function Landing() {
  return <><h1>公开阅读</h1><nav>{history.links.map(path => <a key={path} href={"#" + path}>{path}</a>)}</nav></>;
}
createRoot(document.getElementById("root")).render(<HashRouter><main id="main-content"><Routes>
  <Route path="/topics/pinned-acceptance" element={<HistoricalReader/>}/>
  <Route path="/topics/:topicId" element={<Topics/>}/>
  <Route path="/feedback-source/:id" element={<PinnedPublicPage/>}/>
  <Route path="*" element={<Landing/>}/>
</Routes></main><PageContentFeedback/></HashRouter>);
`;

test("only explicit public report versions and group snapshots are pinned", () => {
  for (const value of [pinnedRoute, editionRoute, `/reports/2026-12-09?version=${oldVersion}`,
    `/group-mods?snapshot=${oldVersion}`, `/group-mods/adm?view=overview&snapshot=${oldVersion}`])
    assert.equal(isPinnedPublicRoute(value), true, value);
  for (const value of [historyPath, `${historyPath}?version=${oldVersion}`, `${historyPath}?view=analysis&version=${oldVersion}`,
    `/workbench?version=${oldVersion}`, `https://elsewhere.invalid${pinnedRoute}`, `//elsewhere.invalid${pinnedRoute}`,
    `/${"../"}topics/pinned-acceptance?view=report&version=${oldVersion}`, `${pinnedRoute}#fragment`,
    `/reports/latest?version=${oldVersion}`, `/reports?version=${oldVersion}`, `/group-mods?snapshot=latest`,
    `${pinnedRoute}&version=${oldVersion}`, `/group-mods?snapshot=${oldVersion}&snapshot=${newVersion}`,
    `/group-mods?snapshot=${oldVersion.toUpperCase()}`, `/group-mods?snapshot=${oldVersion.slice(1)}`])
    assert.equal(isPinnedPublicRoute(value), false, value);
});

test("previous publication accepts a first run but rejects partial, corrupt and malformed manifests", async () => {
  const dir = await mkdtemp(join(tmpdir(), "feedback-index-test-"));
  const folder = join(dir, "public/feedback-pages");
  const indexBytes = Buffer.from(JSON.stringify({ [pinnedRoute]: "c".repeat(64) }) + "\n");
  const receipt = { inputs: "d".repeat(64), index: sha256(indexBytes) };
  try {
    assert.deepEqual(await previousPublicIndex(dir), {});
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "index.json"), indexBytes);
    await assert.rejects(previousPublicIndex(dir), /Incomplete previous/);
    await rm(join(folder, "index.json"));
    await writeFile(join(folder, "release.json"), JSON.stringify(receipt));
    await assert.rejects(previousPublicIndex(dir), /Incomplete previous/);
    await writeFile(join(folder, "index.json"), indexBytes);
    assert.deepEqual(await previousPublicIndex(dir), JSON.parse(indexBytes));
    await writeFile(join(folder, "index.json"), Buffer.concat([indexBytes, Buffer.from(" ")]));
    await assert.rejects(previousPublicIndex(dir), /does not match its receipt/);
    await writeFile(join(folder, "index.json"), indexBytes);
    await writeFile(join(folder, "release.json"), JSON.stringify({ ...receipt, inputs: "not-a-hash" }));
    await assert.rejects(previousPublicIndex(dir), /does not match its receipt/);
    for (const malformed of [[], null, 7, { [pinnedRoute]: "../../unsafe" }, { [pinnedRoute]: null }]) {
      const bytes = Buffer.from(JSON.stringify(malformed));
      await writeFile(join(folder, "index.json"), bytes);
      await writeFile(join(folder, "release.json"), JSON.stringify({ ...receipt, index: sha256(bytes) }));
      await assert.rejects(previousPublicIndex(dir), /Invalid previous public publication index/);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("historical reuse validates complete document identity and its original image bytes", async t => {
  const dir = await mkdtemp(join(tmpdir(), "feedback-history-test-"));
  const folder = join(dir, "public/feedback-pages");
  // Unit data deliberately does not use a browser; the test below captures real PNGs.
  const mediaBytes = Buffer.from("archived-image-bytes");
  const media = sha256(mediaBytes), capturedMedia = sha256("new-renderer-pixels");
  const old = { page: "topics-pinned-acceptance", route: pinnedRoute, title: "固定报告", blocks: [
    { text: "首段原文", context: "章节" },
    { text: "图形", context: "章节", fingerprint: "e".repeat(64), media },
  ] };
  const bytes = Buffer.from(JSON.stringify(old) + "\n"), version = sha256(bytes);
  const edition = { ...old, route: editionRoute };
  const editionBytes = Buffer.from(JSON.stringify(edition) + "\n"), editionVersion = sha256(editionBytes);
  const index = { [pinnedRoute]: version, [editionRoute]: editionVersion };
  const captured = () => ({ ...structuredClone(old), blocks: old.blocks.map(block => block.media ? { ...block, media: capturedMedia } : { ...block }) });
  try {
    await mkdir(join(folder, "documents"), { recursive: true });
    await mkdir(join(folder, "media"));
    await writeFile(join(folder, "documents", version + ".json"), bytes);
    await writeFile(join(folder, "documents", editionVersion + ".json"), editionBytes);
    await writeFile(join(folder, "media", media + ".png"), mediaBytes);
    const indexBefore = structuredClone(index);
    const current = captured(), currentBefore = structuredClone(current);
    assert.equal(await preservedPublicVersion(current, index, dir), version);
    assert.deepEqual(current, currentBefore, "reuse must not edit the newly captured document or seed an image cache");
    assert.deepEqual(index, indexBefore);
    assert.equal(await preservedPublicVersion({ ...current, route: editionRoute }, index, dir), editionVersion);
    assert.equal(await preservedPublicVersion({ ...current, route: newPinnedRoute }, index, dir), null);
    assert.equal(await preservedPublicVersion({ ...current, route: historyPath }, { ...index, [historyPath]: version }, dir), null);

    for (const [name, mutate] of [
      ["title", value => { value.title += "变化"; }],
      ["source page", value => { value.page = "another-topic"; }],
      ["text", value => { value.blocks[0].text += "变化"; }],
      ["context", value => { value.blocks[0].context += "变化"; }],
      ["order", value => { value.blocks.reverse(); }],
      ["inserted block", value => { value.blocks.push({ text: "额外正文", context: "章节" }); }],
      ["fingerprint", value => { value.blocks[1].fingerprint = "f".repeat(64); }],
      ["external image URL", value => { value.blocks[1].imageUrl = "https://example.org/new.png"; }],
      ["removed media", value => { delete value.blocks[1].media; }],
      ["added media", value => { value.blocks[0].media = capturedMedia; }],
    ]) await t.test(name + " cannot be treated as rendering noise", async () => {
      const value = captured(); mutate(value);
      await assert.rejects(preservedPublicVersion(value, index, dir), /Historical public content changed/);
    });
    // A valid blob referenced from the wrong URL cannot silently become an alias.
    await assert.rejects(preservedPublicVersion(current, { [pinnedRoute]: editionVersion }, dir), /Historical public content changed/);

    for (const [kind, path, original] of [
      ["document", join(folder, "documents", version + ".json"), bytes],
      ["image", join(folder, "media", media + ".png"), mediaBytes],
    ]) await t.test("missing or corrupt historical " + kind + " fails closed", async () => {
      await rm(path);
      await assert.rejects(preservedPublicVersion(captured(), index, dir), error => error.code === "ENOENT");
      await writeFile(path, "corrupt bytes");
      await assert.rejects(preservedPublicVersion(captured(), index, dir), /Historical public hash mismatch/);
      await writeFile(path, original);
    });
    assert.equal(await preservedPublicVersion(captured(), index, dir), version);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("real publisher preserves pinned images and links while accepting current pages and new versions", { timeout: 300000 }, async t => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "feedback-topic-test-")));
  let server, browser;
  async function write(path, value) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), value);
  }
  const run = (script) => exec(process.execPath, ["scripts/" + script], { cwd: dir, timeout: 90000 });
  async function publish(description) {
    await write("public/word-reports/topics.json", JSON.stringify({ schemaVersion: 2, topics: [{
      id: "feedback-acceptance", title: "新专题验收", description, labels: {},
      coverage: { firstDay: "", lastDay: "", days: 0, prs: 0 },
      counts: { total: 0, byRepository: {} }, entries: [],
    }] }));
    await assert.rejects(run("check-public-pages.mjs"), /prepare:feedback/);
    await run("freeze-public-pages.mjs");
    await run("check-public-pages.mjs");
    return JSON.parse(await readFile(join(dir, "public/feedback-pages/index.json"), "utf8"))[route];
  }
  try {
    for (const path of ["src", "schemas", "public", "topics", "workloads", "data/group-research/inference-stage-mapping.v1.json", "index.html", "vite.config.ts", "package-lock.json", "package.json"])
      await cp(join(root, path), join(dir, path), { recursive: true,
        filter: path => !path.endsWith("feedback-pages") });
    await symlink(join(root, "node_modules"), join(dir, "node_modules"), "junction");
    await mkdir(join(dir, "scripts"));
    for (const file of ["freeze-public-pages.mjs", "check-public-pages.mjs", "public-feedback-release.mjs"])
      await cp(join(root, "scripts", file), join(dir, "scripts", file));
    await write("src/main.tsx", shell);
    await write("src/publication-history-fixture.json", JSON.stringify(historyFixture()));
    await write("src/publication-history-fixture.css", historyCss);
    await write("public/word-reports/catalog.json", JSON.stringify({ schemaVersion: 1, days: {} }));
    await write("public/word-reports/topics.json", JSON.stringify({ schemaVersion: 2, topics: [] }));
    await run("freeze-public-pages.mjs");
    await run("check-public-pages.mjs");
    const firstIndex = JSON.parse(await readFile(join(dir, "public/feedback-pages/index.json"), "utf8"));
    const document = async version => JSON.parse(await readFile(join(dir, "public/feedback-pages/documents", version + ".json"), "utf8"));
    const firstHistory = await document(firstIndex[pinnedRoute]);
    const originalMedia = firstHistory.blocks.find(block => block.media).media;
    const originalMediaBytes = await readFile(join(dir, "public/feedback-pages/media", originalMedia + ".png"));
    assert.notEqual(firstIndex[pinnedRoute], firstIndex[editionRoute], "edition is an independent historical URL");
    const original = "首版引文用于反馈验收。", edited = "修改后的正文同样可以选取。";
    const v1 = await publish(original);
    // A new asset directory is a publication input even when the topic keeps its URL.
    const drawing = "public/custom-topic-figures/chart.svg";
    await write(drawing, '<svg xmlns="http://www.w3.org/2000/svg"/>');
    await assert.rejects(run("check-public-pages.mjs"), /prepare:feedback/);
    await rm(join(dir, drawing));
    await run("check-public-pages.mjs");
    const material = "topics/slo-inference-execution/problems.json";
    const previous = await readFile(join(dir, material), "utf8");
    await write(material, previous + "\n");
    await assert.rejects(run("check-public-pages.mjs"), /prepare:feedback/);
    await write(material, previous);
    await run("check-public-pages.mjs");
    server = await createServer({ root: dir, base: "/", configFile: join(dir, "vite.config.ts"),
      define: { "import.meta.env.VITE_PUBLIC_SELECTION_PREVIEW": '"true"' },
      cacheDir: join(dir, ".vite-cache"),
      server: { host: "127.0.0.1", port: 0, strictPort: false, fs: { allow: [dir, join(root, "node_modules")] } }, logLevel: "error" });
    await server.listen();
    const origin = "http://127.0.0.1:" + server.httpServer.address().port;
    browser = await chromium.launch(process.env.FEEDBACK_CHROMIUM
      ? { executablePath: process.env.FEEDBACK_CHROMIUM } : process.platform === "win32" ? { channel: "msedge" } : {});
    const context = await browser.newContext();
    // This test verifies the copied versioned URL and its replay, not OS clipboard
    // permissions/focus. Keep it deterministic in headless Windows and Linux.
    await context.addInitScript(() => {
      let copied = "";
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
        writeText: async text => { copied = text; },
        readText: async () => copied,
      } });
    });
    await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    async function select(text, version) {
      await page.goto(origin + "/#" + route);
      const paragraph = page.locator("p.topic-detail-subtitle");
      await paragraph.waitFor();
      await paragraph.scrollIntoViewIfNeeded();
      await paragraph.evaluate(el => {
        const node = el.firstChild;
        getSelection().setBaseAndExtent(node, 0, node, node.length);
        el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      });
      const trigger = page.getByRole("button", { name: "展开选文面板" });
      await trigger.waitFor();
      const before = await paragraph.boundingBox();
      assert.equal(await page.locator(".page-feedback-tools").count(), 0);
      // Narrow layouts require deliberate opening; the reader keeps its geometry.
      assert.equal(await page.getByRole("complementary", {name:"原文选取"}).count(), 0);
      await trigger.click();
      const tools = page.getByRole("complementary", { name: "原文选取" });
      assert.equal(await paragraph.boundingBox().then(box => box.width), before.width);
      assert.equal(await tools.locator("blockquote").textContent(), text);
      await tools.getByRole("button", { name: "复制选文链接" }).click();
      await tools.getByText("选文链接已复制").waitFor();
      const link = await page.evaluate(() => navigator.clipboard.readText());
      assert.ok(link.includes(version));
      return link;
    }
    const oldLink = await select(original, v1);
    await page.goto("about:blank");
    const updatedHistory = historyFixture();
    // The old two URLs lose all navigation links but remain independently pinned.
    updatedHistory.links = [historyPath, newPinnedRoute];
    updatedHistory.current.text = "当前页允许发布新正文。";
    await write("src/publication-history-fixture.json", JSON.stringify(updatedHistory));
    const updatedCss = historyCss.replace("180, 20, 30", "20, 40, 180");
    await write("src/publication-history-fixture.css", updatedCss);
    const v2 = await publish(edited);
    assert.notEqual(v1, v2);
    const latestIndexBytes = await readFile(join(dir, "public/feedback-pages/index.json"));
    const latestReceiptBytes = await readFile(join(dir, "public/feedback-pages/release.json"));
    const latestIndex = JSON.parse(latestIndexBytes);
    assert.equal(latestIndex[pinnedRoute], firstIndex[pinnedRoute]);
    assert.equal(latestIndex[editionRoute], firstIndex[editionRoute]);
    assert.notEqual(latestIndex[historyPath], firstIndex[historyPath]);
    const latestCurrent = await document(latestIndex[historyPath]);
    assert.ok(latestCurrent.blocks.some(block => block.text === updatedHistory.current.text));
    const currentMedia = latestCurrent.blocks.find(block => block.media).media;
    assert.notEqual(currentMedia, originalMedia, "the current renderer really produced different pixels");
    assert.ok(latestIndex[newPinnedRoute], "a new fixed version is still publishable");
    assert.ok((await document(latestIndex[newPinnedRoute])).blocks.some(block => block.text === updatedHistory.versions[newVersion].text));
    assert.deepEqual(await readFile(join(dir, "public/feedback-pages/media", originalMedia + ".png")), originalMediaBytes);
    await select(edited, v2);
    await page.goto(oldLink);
    await page.waitForFunction(quote => getSelection().toString() === quote, original);
    await page.goto(origin + "/#/feedback-source/topics-pinned-acceptance?version=" + firstIndex[pinnedRoute]);
    await page.getByRole("img", { name: "固定版本图形" }).waitFor();
    assert.ok((await page.getByRole("img", { name: "固定版本图形" }).getAttribute("src")).endsWith(originalMedia + ".png"));
    await browser.close(); browser = undefined;
    await server.close(); server = undefined;

    const failures = [
      ["text", value => { value.versions[oldVersion].text = "错误地修改固定版本正文。"; }],
      ["block order", value => { value.versions[oldVersion].reversed = true; }],
      ["context", value => { value.versions[oldVersion].context = "变化后的上下文"; }],
      ["graphic fingerprint", value => { value.versions[oldVersion].shape = "narrow"; }],
      ["graphic removed", value => { value.versions[oldVersion].graphic = false; }],
      // Same SVG DOM/fingerprint, but the publisher's pixel bound refuses a new
      // media capture. Presence must not be normalized away as pixel noise.
      ["media missing", () => {}, updatedCss + ".history-figure { width:4000px; height:4000px; }"],
      ["route redirect", value => { value.versions[oldVersion].redirect = true; }, updatedCss, /Historical public route redirected/],
    ];
    for (const [name, change, css = updatedCss, error = /Historical public content changed/] of failures) await t.test("rejects historical " + name + " before replacing the publication", async () => {
      const changed = structuredClone(updatedHistory); change(changed);
      await write("src/publication-history-fixture.json", JSON.stringify(changed));
      await write("src/publication-history-fixture.css", css);
      await assert.rejects(run("freeze-public-pages.mjs"), error);
      assert.deepEqual(await readFile(join(dir, "public/feedback-pages/index.json")), latestIndexBytes);
      assert.deepEqual(await readFile(join(dir, "public/feedback-pages/release.json")), latestReceiptBytes);
    });
  } finally {
    await browser?.close();
    await server?.close();
    await rm(dir, { recursive: true, force: true });
  }
});
