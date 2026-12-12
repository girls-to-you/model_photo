// ТИМЧАСОВІ дані для верстки. На Етапі 2 замінюються запитом до Supabase (таблиця photos).
// Ціни в центах: безкоштовне 0, звичайне 50, преміум 100.
// Файли фото кладіть у assets/photos/{free,regular,premium}/ з іменами, як нижче (.jpg).
const pad = n => String(n).padStart(2, "0");
const make = (tier, prefix, titles, category, desc, price) =>
  titles.map((title, i) => ({ id: `${prefix}${pad(i + 1)}`, title, description: desc, category, price_cents: price, tier,
    image: `../assets/photos/${tier}/${prefix}${pad(i + 1)}.jpg` }));

export const DEMO_PHOTOS = [
  ...make("free", "free-", Array.from({ length: 10 }, (_, i) => `Приклад ${i + 1}`), "Безкоштовно", "Безкоштовний приклад", 0),
  ...make("regular", "reg-", ["Ранкова кава","Місто ввечері","Літнє плаття","Біля вікна","Парк восени","Бібліотека","Набережна","Дощовий день"], "Повсякденні", "Звичайна фотографія з серії", 50),
  ...make("premium", "prem-", ["Вечірній образ","Золота година","Студія, шовк","Зимова колекція","Показ мод","Нічний бульвар"], "Преміум-серії", "Висока роздільна здатність", 100),
];
export const usd = c => c === 0 ? "Безкоштовно" : "$" + (c / 100).toFixed(2); // лише для показу

const slot = p => `<div class="thumb"><img src="${p.image}" alt="${p.title}" loading="lazy" onerror="this.remove()"></div>`;

export function cardHTML(p) {
  const action = p.price_cents === 0
    ? `<a class="btn" href="${p.image}" download>Завантажити</a>`
    : `<a class="btn primary" href="product.html?id=${p.id}">Купити</a>`;
  return `<article class="card">${slot(p)}<div class="card-body"><span class="tag">${p.category}</span><h3>${p.title}</h3>
  <div class="card-foot"><strong>${usd(p.price_cents)}</strong>${action}</div></div></article>`;
}
