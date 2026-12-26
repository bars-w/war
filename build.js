import { embeddedStudio } from "./tools/embed-studio.js";
import "./tools/convert.js";
import { build } from "esbuild";
import {
  readFileSync as read,
  writeFileSync as write,
  mkdirSync,
} from "node:fs";
const result = await build({
  entryPoints: ["src/main.js"],
  loader: { ".png": "dataurl", ".jpg": "dataurl" },
  bundle: true,
  format: "iife",
  target: "es2021",
  minify: true,
  write: false,
});
mkdirSync("dist", { recursive: true });
write(
  "dist/sector3d.html",
  read("index.html", "utf8")
    .replace("/*style*/", () =>
      (
        read("src/menu.css", "utf8") +
        "\n" +
        read("src/hangar.css", "utf8")
      ).replace(
        /OpenSans-([a-zA-Z]+)\.ttf/g,
        (file) =>
          "data:font/ttf;base64," + read("art/" + file).toString("base64"),
      ),
    )
    .replace(
      "<!--licenses-->",
      () =>
        "<!--" +
        ["FONT-LICENSE.txt", "THREE-LICENSE.txt", "STUDIO-THREE-LICENSE.txt"]
          .map((f) => read(f, "utf8"))
          .join("\n")
          .replaceAll("--", "–") +
        "-->",
    )
    .replace(
      "<!--bundle-->",
      () =>
        embeddedStudio() +
        "<script>" +
        result.outputFiles[0].text.replaceAll("</script", "<\\/script") +
        "</script>",
    ),
);
