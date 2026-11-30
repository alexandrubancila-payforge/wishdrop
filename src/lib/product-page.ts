/**
 * Reading a shop's product page: its photo, name and price (Open Graph,
 * JSON-LD, microdata). Used by the auto-fill (pages/api/scrape.ts) and by
 * scripts/backfill-titles.ts. No Cloudflare bindings here, so scripts can run it.
 */

export const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const MAX_HTML = 1_500_000;

const PAGE_HEADERS = {
  "user-agent": UA,
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "accept-language": "ro,en;q=0.8,de;q=0.6,ru;q=0.5",
};

export type Page = {
  /** The page's HTML, or null when the shop refused it (403, bot check, not HTML). */
  html: string | null;
  /** Where the redirects ended. */
  url: string;
  /** Every address on the way, short links included: some carry the photo (Temu's share_img). */
  hops: string[];
};

/** Fetch a product page, following redirects by hand so the addresses on the way are kept. */
export async function fetchPage(url: string): Promise<Page> {
  const hops = [url];
  let current = url;
  try {
    for (let i = 0; i < 8; i++) {
      const res = await fetch(current, { headers: PAGE_HEADERS, redirect: "manual", signal: AbortSignal.timeout(9000) });
      const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
      if (next) {
        current = new URL(next, current).href;
        hops.push(current);
        continue;
      }
      if (!res.ok || !/html|xml/.test(res.headers.get("content-type") ?? "")) return { html: null, url: current, hops };
      return { html: (await res.text()).slice(0, MAX_HTML), url: current, hops };
    }
  } catch {}
  return { html: null, url: current, hops };
}

/** Just the HTML (scripts/backfill-titles.ts). */
export async function fetchText(url: string): Promise<string | null> {
  return (await fetchPage(url)).html;
}

/** Photo addresses some shops put in their links: Temu's share_img, Google's imgurl. */
export function imagesFromUrls(urls: string[]): string[] {
  const out: string[] = [];
  for (const u of urls) {
    let parsed: URL;
    try {
      parsed = new URL(u);
    } catch {
      continue;
    }
    for (const key of ["share_img", "top_gallery_url", "imgurl", "image_url", "img_url", "thumb_url", "image"]) {
      const v = parsed.searchParams.get(key);
      if (v && /^https?:\/\//.test(v) && !SKIP_IMAGE.test(v)) out.push(v);
    }
  }
  return [...new Set(out)];
}

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };
/** HTML entities, also numeric (&#x27;) and double-encoded ones (&amp;amp;). */
const decode = (s: string) => {
  let out = s;
  for (let i = 0; i < 3; i++) {
    const next = out.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
      e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENTITIES[e.toLowerCase()] ?? m),
    );
    if (next === out) break;
    out = next;
  }
  return out.replace(/\s+/g, " ").trim();
};

function metaContent(html: string, names: string[]) {
  for (const name of names) {
    const re = new RegExp(
      `<meta[^>]+(?:property|name|itemprop)=["']${name.replace(/[:.]/g, "\\$&")}["'][^>]*>`,
      "i",
    );
    const tag = html.match(re)?.[0];
    // content="…" or content='…' (an apostrophe inside double quotes is fine).
    const m = tag?.match(/content=(?:"([^"]*)"|'([^']*)')/i);
    const content = m?.[1] ?? m?.[2];
    if (content) return decode(content);
  }
  return null;
}

/** Titles that name a page, not a product: bot checks, shop home pages, app banners. */
const NOT_A_PRODUCT =
  /^(client challenge|just a moment|access denied|attention required|security check|robot check|page not found|404|landing page|open your gift|mercado libre|home|homepage|startseite)\b|online kaufen$|online fashion shop|is mainly design|^dm-drogerie markt$/i;
/** Trailing parts that name the shop, not the product. */
const SHOP_PART = /(\.(com|de|ro|md|ru|eu|net|org)\b|official|®|\bshop\b|\bstore\b|magazin|online|купить|amazon)/i;

