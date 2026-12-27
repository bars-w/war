import { resources } from "../src/resources/assets.js";
// Render the whole observatory in one oblique view for the field guide.
import * as T from "three";
import { getLevel } from "../src/data/levels.js";
import { observatory } from "../src/render/maps/arena.js";
import { light } from "../src/render/engine/view.js";
import { createControl } from "../src/game/modes/domination.js";
const canvas = document.querySelector("#world"),
  W = 4680,
  H = 1080;
const renderer = new T.WebGLRenderer({ canvas, antialias: true });
renderer.setSize(W, H, false);
const camera = new T.OrthographicCamera(-W / 2, W / 2, H / 2, -H / 2, 1, 4400);
camera.position.set(W / 2, -H / 2, 1400);
camera.projectionMatrix.elements[9] = (-0.17 * 2) / H;
camera.projectionMatrix.elements[13] = (-0.17 * 1400 * 2) / H;
camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
const level = getLevel("ridge");
const scene = new T.Scene();
scene.background = new T.Color(0x051523);
scene.fog = new T.Fog(0xa699ab, 1400, 2470);
light(scene)(W / 2, -H / 2);
const update = observatory(scene, level);
window.ready = resources.loadGroup("overview", [
  "textures/rooms",
  "textures/station",
  "textures/panels",
  "textures/summit",
  "textures/armor",
  "textures/trim",
]);
window.atlas = () => {
  update(4.35, {
    zoom: 1.75,
    X: 2340 - 640 / 1.75,
    Y: 540 - 360 / 1.75,
  });
  renderer.render(scene, camera);
  const print = document.createElement("canvas");
  print.width = W;
  print.height = H + 376;
  const g = print.getContext("2d");
  g.fillStyle = "#07131d";
  g.fillRect(0, 0, W, H + 376);
  g.drawImage(canvas, 0, 142);
  g.fillStyle = "#88f9e3";
  g.fillRect(0, 138, W, 4);
  g.fillStyle = "#f1faf9";
  g.font = "italic 900 78px Arial";
  g.fillText("НЕБЕСНЫЙ РУБЕЖ", 64, 102);
  g.fillStyle = "#83f4d7";
  g.font = "bold 44px Arial";
  g.fillText("ГОРНАЯ ОБСЕРВАТОРИЯ", 1050, 94);
  g.textAlign = "right";
  g.fillStyle = "#ffffff";
  g.fillText("СЕКТОР 07     •     ЗАХВАТ     /     14", W - 64, 94);
  g.textAlign = "center";
  const names = ["Метеостанция", "Турбинный зал", "Терминал"];
  const control = createControl(level);
  control.points.forEach((point, i) => {
    const x = point.x,
      y = point.y + 142;
    g.fillStyle = "#f6ad4e";
    g.fillRect(x - point.radius, y - 5, point.radius * 2, 8);
    g.strokeStyle = "#ffbd66";
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(x, y - 8);
    g.lineTo(x, y - 38);
    g.stroke();
    g.save();
    g.translate(x, y - 96);
    g.rotate(Math.PI / 4);
    g.fillStyle = "#081c26";
    g.fillRect(-41, -41, 82, 82);
    g.strokeRect(-41, -41, 82, 82);
    g.restore();
    g.fillStyle = "#fff";
    g.font = "bold 56px Arial";
    g.fillText(point.id, x, y - 77);
    g.font = "bold 54px Arial";
    g.fillText(point.id + "    " + names[i], x, H + 241);
    g.fillStyle = "#ffbd66";
    g.font = "bold 44px Arial";
    g.fillText(
      "+" + String(point.rate).replace(".", ",") + " очка/с",
      x,
      H + 312,
    );
  });
  return print.toDataURL("image/jpeg", 0.96);
};
