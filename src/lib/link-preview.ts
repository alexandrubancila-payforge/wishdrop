/**
 * Second try for product links whose shop refuses our server (Zalando, 999.md…):
 * Microlink (microlink.io) opens the page in a real browser on their side and
 * returns its title and main photo. Only called when our own reading found no photo.
 *
 * With the MICROLINK_API_KEY secret it uses the key's plan (free key: 25 links a
 * day; Pro also reads shops that need a proxy, like Sephora and H&M). Without a
 * key it falls back to the anonymous API, which allows only a handful a day.
 */
import { SKIP_IMAGE } from "./product-page";

export type Preview = { image: string | null; title: string | null };

/** Titles of "you're blocked" pages, which are not the product's name. */
const BLOCKED_TITLE = /access denied|attention required|just a moment|are you a robot|robot check|captcha|forbidden|security check|verify you are human|page not found|^\s*(403|404|error)\b/i;

type Answer = {
  status?: string;
  data?: { title?: string | null; image?: { url?: string; width?: number } | null };
};

/** `key`: the MICROLINK_API_KEY secret, if set. */
export async function linkPreview(url: string, key?: string): Promise<Preview | null> {
  const api = new URL(key ? "https://pro.microlink.io/" : "https://api.microlink.io/");
  api.searchParams.set("url", url);
  try {
    const res = await fetch(api, { headers: key ? { "x-api-key": key } : {}, signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    return readAnswer((await res.json()) as Answer);
  } catch {
    return null;
  }
}

/** Title and photo from Microlink's answer, leaving out block pages, placeholders and tiny logos. */
export function readAnswer(body: Answer): Preview | null {
  if (body.status !== "success" || !body.data) return null;
  const rawTitle = body.data.title?.trim() || null;
  if (rawTitle && BLOCKED_TITLE.test(rawTitle)) return null;
  const img = body.data.image;
  const image = img?.url && /^https?:\/\//.test(img.url) && !SKIP_IMAGE.test(img.url) && !(img.width && img.width < 120) ? img.url : null;
  if (!image && !rawTitle) return null;
  return { image, title: rawTitle };
}
