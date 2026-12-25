import { test } from "#veta/test";
import { assertEquals } from "#veta/test-assert";
import { decodeEntities, extractTag, parseRss } from "../news/rss.ts";

test("[news-rss] extractTag reads plain, attributed and CDATA tags", () => {
  assertEquals(extractTag("<title>Plain title</title>", "title"), "Plain title");
  assertEquals(extractTag('<guid isPermaLink="false">g-1</guid>', "guid"), "g-1");
  assertEquals(
    extractTag("<title><![CDATA[Fed holds & waits]]></title>", "title"),
    "Fed holds & waits"
  );
  assertEquals(extractTag("<dc:date>2026-12-25</dc:date>", "dc:date"), "2026-12-25");
  assertEquals(extractTag("<linkage>x</linkage>", "link"), undefined);
  assertEquals(extractTag("<title>no close", "title"), undefined);
});

test("[news-rss] entities decode once, never twice", () => {
  assertEquals(
    decodeEntities("AT&amp;T &lt;b&gt; &quot;up&quot; &apos;5%&apos;"),
    `AT&T <b> "up" '5%'`
  );
  assertEquals(decodeEntities("&amp;lt;script&amp;gt;"), "&lt;script&gt;");
  assertEquals(
    decodeEntities("&#169; Dow Jones &#x2014; &#8217;"),
    "\u00a9 Dow Jones \u2014 \u2019"
  );
  assertEquals(decodeEntities("&unknown; &#0; &#xFFFFFFF;"), "&unknown; &#0; &#xFFFFFFF;");
  assertEquals(decodeEntities("&constructor; &toString;"), "&constructor; &toString;");
});

test("[news-rss] parseRss reads every item of a feed", () => {
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Feed</title>
    <item>
      <title>Israel stocks lower at close of trade; TA 35 down 0.82%</title>
      <pubDate>2026-12-25 15:55:04</pubDate>
      <link>https://example.com/news/1</link>
    </item>
    <item>
      <title><![CDATA[Tech is 40% of the market]]></title>
      <description>Concentration &amp; risk</description>
      <feedburner:origLink>https://example.com/news/2</feedburner:origLink>
      <guid isPermaLink="false">n-2</guid>
      <dc:date>2026-12-25T10:00:00Z</dc:date>
    </item>
  </channel></rss>`;
  assertEquals(parseRss(xml), [
    {
      title: "Israel stocks lower at close of trade; TA 35 down 0.82%",
      link: "https://example.com/news/1",
      pubDate: "2026-12-25 15:55:04",
      guid: undefined,
      description: undefined,
    },
    {
      title: "Tech is 40% of the market",
      link: "https://example.com/news/2",
      pubDate: "2026-12-25T10:00:00Z",
      guid: "n-2",
      description: "Concentration & risk",
    },
  ]);
  assertEquals(parseRss("<rss><channel></channel></rss>"), []);
});
