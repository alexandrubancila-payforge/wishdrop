/**
 * Offline checks for the product photo finder (src/lib/product-page.ts), on small
 * pieces of HTML shaped like the shops users link to. Run: npm run test:scrape
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanTitle, imagesFromUrls, parseProduct } from "../../src/lib/product-page.ts";
import { readAnswer } from "../../src/lib/link-preview.ts";

const page = (body: string) => `<html><head><title>Shop</title></head><body>${body}</body></html>`;

test("Open Graph photo comes first", () => {
  const p = parseProduct(page(`<meta property="og:image" content="https://cdn.shop.md/p/1.jpg">`), "shop.md");
  assert.equal(p.image, "https://cdn.shop.md/p/1.jpg");
});

test("relative and protocol-relative addresses are made absolute", () => {
  const a = parseProduct(page(`<meta property="og:image" content="/img/products/2.jpg">`), "shop.md", "https://shop.md/x/y");
  assert.equal(a.image, "https://shop.md/img/products/2.jpg");
  const b = parseProduct(page(`<meta property="og:image" content="//cdn.shop.md/3.jpg">`), "shop.md", "https://shop.md/");
  assert.equal(b.image, "https://cdn.shop.md/3.jpg");
});

test("JSON-LD product inside @graph, with an ImageObject", () => {
  const ld = { "@context": "https://schema.org", "@graph": [{ "@type": "WebPage" }, { "@type": "Product", name: "Ceas", image: { "@type": "ImageObject", contentUrl: "https://shop.md/c.webp" }, offers: { price: "1200", priceCurrency: "MDL" } }] };
  const p = parseProduct(page(`<script type="application/ld+json">${JSON.stringify(ld)}</script>`), "shop.md");
  assert.equal(p.image, "https://shop.md/c.webp");
  assert.equal(p.price, "1200 MDL");
});

test("Amazon's main photo", () => {
  const p = parseProduct(page(`<img id="landingImage" data-old-hires="https://m.media-amazon.com/images/I/81abc._SL1500_.jpg" src="https://m.media-amazon.com/images/I/81abc._SX300_.jpg">`), "www.amazon.de");
  assert.equal(p.image, "https://m.media-amazon.com/images/I/81abc._SL1500_.jpg");
});

test("no tags: the <img> that looks like the product, not the logo", () => {
  const html = page(`
    <img src="/assets/logo.png" width="160" height="40">
    <img src="/assets/icons/cart.svg">
    <img src="/assets/images/products/15389/t23664-3-1.jpg" alt="">
  `);
  assert.equal(parseProduct(html, "tagaer.md", "https://tagaer.md/p").image, "https://tagaer.md/assets/images/products/15389/t23664-3-1.jpg");
});

test("lazy images and srcset: the biggest one", () => {
  const html = page(`<img class="product-gallery" data-srcset="https://s.md/a-400.jpg 400w, https://s.md/a-1200.jpg 1200w" src="data:image/gif;base64,R0">`);
  assert.equal(parseProduct(html, "s.md").image, "https://s.md/a-1200.jpg");
});

test("placeholders are skipped", () => {
  const html = page(`<meta property="og:image" content="https://s-static.ak.fbcdn.net/images/devsite/attachment_blank.png"><meta name="twitter:image" content="https://shop.ro/p/real.jpg">`);
  assert.equal(parseProduct(html, "shop.ro").image, "https://shop.ro/p/real.jpg");
});

test("photo carried in a share link (Temu, Google Images)", () => {
  const temu = "https://www.temu.com/md-en/goods.html?goods_id=1&share_img=https%3A%2F%2Fimg.kwcdn.com%2Fproduct%2Ffancy%2Fa.jpg";
  assert.deepEqual(imagesFromUrls(["https://share.temu.com/x", temu]), ["https://img.kwcdn.com/product/fancy/a.jpg"]);
  const google = "https://www.google.com/imgres?imgurl=https://i.makeup.md/r/rf/x.jpg&imgrefurl=https://makeup.md/";
  assert.deepEqual(imagesFromUrls([google]), ["https://i.makeup.md/r/rf/x.jpg"]);
});

test("a bare address is not a product name", () => {
  assert.equal(cleanTitle("makeup.md", "www.google.com"), null);
  assert.equal(cleanTitle("Lego Titanic 10294 | eMAG.ro", "www.emag.ro"), "Lego Titanic 10294");
});

test("Microlink answer: product photo and name", () => {
  const p = readAnswer({ status: "success", data: { title: "Even&Odd Jumper", image: { url: "https://img01.ztat.net/a.jpg", width: 1800 } } });
  assert.deepEqual(p, { image: "https://img01.ztat.net/a.jpg", title: "Even&Odd Jumper" });
});

test("Microlink answer: block pages, failures, placeholders and tiny logos give nothing useful", () => {
  assert.equal(readAnswer({ status: "success", data: { title: "Access Denied", image: null } }), null);
  assert.equal(readAnswer({ status: "success", data: { title: "Just a moment...", image: { url: "https://x.com/a.jpg" } } }), null);
  assert.equal(readAnswer({ status: "fail" }), null);
  assert.deepEqual(readAnswer({ status: "success", data: { title: "Ceas", image: { url: "https://s.md/logo.png", width: 64 } } }), { image: null, title: "Ceas" });
  assert.deepEqual(readAnswer({ status: "success", data: { title: "Rochie", image: { url: "https://s-static.ak.fbcdn.net/images/devsite/attachment_blank.png" } } }), { image: null, title: "Rochie" });
});
