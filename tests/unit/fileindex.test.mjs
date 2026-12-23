import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyIndex, applyDelta, files, tree, paths, resolve } from "../../js/fileindex.js";

const folder = (id, name, parent) => ({ id, name, parentReference: { id: parent }, folder: {} });
const file = (id, name, parent, size, q) => ({ id, name, parentReference: { id: parent }, size, file: { hashes: { quickXorHash: q } } });

test("Index aus delta, inkrementell", () => {
  let i = applyDelta(emptyIndex("root"), [folder("root", "Wurzel", "x"), folder("a", "02_B", "root"), folder("e", "_Eingang", "root"), folder("b", "01_A", "root"), folder("c", "Sub", "a"), file("f", "x.pdf", "c", 10, "Q"), file("g", "fremd.pdf", "woanders", 1, "Z")]);
  assert.deepEqual(files(i), [{ id: "f", name: "x.pdf", path: "02_B/Sub", size: 10, q: "Q", sha: "" }]);
  assert.deepEqual(paths(tree(i)), ["01_A", "02_B", "02_B/Sub", "_Eingang"]);
  i.items.f[5] = "sha";
  i = applyDelta(i, [file("f", "y.pdf", "b", 10, "Q")]);
  assert.equal(files(i)[0].path, "01_A");
  assert.equal(files(i)[0].sha, "sha");
  i = applyDelta(i, [{ id: "f", deleted: {} }]);
  assert.equal(files(i).length, 0);
});
test("Pfad gegen den Baum auflösen", () => {
  const t = [{ n: "01_A", i: "1", k: [{ n: "Muster", i: "2", k: [] }] }];
  assert.deepEqual(resolve(t, ["01_a", "muster", "Neu"]).exact, ["01_A", "Muster"]);
  assert.deepEqual(resolve(t, ["01_a", "muster", "Neu"]).missing, ["Neu"]);
});
