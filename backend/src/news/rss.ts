// Minimal RSS 2.0 item parser for the news aggregator; see /platform/services/news-aggregator/.
export interface RssItem {
  title?: string;
  link?: string;
  pubDate?: string;
  guid?: string;
  description?: string;
}

const NAMED_ENTITIES = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
]);

function codePointOf(name: string): number {
  const hex = /^#x/i.test(name);
  return Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
}

function decodeNumeric(entity: string, name: string): string {
  const code = codePointOf(name);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
}

function decodeEntity(entity: string, name: string): string {
  return name.startsWith("#") ? decodeNumeric(entity, name) : (NAMED_ENTITIES.get(name) ?? entity);
}

// One pass, so "&amp;lt;" decodes to "&lt;" and is never decoded twice.
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, decodeEntity);
}

export function extractTag(xml: string, tag: string): string | undefined {
  const m = xml.match(
    new RegExp(`<${tag}(?:\\s[^>]*)?>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${tag}>`, "i")
  );
  return m ? decodeEntities(m[1]).trim() : undefined;
}

export function parseRss(xml: string): RssItem[] {
  const blocks = [...xml.matchAll(/<item[\s>]([\s\S]*?)<\/item>/gi)].map((m) => m[1]);
  return blocks.map((block) => {
    const fbMatch = block.match(/<feedburner:origLink>([^<]+)<\/feedburner:origLink>/i);
    return {
      title: extractTag(block, "title"),
      link: extractTag(block, "link") ?? fbMatch?.[1],
      pubDate: extractTag(block, "pubDate") ?? extractTag(block, "dc:date"),
      guid: extractTag(block, "guid"),
      description: extractTag(block, "description"),
    };
  });
}
