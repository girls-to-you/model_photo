// TEMPORARY layout data. Replaced by a Supabase query (photos table) at Stage 2.
// Prices in cents: free 0, standard 50, premium 100.
// Put .jpg files in assets/photos/{free,regular,premium}/ using the names below.
const pad = n => String(n).padStart(2, "0");
const make = (tier, prefix, titles, category, desc, price) =>
  titles.map((title, i) => ({ id: `${prefix}${pad(i + 1)}`, title, description: desc, category, price_cents: price, tier,
    image: `../assets/photos/${tier}/${prefix}${pad(i + 1)}.jpg` }));

export const DEMO_PHOTOS = [
  ...make("free", "free-", Array.from({ length: 10 }, (_, i) => `Sample ${i + 1}`), "Free", "Free sample", 0),
  ...make("regular", "reg-", ["Morning coffee","City at dusk","Summer dress","By the window","Autumn park","Library","Waterfront","Rainy day"], "Everyday", "Standard photo from the series", 50),
  ...make("premium", "prem-", ["Evening look","Golden hour","Studio, silk","Winter collection","Runway","Night boulevard"], "Premium series", "High resolution, no watermark", 100),
];
export const usd = c => c === 0 ? "Free" : "$" + (c / 100).toFixed(2); // display only

const slot = p => `<div class="thumb"><img src="${p.image}" alt="${p.title}" loading="lazy" onerror="this.remove()"></div>`;

export function cardHTML(p) {
  const action = p.price_cents === 0 ? `<a class="btn" href="${p.image}" download>Download</a>` : "";
  return `<article class="card">${slot(p)}<div class="card-body"><span class="tag">${p.category}</span><h3>${p.title}</h3>
  <div class="card-foot"><strong>${usd(p.price_cents)}</strong>${action}</div></div></article>`;
}
