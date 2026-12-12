// Спільна шапка та підвал. Назву магазину змінюйте лише тут.
export const SITE = { name: "Aurelia", tagline: "Фотографії вигаданої AI-моделі" };
const links = [["index.html","Головна"],["gallery.html","Галерея"],["premium.html","Преміум"],["custom-order.html","Фотосесія"],["faq.html","FAQ"]];
export function mountLayout(active){
  const nav = document.createElement("header");
  nav.className = "nav";
  nav.innerHTML = `<div class="wrap"><a class="brand" href="index.html">${SITE.name}</a>
  <ul>${links.map(([h,t])=>`<li><a href="${h}"${h===active?' aria-current="page"':''}>${t}</a></li>`).join("")}</ul>
  <div><a class="btn" href="login.html">Увійти</a></div></div>`;
  document.body.prepend(nav);
  const f = document.createElement("footer");
  f.className = "foot";
  f.innerHTML = `<div class="wrap"><span>© ${new Date().getFullYear()} ${SITE.name}. Усі персонажі та зображення створені штучним інтелектом, модель вигадана.</span>
  <nav><a href="legal/privacy.html">Конфіденційність</a><a href="legal/terms.html">Умови</a></nav></div>`;
  document.body.append(f);
}
