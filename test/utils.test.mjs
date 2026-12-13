import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const utils = require("../src/shared/utils.js");

test("getYouTubeVideoId parses watch, shorts, live, embed, mobile, and youtu.be URLs", () => {
  assert.equal(
    utils.getYouTubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
    "dQw4w9WgXcQ",
  );
  assert.equal(
    utils.getYouTubeVideoId("https://m.youtube.com/watch?v=abc_123&t=45s"),
    "abc_123",
  );
  assert.equal(
    utils.getYouTubeVideoId(
      "https://www.youtube.com/shorts/shortId99?feature=share",
    ),
    "shortId99",
  );
  assert.equal(
    utils.getYouTubeVideoId("https://www.youtube.com/live/liveId42"),
    "liveId42",
  );
  assert.equal(
    utils.getYouTubeVideoId("https://www.youtube-nocookie.com/embed/emb01"),
    "emb01",
  );
  assert.equal(
    utils.getYouTubeVideoId("https://youtu.be/shortLink1?si=xyz"),
    "shortLink1",
  );
  assert.equal(
    utils.getYouTubeVideoId("https://example.com/watch?v=123"),
    null,
  );
  assert.equal(
    utils.getYouTubeVideoId(
      "https://www.youtube.com/results?search_query=test",
    ),
    null,
  );
  assert.equal(utils.getYouTubeVideoId("not-a-url"), null);
});

test("getCanonicalYouTubeUrl returns canonical watch URL", () => {
  assert.equal(
    utils.getCanonicalYouTubeUrl("https://www.youtube.com/shorts/abc123"),
    "https://www.youtube.com/watch?v=abc123",
  );
  assert.equal(utils.getCanonicalYouTubeUrl("https://example.com"), null);
});

test("parseCaptionBody handles json3, xml with double-encoded entities, and WebVTT", () => {
  const json3 = JSON.stringify({
    events: [
      { segs: [{ utf8: "Hello " }, { utf8: "world\u200b" }] },
      { segs: [{ utf8: "\n" }] },
      { segs: [{ utf8: "Second line." }] },
    ],
  });
  assert.equal(utils.parseCaptionBody(json3), "Hello world Second line.");

  const xml =
    '<transcript><text start="0">Tom &amp;amp; Jerry &amp;#39;s &mdash; show</text><p><b>Next</b> line</p></transcript>';
  assert.equal(utils.parseCaptionBody(xml), "Tom & Jerry 's — show Next line");

  const vtt = [
    "WEBVTT",
    "Kind: captions",
    "Language: en",
    "",
    "00:00:00.000 --> 00:00:02.000",
    "First line",
    "",
    "00:00:02.000 --> 00:00:04.000",
    "First line",
    "Second <c>line</c>",
  ].join("\n");
  assert.equal(utils.parseCaptionBody(vtt), "First line Second line");
});

test("extractTextFromTranscriptResponse walks both legacy and viewModel shapes", () => {
  const data = {
    actions: [
      {
        segments: [
          {
            transcriptSegmentRenderer: {
              snippet: { runs: [{ text: "Part one " }, { text: "here." }] },
            },
          },
          {
            transcriptSegmentViewModel: {
              snippet: { content: "Part two." },
            },
          },
        ],
      },
    ],
  };
  assert.equal(
    utils.extractTextFromTranscriptResponse(data),
    "Part one here. Part two.",
  );
});

test("selectBestTrack prioritizes active track, then manual navigator language, then English, then ASR", () => {
  const tracks = [
    { languageCode: "de", kind: "asr", vssId: "a.de" },
    { languageCode: "en", vssId: ".en" },
    { languageCode: "fr", vssId: ".fr" },
  ];
  assert.equal(
    utils.selectBestTrack(tracks, { vssId: "a.de" }, "en-US").vssId,
    "a.de",
  );
  assert.equal(utils.selectBestTrack(tracks, null, "fr-FR").vssId, ".fr");
  assert.equal(utils.selectBestTrack(tracks, null, "ja-JP").vssId, ".en");
});

test("cleanModelHtml strips full and partial markdown code fences", () => {
  assert.equal(
    utils.cleanModelHtml("```html\n<p>Hello</p>\n```"),
    "<p>Hello</p>",
  );
  assert.equal(utils.cleanModelHtml("```\n<p>Hi</p>\n```"), "<p>Hi</p>");
  assert.equal(
    utils.cleanModelHtml("```html\n<p>Streaming", true),
    "<p>Streaming",
  );
  assert.equal(utils.cleanModelHtml("<p>Plain</p>"), "<p>Plain</p>");
});

test("validateSettings validates required fields and URL protocol", () => {
  assert.deepEqual(
    utils.validateSettings({
      API_KEY: "secret",
      API_URL:
        "https://generativelanguage.googleapis.com/v1beta/models/x:generateContent",
      PROMPT_TEMPLATE: "Summarize $TEXT",
    }),
    [],
  );

  const errs = utils.validateSettings({
    API_KEY: "",
    API_URL: "ftp://example.com",
    PROMPT_TEMPLATE: "No placeholder",
  });
  assert.equal(errs.length, 3);
});

test("buildGeminiRequest uses x-goog-api-key header and derives SSE streaming URL", () => {
  const modern = utils.buildGeminiRequest({
    API_KEY: "my-secret",
    API_URL:
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
  });
  assert.equal(
    modern.url,
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse",
  );
  assert.equal(modern.headers["x-goog-api-key"], "my-secret");
  assert.equal(modern.streaming, true);

  // Legacy stored URL with ?key=$GEMINI_API_KEY gets upgraded to header auth
  const legacy = utils.buildGeminiRequest({
    API_KEY: "my-secret",
    API_URL:
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=$GEMINI_API_KEY",
  });
  assert.equal(legacy.url.includes("my-secret"), false);
  assert.equal(legacy.headers["x-goog-api-key"], "my-secret");
  assert.equal(legacy.streaming, true);

  // Custom proxy endpoint retains custom placeholder substitution
  const custom = utils.buildGeminiRequest({
    API_KEY: "k+1",
    API_URL: "https://proxy.example.com/gemini/$GEMINI_API_KEY/run",
  });
  assert.equal(custom.url, "https://proxy.example.com/gemini/k%2B1/run");
  assert.equal(custom.headers["x-goog-api-key"], undefined);
  assert.equal(custom.streaming, false);
});

test("parseSseChunk splits complete events and keeps incomplete remainder", () => {
  const chunk1 = 'data: {"a":1}\n\ndata: {"b":2}\n\ndata: {"c":';
  const res1 = utils.parseSseChunk(chunk1);
  assert.deepEqual(res1.events, ['{"a":1}', '{"b":2}']);
  assert.equal(res1.remainder, 'data: {"c":');

  const res2 = utils.parseSseChunk(res1.remainder + "3}\n\n");
  assert.deepEqual(res2.events, ['{"c":3}']);
  assert.equal(res2.remainder, "");
});

test("extractGeminiError reports API errors, safety blocks, and HTTP statuses", () => {
  assert.equal(
    utils.extractGeminiError({ error: { message: "Invalid key" } }, 400),
    "API error (400): Invalid key",
  );
  assert.equal(
    utils.extractGeminiError({ promptFeedback: { blockReason: "SAFETY" } }),
    "Request blocked by Gemini safety filters (SAFETY).",
  );
  assert.equal(
    utils.extractGeminiError({ candidates: [{ finishReason: "RECITATION" }] }),
    "Response stopped without text (RECITATION).",
  );
  assert.equal(
    utils.extractGeminiError(null, 502, "Bad Gateway"),
    "HTTP 502 Bad Gateway",
  );
});
