import ts from "typescript";
import { globSync, readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path/posix";
import { levels } from "../src/data/levels.js";
import { mapAssets, hangarAssets } from "../src/resources/groups.js";
import manifest from "../.generated/manifest.json" with { type: "json" };
const files = globSync("src/**/*.{js,mjs}").map((file) =>
  file.replaceAll("\\", "/"),
);
const graph = new Map();
const core = ["game", "data", "core"];
for (const file of files) {
  const dependencies = [];
  graph.set(file, dependencies);
  const layer = file.split("/")[1];
  const isolated = core.includes(layer);
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
  );
  function visit(node) {
    if (
      isolated &&
      ts.isIdentifier(node) &&
      ["document", "window", "localStorage", "navigator"].includes(node.text)
    )
      throw Error(file + " references " + node.text);
    const spec =
      ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
        ? node.moduleSpecifier
        : ts.isCallExpression(node) &&
            node.expression.kind === ts.SyntaxKind.ImportKeyword
          ? node.arguments[0]
          : null;
    if (spec) {
      const path = spec.text;
      if (!path) throw Error("Non-literal import in " + file);
      if (path.startsWith(".")) {
        const target = join(dirname(file), path);
        if (!existsSync(target)) throw Error(file + " missing " + target);
        if (
          isolated &&
          target.startsWith("src/") &&
          !core.includes(target.split("/")[1])
        )
          throw Error(file + " imports " + target);
        if (layer === "core" && !target.startsWith("src/core/"))
          throw Error(file + " depends on application code");
        if (
          target.startsWith("src/platforms/") &&
          !["app", "platforms"].includes(layer)
        )
          throw Error(file + " imports a platform adapter");
        dependencies.push(target);
      } else if (isolated || (path === "@platform" && layer !== "app"))
        throw Error(file + " imports " + path);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}
const seen = new Set();
function walk(file, chain = []) {
  if (chain.includes(file))
    throw Error("Circular dependency: " + chain.concat(file).join(" -> "));
  if (seen.has(file)) return;
  seen.add(file);
  for (const child of graph.get(file) ?? []) walk(child, chain.concat(file));
}
for (const file of files) walk(file);
const required = ["fonts/OpenSans-CondBold", "fonts/OpenSans-ExtraBoldItalic"];
for (const level of levels)
  required.push("maps/map-" + level.id, ...mapAssets(level));
for (let h = 0; h < 4; h++) required.push(...hangarAssets(h, {}, true));
for (const id of required) if (!manifest[id]) throw Error("Missing " + id);
console.log(
  "Checked",
  files.length,
  "modules and",
  Object.keys(manifest).length,
  "assets",
);
