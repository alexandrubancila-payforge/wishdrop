/**
 * Second try for product links whose shop refuses our server (Douglas, Sephora…):
 * shops let the link-preview robots of the big platforms in, so we ask Facebook's
 * official Graph API to read the link with its robot and give us the page's
 * title and photo (the same thing its Sharing Debugger shows).
 *
 * Needs the FB_APP_TOKEN secret: "APP_ID|APP_SECRET" of a Facebook developer app.
 * Without it this step is skipped.
 */
import { SKIP_IMAGE } from "./product-page";

export type Preview = { image: string | null; title: string | null };

/** Titles of "you're blocked" pages, which are not the product's name. */
const BLOCKED_TITLE = /access denied|attention required|just a moment|are you a robot|robot check|captcha|forbidden|security check|verify you are human|page not found|^\s*(403|404|error)\b/i;

type Answer = { title?: string | null; image?: { url?: string; width?: number }[] | null; error?: unknown };

export async function facebookPreview(url: string, token: string | undefined): Promise<Preview | null> {
  if (!token) return null;
  const api = new URL("https://graph.facebook.com/v22.0/");
  api.searchParams.set("id", url);
  api.searchParams.set("scrape", "true");
  api.searchParams.set("access_token", token);
  try {
    const res = await fetch(api, { method: "POST", signal: AbortSignal.timeout(15000) });
    if (!res.ok) {
      console.log("facebook preview", res.status, (await res.text()).slice(0, 200));
      return null;
    }
    return readAnswer((await res.json()) as Answer);
  } catch {
    return null;
  }
}

/** Title and photo from the Graph API's answer, leaving out block pages, placeholders and tiny logos. */
export function readAnswer(body: Answer): Preview | null {
  if (!body || body.error) return null;
  const title = body.title?.trim() || null;
  if (title && BLOCKED_TITLE.test(title)) return null;
  const img = (body.image ?? []).find((i) => i?.url && /^https?:\/\//.test(i.url) && !SKIP_IMAGE.test(i.url) && !(i.width && i.width < 120));
  const image = img?.url ?? null;
  if (!image && !title) return null;
  return { image, title };
}
