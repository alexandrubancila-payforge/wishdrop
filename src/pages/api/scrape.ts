/**
 * Auto-fill from a product link: fetch the page, find the product photo, name and
 * price (Open Graph, JSON-LD, microdata), copy the photo into R2. When the shop
 * refuses us or no photo comes out, Facebook's link-preview robot reads the page
 * instead (lib/facebook-preview.ts), as it does for links shared on Facebook.
 *
 * Responses: { image_key, image_url, price, title } — image_key/title null when not found;
 * 400 { error: "amazon_blocked" } for Amazon; 422 { error: "blocked" } when the
 * site refuses or the page can't be read.
 */
import type { APIRoute } from "astro";
import { fail, json, readJson, requireUser } from "@/lib/http";
import { imageUrl, isImageType, putImage } from "@/lib/storage";
import { checkImage, flagPhoto, MAX_CHECK_BYTES } from "@/lib/moderation";
import { cleanTitle, fetchPage, imagesFromUrls, parseProduct, UA } from "@/lib/product-page";
import { facebookPreview } from "@/lib/facebook-preview";
import { env } from "cloudflare:workers";

const MAX_IMAGE = 8 * 1024 * 1024;

export const POST: APIRoute = async (ctx) => {
  const user = requireUser(ctx);
  if (user instanceof Response) return user;
  const { url } = await readJson<{ url?: string }>(ctx.request);

  let page: URL;
  try {
    page = new URL(String(url ?? ""));
    if (!/^https?:$/.test(page.protocol)) throw new Error();
  } catch {
    return fail("blocked", 422);
  }
  const isAmazon = (u: string) => /(^|\.)(amazon\.[a-z.]+|amzn\.[a-z]+|a\.co)$/i.test(new URL(u).hostname);

  const got = await fetchPage(page.href);
  const host = new URL(got.url).hostname;
  const meta = got.html ? parseProduct(got.html, host, got.url) : { images: [] as string[], price: null, title: null };
  // Photos in the links themselves come first when the page is closed to us (Temu share links).
  const candidates = [...new Set([...meta.images, ...imagesFromUrls(got.hops)])];

  let image_key: string | null = null;
  let title = meta.title;
  // The first photo that downloads and passes the check; a few tries at most.
  for (const src of candidates.slice(0, 4)) {
    try {
      image_key = await copyImage(src, got.url, user.id, ctx.url.origin);
      break;
    } catch {}
  }

  // No photo yet: ask Facebook's preview robot, which shops let in.
  if (!image_key) {
    const preview = await facebookPreview(got.url, env.FB_APP_TOKEN);
    if (preview) {
      title ??= cleanTitle(preview.title, host);
      if (preview.image) {
        try {
          image_key = await copyImage(preview.image, got.url, user.id, ctx.url.origin);
        } catch {}
      }
    }
  }

  if (!image_key && !title && (!got.html || isAmazon(got.url))) {
    return isAmazon(got.url) ? fail("amazon_blocked", 400) : fail("blocked", 422);
  }
  return json({ image_key, image_url: image_key ? imageUrl(image_key) : null, price: meta.price, title });
};

/** The page's product photo, stored as our own copy after the automatic check (a refused photo leaves the gift without one). */
async function copyImage(src: string, referer: string, userId: string, origin: string) {
  const get = (withReferer: boolean) =>
    fetch(src, {
      headers: {
        "user-agent": UA,
        accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
        ...(withReferer ? { referer } : {}),
      },
      signal: AbortSignal.timeout(9000),
    });
  let res = await get(true);
  // Some image hosts refuse a foreign referer; try once without.
  if (res.status === 403 || res.status === 401) res = await get(false);
  if (!res.ok) throw new Error("not an image");
  const body = await res.arrayBuffer();
  const type = imageType(res.headers.get("content-type"), body);
  if (!type) throw new Error("not an image");
  if (body.byteLength > MAX_IMAGE || body.byteLength < 500) throw new Error("bad size");
  const { verdict } = body.byteLength <= MAX_CHECK_BYTES ? await checkImage(body) : { verdict: "review" as const };
  if (verdict === "block") throw new Error("refused by the photo check");
  const key = await putImage(body, type);
  if (verdict === "review") await flagPhoto(userId, key, origin);
  return key;
}

/** The image type from the header, or from the first bytes when a CDN says "octet-stream". */
function imageType(header: string | null, body: ArrayBuffer) {
  const type = (header ?? "").split(";")[0].trim().toLowerCase();
  if (isImageType(type)) return type;
  const b = new Uint8Array(body.slice(0, 16));
  const ascii = String.fromCharCode(...b);
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b[0] === 0x89 && ascii.slice(1, 4) === "PNG") return "image/png";
  if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") return "image/webp";
  if (ascii.startsWith("GIF8")) return "image/gif";
  if (ascii.slice(4, 12) === "ftypavif") return "image/avif";
  return null;
}
