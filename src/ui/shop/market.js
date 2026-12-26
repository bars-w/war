import { $, cost, button } from "../components/dom.js";
import {
  buy,
  toggleItem,
  types,
  catalog,
} from "../../game/progression/career.js";
import { icon } from "../components/icons.js";

export function market({ p, shopState, refresh, persist, toast }) {
  const shop = $("store");
  const slots = p.equipped.filter((id) => catalog[id][1] === 0);
  shop.innerHTML =
    '<div class="row"><h2>Магазин</h2><b>Импланты　<em>' +
    slots.length +
    ' / 4</em></b></div><div class="sub"></div><div class="products"></div>';
  types.forEach((label, i) =>
    shop.querySelector(".sub").append(
      button(
        "cat" + i,
        label,
        () => {
          shopState.category = i;
          shopState.tryDye = null;
          market({ p, shopState, refresh, persist, toast });
        },
        shopState.category === i ? "on" : "",
      ),
    ),
  );
  const list = shop.querySelector(".products");
  catalog.forEach(([name, type, price, effect, symbol, palette], id) => {
    if (type !== shopState.category) return;
    const owned = p.owned.includes(id),
      used = p.equipped.includes(id);
    const full = type === 0 && slots.length >= 4 && !used;
    const row = document.createElement("div");
    row.className = "product" + (used ? " fitted" : "");
    const description =
      id === 3
        ? p.hero === 1
          ? "Прыжок от стены и второй прыжок +5%"
          : "Восстановление энергии +15%"
        : effect;
    row.innerHTML =
      '<div class="row"><span class="productArt">' +
      icon(symbol) +
      "</span><div><b>" +
      name +
      "</b><small>" +
      description +
      "</small></div></div>";
    if (palette) {
      const art = row.querySelector(".productArt");
      art.style.background =
        "linear-gradient(120deg,#" +
        palette[0].toString(16).padStart(6, "0") +
        " 64%,#" +
        palette[1].toString(16).padStart(6, "0") +
        " 64%)";
      art.style.color = "#fff";
      row.append(
        button(
          "try" + id,
          shopState.tryDye === id ? "Вернуть" : "Примерить",
          () => {
            shopState.tryDye = shopState.tryDye === id ? null : id;
            market({ p, shopState, refresh, persist, toast });
          },
          "try",
        ),
      );
    }
    const action = button(
      "item" + id,
      owned
        ? used
          ? icon("check") + " Снять"
          : full
            ? "Слоты заняты"
            : "Надеть"
        : "Купить　" + cost(price),
      () => {
        if (owned ? toggleItem(p, id) : buy(p, id)) {
          shopState.tryDye = null;
          persist();
          refresh();
          toast(
            name +
              "　 /　 " +
              (used
                ? "Снято"
                : full
                  ? "Куплено, освободите слот"
                  : owned
                    ? "Надето"
                    : "Куплено и надето"),
          );
        }
      },
      owned ? "owned" : "purchase",
    );
    action.disabled = owned ? full : price > p.credits;
    if (action.disabled)
      action.title = owned
        ? "Снимите один из имплантов"
        : "Не хватает " + (price - p.credits) + " кредитов";
    row.append(action);
    list.append(row);
  });
  shop.insertAdjacentHTML(
    "beforeend",
    "<small>" +
      [
        "До четырёх разных имплантов. Покупки общие для всех бойцов.",
        "На любое основное оружие можно поставить один купленный модуль.",
        "Окраска меняет броню и подсветку. Характеристики сохраняются.",
      ][shopState.category] +
      "</small>",
  );
}
