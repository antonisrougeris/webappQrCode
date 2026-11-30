import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import ts from "typescript";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../src/services/metaPixel.ts", import.meta.url), "utf8");
const ast = ts.createSourceFile("metaPixel.ts", source, ts.ScriptTarget.ES2022, true);
const fn = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "trackMetaEvent");
const js = ts.transpileModule(fn.getText(ast).replace(/^export /, ""), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
}).outputText;

test("catalog IDs distinguish product groups from exact SKUs", () => {
  const calls = [];
  const ctx = vm.createContext({
    loadMetaPixel: () => true,
    crypto: { randomUUID: () => "event" },
    window: { fbq: (...args) => calls.push(args) },
    items: [{ item_id: "shirt", item_sku: "M", price: 20 }]
  });
  vm.runInContext(js, ctx);
  for (const [event, type, id] of [
    ["ViewContent", "product_group", "shirt"],
    ["ViewContent", "product", "shirt::M"],
    ["AddToCart", "product", "shirt::M"],
    ["InitiateCheckout", "product", "shirt::M"],
    ["Purchase", "product", "shirt::M"]
  ]) {
    ctx.event = event;
    ctx.options = event === "ViewContent" ? { contentType: type } : {};
    assert.equal(vm.runInContext("trackMetaEvent(event, items, options)", ctx), true);
    const payload = calls.at(-1)[2];
    assert.equal(payload.content_type, type);
    assert.equal(payload.content_ids[0], id);
    assert.equal(payload.contents[0].id, id);
  }
  ctx.items = [{item_id:"standalone", price:10}];
  vm.runInContext('trackMetaEvent("ViewContent", items, {contentType:"product"})', ctx);
  assert.equal(calls.at(-1)[2].content_ids[0], "standalone");
  assert.equal(calls.at(-1)[2].content_type, "product");
});