/** "Lego Titanic 10294 | eMAG.ro" → "Lego Titanic 10294": drops shop names, "on Steam", Amazon's ": Amazon.de: Books". */
export function cleanTitle(raw: string | null, host: string) {
  if (!raw) return null;
  let title = decode(raw);
  title = title
    .replace(/\s*:\s*Amazon\.[a-z.]+(:.*)?$/i, "")
    .replace(/\s+(pe|on|auf|в)\s+Steam$/i, "")
    .replace(/^(Economisește|Save|Spare|Сэкономьте)\s+\d+%\s+(la jocul|on|bei|на)\s+/i, "");
  const shop = host.replace(/^www\./, "").split(".")[0].toLowerCase();
  for (let i = 0; i < 2; i++) {
    const parts = title.split(/\s+[|–—-]\s+/);
    if (parts.length < 2) break;
    const last = parts[parts.length - 1];
    const bare = last.toLowerCase().replace(/[^a-z0-9]/g, "");
    if ((bare && (bare.includes(shop) || shop.includes(bare))) || SHOP_PART.test(last)) title = parts.slice(0, -1).join(" - ");
    else break;
  }
  // Very long marketing titles (Pinterest, Amazon): keep the part before the first " | ".
  if (title.length > 80 && title.includes(" | ")) title = title.split(" | ")[0];
  title = title.trim();
  // A bare address ("makeup.md", "www.instagram.com") is not a product name.
  if (title.length < 3 || NOT_A_PRODUCT.test(title) || /^(www\.)?[\w-]+(\.[\w-]+)*\.[a-z]{2,}$/i.test(title)) return null;
  return title.slice(0, 120);
}

/** Pictures that are not the product: logos, icons, pixels, placeholders. */
export const SKIP_IMAGE =
  /^data:|\.svg(\?|$)|\b(logo|icon|favicon|sprite|placeholder|spacer|blank|pixel|loader|loading|spinner|badge|flag|payment|banner|avatar|transparent)\b|attachment_blank|1x1|\/(fb|facebook|tracking)\//i;
/** Words in a picture's address or attributes that point at the product photo. */
const PRODUCT_HINT = /product|goods|catalog|zoom|gallery|large|big|main|hero|slide|swiper|packshot|item|media\/catalog|\/p\/|storage|uploads|images\/products/i;

/** The biggest candidate in a srcset ("a.jpg 400w, b.jpg 1200w" → b.jpg). */
function fromSrcset(srcset: string) {
  let best: string | null = null;
  let bestW = -1;
  for (const part of srcset.split(/,\s+(?=\S)/)) {
    const [u, w] = part.trim().split(/\s+/);
    const n = parseFloat(w ?? "1") || 1;
    if (u && n > bestW) [best, bestW] = [u, n];
  }
  return best;
}

const attr = (tag: string, name: string) => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"));
  return m ? decode(m[1] ?? m[2] ?? "") : null;
};

/** Every picture in JSON-LD that belongs to a product (also nested: @graph, ProductGroup, mainEntity). */
function jsonLdProducts(html: string) {
  const products: any[] = [];
  const walk = (n: any, depth: number) => {
    if (!n || typeof n !== "object" || depth > 6) return;
    if (Array.isArray(n)) return n.forEach((x) => walk(x, depth + 1));
    const type = [n["@type"]].flat().join(" ");
    if (/Product/i.test(type)) products.push(n);
    for (const k of ["@graph", "mainEntity", "itemListElement", "item", "hasVariant", "offers"]) if (n[k]) walk(n[k], depth + 1);
  };
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      walk(JSON.parse(m[1].trim()), 0);
    } catch {}
  }
  return products;
}

const ldImages = (img: any): string[] =>
  [img].flat().flatMap((i: any) => (typeof i === "string" ? [i] : i?.contentUrl ? [i.contentUrl] : i?.url ? [i.url] : []));

/** Pictures on the page in order of how likely they are the product: tags first, then the best <img>. */
function imageCandidates(html: string, products: any[]): string[] {
  const out: string[] = [];
  const add = (u: string | null | undefined) => {
    if (u && !SKIP_IMAGE.test(u)) out.push(u.trim());
  };
  for (const name of ["og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"]) add(metaContent(html, [name]));
  for (const p of products) ldImages(p.image).forEach(add);
  // Microdata: <meta itemprop="image" content>, <link itemprop="image" href>, <img itemprop="image" src>.
  for (const m of html.matchAll(/<(?:meta|link|img)[^>]+itemprop=["']image["'][^>]*>/gi)) add(attr(m[0], "content") ?? attr(m[0], "href") ?? attr(m[0], "src"));
  add(html.match(/<link[^>]+rel=["']image_src["'][^>]*>/i)?.[0] && attr(html.match(/<link[^>]+rel=["']image_src["'][^>]*>/i)![0], "href"));
  // Amazon's main photo.
  add(html.match(/data-old-hires=["'](https:[^"']+)["']/i)?.[1]);
  add(html.match(/"hiRes":"(https:[^"]+)"/)?.[1]);
  add(metaContent(html, ["thumbnail", "image"]));

  // Last resort: the <img> that looks most like a product photo.
  let best: { url: string; score: number } | null = null;
  let i = 0;
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    if (++i > 300) break;
    const tag = m[0];
    const url =
      attr(tag, "data-zoom-image") ?? attr(tag, "data-large_image") ?? attr(tag, "data-large") ?? attr(tag, "data-full") ??
      (attr(tag, "data-srcset") && fromSrcset(attr(tag, "data-srcset")!)) ?? attr(tag, "data-src") ?? attr(tag, "data-original") ??
      attr(tag, "data-lazy") ?? (attr(tag, "srcset") && fromSrcset(attr(tag, "srcset")!)) ?? attr(tag, "src");
    if (!url || SKIP_IMAGE.test(url) || SKIP_IMAGE.test(attr(tag, "class") ?? "") || SKIP_IMAGE.test(attr(tag, "alt") ?? "")) continue;
    const w = parseInt(attr(tag, "width") ?? "", 10);
    const h = parseInt(attr(tag, "height") ?? "", 10);
    if ((w && w < 120) || (h && h < 120)) continue;
    let score = 0;
    if (PRODUCT_HINT.test(url)) score += 3;
    if (PRODUCT_HINT.test(`${attr(tag, "class") ?? ""} ${attr(tag, "id") ?? ""}`)) score += 2;
    if (/\.(jpe?g|png|webp|avif)(\?|$)/i.test(url)) score += 1;
    if (w >= 400 || h >= 400) score += 1;
    if (score >= 3 && (!best || score > best.score)) best = { url, score };
  }
  add(best?.url);
  return out;
}

export function parseProduct(
  html: string,
  host: string,
  base?: string,
): { image: string | null; images: string[]; price: string | null; title: string | null } {
  const products = jsonLdProducts(html);
  let name: string | null = null;
  let price: string | null = null;
  let currency: string | null = null;

  for (const n of products) {
    if (!name && typeof n.name === "string") name = n.name;
    const offer = [n.offers].flat()[0];
    const p = offer?.price ?? offer?.lowPrice ?? offer?.priceSpecification?.price;
    if (!price && p != null) {
      price = String(p);
      currency = offer?.priceCurrency ?? offer?.priceSpecification?.priceCurrency ?? null;
    }
  }

  if (!price) {
    price = metaContent(html, ["product:price:amount", "og:price:amount", "price"]);
    currency = metaContent(html, ["product:price:currency", "og:price:currency", "priceCurrency"]);
  }

  // Full addresses, without duplicates ("//cdn…" and "/img/…" made absolute).
  const images: string[] = [];
  for (const raw of imageCandidates(html, products)) {
    try {
      const abs = new URL(decode(raw), base ?? `https://${host}/`).href;
      if (/^https?:/.test(abs) && !images.includes(abs)) images.push(abs);
    } catch {}
  }

  const priceText = price ? `${price}${currency ? " " + currency : ""}`.trim() : null;
  name ??= metaContent(html, ["og:title", "twitter:title"]) ?? html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? null;
  return { image: images[0] ?? null, images, price: priceText, title: cleanTitle(name, host) };
}
