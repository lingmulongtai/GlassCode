import { describe, expect, it } from "vite-plus/test";

import { parsePptxBuffer, parsePptxFromEntries, PPTX_MAX_BYTES } from "./pptxParser";

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let value = i;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[i] = value >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = CRC32_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildStoreZip(
  entries: ReadonlyArray<readonly [string, string | Uint8Array]>,
): ArrayBuffer {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const [name, rawContent] of entries) {
    const nameBytes = encoder.encode(name);
    const dataBytes = typeof rawContent === "string" ? encoder.encode(rawContent) : rawContent;
    const checksum = crc32(dataBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const localView = new DataView(localHeader.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true);
    localView.setUint16(8, 0, true);
    localView.setUint32(14, checksum, true);
    localView.setUint32(18, dataBytes.length, true);
    localView.setUint32(22, dataBytes.length, true);
    localView.setUint16(26, nameBytes.length, true);
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const centralView = new DataView(centralHeader.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint32(16, checksum, true);
    centralView.setUint32(20, dataBytes.length, true);
    centralView.setUint32(24, dataBytes.length, true);
    centralView.setUint16(28, nameBytes.length, true);
    centralView.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, dataBytes);
    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, centralSize, true);
  eocdView.setUint32(16, offset, true);

  const totalLength = offset + centralSize + eocd.length;
  const output = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    output.set(part, cursor);
    cursor += part.length;
  }
  return output.buffer;
}

// Valid 2x3 PNG header bytes with signature + IHDR chunk.
const SAMPLE_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x03, 0x08, 0x06, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00,
]);

describe("parsePptxBuffer", () => {
  it("parses presentation order, Japanese text, bullets, embedded PNG image, table, and speaker notes", async () => {
    const pptx = buildStoreZip([
      [
        "ppt/presentation.xml",
        `<?xml version="1.0" encoding="UTF-8"?>
        <p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                        xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
          <p:sldIdLst>
            <p:sldId id="256" r:id="rId2"/>
            <p:sldId id="257" r:id="rId1"/>
          </p:sldIdLst>
          <p:sldSz cx="12192000" cy="6858000"/>
        </p:presentation>`,
      ],
      [
        "ppt/_rels/presentation.xml.rels",
        `<?xml version="1.0" encoding="UTF-8"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Target="slides/slide1.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Id="rId1"/>
          <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>
        </Relationships>`,
      ],
      [
        "ppt/slides/slide2.xml",
        `<?xml version="1.0" encoding="UTF-8"?>
        <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
               xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
               xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
          <p:cSld>
            <p:spTree>
              <p:sp>
                <p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr>
                <p:txBody>
                  <a:p><a:r><a:t>四半期レビュー &amp; 計画 &#x1F680;</a:t></a:r></a:p>
                </p:txBody>
              </p:sp>
              <p:sp>
                <p:nvSpPr><p:cNvPr id="3" name="Subtitle"/><p:nvPr><p:ph type="subTitle"/></p:nvPr></p:nvSpPr>
                <p:txBody>
                  <a:p><a:r><a:t>GlassCode モバイル発表資料</a:t></a:r></a:p>
                </p:txBody>
              </p:sp>
              <p:sp>
                <p:nvSpPr><p:cNvPr id="4" name="Content"/><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr>
                <p:txBody>
                  <a:p><a:pPr lvl="0"/><a:r><a:t>主要トピック &lt;Q4&gt;</a:t></a:r></a:p>
                  <a:p><a:pPr lvl="1"><a:buChar char="•"/></a:pPr><a:r><a:t>サブ項目</a:t></a:r><a:br/><a:r><a:t>2行目</a:t></a:r></a:p>
                  <a:p><a:pPr lvl="0"><a:buNone/></a:pPr><a:r><a:t>箇条書きなしメモ</a:t></a:r></a:p>
                </p:txBody>
              </p:sp>
              <p:sp>
                <p:nvSpPr><p:cNvPr id="5" name="Slide Number"/><p:nvPr><p:ph type="sldNum"/></p:nvPr></p:nvSpPr>
                <p:txBody><a:p><a:r><a:t>1</a:t></a:r></a:p></p:txBody>
              </p:sp>
              <p:pic>
                <p:nvPicPr><p:cNvPr id="6" name="Picture 1" descr="アーキテクチャ図"/></p:nvPicPr>
                <p:blipFill><a:blip r:embed="rIdImg"/></p:blipFill>
              </p:pic>
              <p:pic>
                <p:nvPicPr><p:cNvPr id="7" name="External"/></p:nvPicPr>
                <p:blipFill><a:blip r:embed="rIdExt"/></p:blipFill>
              </p:pic>
              <p:pic>
                <p:nvPicPr><p:cNvPr id="8" name="Traversal"/></p:nvPicPr>
                <p:blipFill><a:blip r:embed="rIdTrav"/></p:blipFill>
              </p:pic>
            </p:spTree>
          </p:cSld>
        </p:sld>`,
      ],
      [
        "ppt/slides/_rels/slide2.xml.rels",
        `<?xml version="1.0" encoding="UTF-8"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rIdImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/chart.png"/>
          <Relationship Id="rIdExt" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="https://evil.example/a.png" TargetMode="External"/>
          <Relationship Id="rIdTrav" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../../../../etc/passwd.png"/>
          <Relationship Id="rIdNote" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/>
        </Relationships>`,
      ],
      ["ppt/media/chart.png", SAMPLE_PNG],
      [
        "ppt/notesSlides/notesSlide1.xml",
        `<?xml version="1.0" encoding="UTF-8"?>
        <p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                 xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
          <p:cSld>
            <p:spTree>
              <p:sp>
                <p:nvSpPr><p:nvPr><p:ph type="sldNum"/></p:nvPr></p:nvSpPr>
                <p:txBody><a:p><a:r><a:t>1</a:t></a:r></a:p></p:txBody>
              </p:sp>
              <p:sp>
                <p:nvSpPr><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr>
                <p:txBody>
                  <a:p><a:r><a:t>最初にデモを見せる。</a:t></a:r></a:p>
                  <a:p><a:r><a:t>質問タイムは5分。</a:t></a:r></a:p>
                </p:txBody>
              </p:sp>
            </p:spTree>
          </p:cSld>
        </p:notes>`,
      ],
      [
        "ppt/slides/slide1.xml",
        `<?xml version="1.0" encoding="UTF-8"?>
        <p:sld show="0" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
               xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
          <p:cSld>
            <p:spTree>
              <p:sp>
                <p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
                <p:txBody><a:p><a:r><a:t>KPI 比較</a:t></a:r></a:p></p:txBody>
              </p:sp>
              <p:graphicFrame>
                <a:graphic>
                  <a:graphicData>
                    <a:tbl>
                      <a:tr>
                        <a:tc><a:txBody><a:p><a:r><a:t>指標</a:t></a:r></a:p></a:txBody></a:tc>
                        <a:tc><a:txBody><a:p><a:r><a:t>結果</a:t></a:r></a:p></a:txBody></a:tc>
                      </a:tr>
                      <a:tr>
                        <a:tc><a:txBody><a:p><a:r><a:t>FPS</a:t></a:r></a:p></a:txBody></a:tc>
                        <a:tc><a:txBody><a:p><a:r><a:t>60</a:t></a:r></a:p></a:txBody></a:tc>
                      </a:tr>
                    </a:tbl>
                  </a:graphicData>
                </a:graphic>
              </p:graphicFrame>
            </p:spTree>
          </p:cSld>
        </p:sld>`,
      ],
    ]);

    const deck = await parsePptxBuffer(pptx);
    expect(deck.aspectRatio).toBeCloseTo(16 / 9, 4);
    expect(deck.totalSlideCount).toBe(2);
    expect(deck.truncatedSlides).toBe(false);
    expect(deck.slides).toHaveLength(2);

    const [first, second] = deck.slides;
    expect(first?.number).toBe(1);
    expect(first?.hidden).toBe(false);
    expect(first?.title).toBe("四半期レビュー & 計画 🚀");
    expect(first?.subtitle).toBe("GlassCode モバイル発表資料");
    expect(first?.paragraphs.map(({ text, level, bullet }) => ({ text, level, bullet }))).toEqual([
      { text: "主要トピック <Q4>", level: 0, bullet: true },
      { text: "サブ項目\n2行目", level: 1, bullet: true },
      { text: "箇条書きなしメモ", level: 0, bullet: false },
    ]);
    expect(first?.images).toHaveLength(1);
    expect(first?.images[0]?.mimeType).toBe("image/png");
    expect(first?.images[0]?.uri.startsWith("data:image/png;base64,")).toBe(true);
    expect(first?.images[0]?.alt).toBe("アーキテクチャ図");
    expect(first?.images[0]?.width).toBe(2);
    expect(first?.images[0]?.height).toBe(3);
    expect(first?.notes).toBe("最初にデモを見せる。\n質問タイムは5分。");

    expect(second?.number).toBe(2);
    expect(second?.hidden).toBe(true);
    expect(second?.title).toBe("KPI 比較");
    expect(second?.tables).toHaveLength(1);
    expect(second?.tables[0]?.rows.map((row) => row.cells.map((cell) => cell.text))).toEqual([
      ["指標", "結果"],
      ["FPS", "60"],
    ]);
  });

  it("falls back to numeric slide sorting when presentation.xml is absent", async () => {
    const pptx = buildStoreZip([
      [
        "ppt/slides/slide10.xml",
        `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
          <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Slide Ten</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
        </p:sld>`,
      ],
      [
        "ppt/slides/slide2.xml",
        `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
          <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Slide Two</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
        </p:sld>`,
      ],
    ]);

    const deck = await parsePptxBuffer(pptx);
    expect(deck.aspectRatio).toBeCloseTo(16 / 9, 4);
    expect(deck.slides.map((slide) => slide.title)).toEqual(["Slide Two", "Slide Ten"]);
  });

  it("rejects malformed non-ZIP payloads and oversized files safely", async () => {
    const garbage = new TextEncoder().encode("not a pptx archive").buffer;
    await expect(parsePptxBuffer(garbage)).rejects.toThrow();

    const oversized = new ArrayBuffer(PPTX_MAX_BYTES + 1);
    await expect(parsePptxBuffer(oversized)).rejects.toThrow(/100 MB/);
  });

  it("rejects valid ZIP archives that contain no slides", async () => {
    const emptyDeck = buildStoreZip([["[Content_Types].xml", "<Types/>"]]);
    await expect(parsePptxBuffer(emptyDeck)).rejects.toThrow(/readable slides/i);
  });
});

describe("parsePptxFromEntries", () => {
  it("parses pre-extracted XML entries and disk file:// media URIs with slide order, tables, notes, and hidden flags", () => {
    const deck = parsePptxFromEntries({
      xmlEntries: {
        "PPT/Presentation.xml": `<?xml version="1.0" encoding="UTF-8"?>
          <p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                          xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
            <p:sldIdLst>
              <p:sldId id="256" r:id="rIdSecond"/>
              <p:sldId id="257" r:id="rIdFirst"/>
            </p:sldIdLst>
            <p:sldSz cx="9144000" cy="6858000"/>
          </p:presentation>`,
        "ppt/_rels/presentation.xml.rels": `<?xml version="1.0" encoding="UTF-8"?>
          <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
            <Relationship Id="rIdFirst" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
            <Relationship Id="rIdSecond" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>
          </Relationships>`,
        "ppt/slides/slide2.xml": `<?xml version="1.0" encoding="UTF-8"?>
          <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                 xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
                 xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
            <p:cSld>
              <p:spTree>
                <p:sp>
                  <p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
                  <p:txBody><a:p><a:r><a:t>大規模スライド資料</a:t></a:r></a:p></p:txBody>
                </p:sp>
                <p:sp>
                  <p:nvSpPr><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr>
                  <p:txBody>
                    <a:p><a:r><a:t>ネイティブ展開で省メモリ</a:t></a:r></a:p>
                  </p:txBody>
                </p:sp>
                <p:pic>
                  <p:nvPicPr><p:cNvPr id="4" name="Hero" descr="構成図"/></p:nvPicPr>
                  <p:blipFill><a:blip r:embed="rIdImg"/></p:blipFill>
                </p:pic>
                <p:pic>
                  <p:nvPicPr><p:cNvPr id="5" name="External"/></p:nvPicPr>
                  <p:blipFill><a:blip r:embed="rIdExt"/></p:blipFill>
                </p:pic>
              </p:spTree>
            </p:cSld>
          </p:sld>`,
        "ppt/slides/_rels/slide2.xml.rels": `<?xml version="1.0" encoding="UTF-8"?>
          <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
            <Relationship Id="rIdImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/diagram.jpg"/>
            <Relationship Id="rIdExt" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="https://example.invalid/pic.jpg" TargetMode="External"/>
            <Relationship Id="rIdNote" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide2.xml"/>
          </Relationships>`,
        "ppt/notesSlides/notesSlide2.xml": `<?xml version="1.0" encoding="UTF-8"?>
          <p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                   xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
            <p:cSld><p:spTree>
              <p:sp>
                <p:nvSpPr><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr>
                <p:txBody><a:p><a:r><a:t>300MBデッキでも高速表示</a:t></a:r></a:p></p:txBody>
              </p:sp>
            </p:spTree></p:cSld>
          </p:notes>`,
        "ppt/slides/slide1.xml": `<?xml version="1.0" encoding="UTF-8"?>
          <p:sld show="false" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                 xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
            <p:cSld>
              <p:spTree>
                <p:sp>
                  <p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
                  <p:txBody><a:p><a:r><a:t>付録テーブル</a:t></a:r></a:p></p:txBody>
                </p:sp>
                <p:graphicFrame><a:graphic><a:graphicData>
                  <a:tbl>
                    <a:tr>
                      <a:tc><a:txBody><a:p><a:r><a:t>項目</a:t></a:r></a:p></a:txBody></a:tc>
                      <a:tc><a:txBody><a:p><a:r><a:t>値</a:t></a:r></a:p></a:txBody></a:tc>
                    </a:tr>
                    <a:tr>
                      <a:tc><a:txBody><a:p><a:r><a:t>メモリ</a:t></a:r></a:p></a:txBody></a:tc>
                      <a:tc><a:txBody><a:p><a:r><a:t>8 MB</a:t></a:r></a:p></a:txBody></a:tc>
                    </a:tr>
                  </a:tbl>
                </a:graphicData></a:graphic></p:graphicFrame>
              </p:spTree>
            </p:cSld>
          </p:sld>`,
      },
      mediaEntries: {
        "ppt/media/diagram.jpg": {
          uri: "file:///cache/pptx/img_0.jpg",
          mimeType: "image/jpeg",
          width: 1600,
          height: 900,
        },
      },
    });

    expect(deck.aspectRatio).toBeCloseTo(4 / 3, 4);
    expect(deck.totalSlideCount).toBe(2);
    expect(deck.truncatedSlides).toBe(false);
    expect(deck.slides).toHaveLength(2);

    const [first, second] = deck.slides;
    expect(first?.number).toBe(1);
    expect(first?.hidden).toBe(false);
    expect(first?.title).toBe("大規模スライド資料");
    expect(first?.paragraphs.map((p) => p.text)).toEqual(["ネイティブ展開で省メモリ"]);
    expect(first?.images).toEqual([
      {
        id: "s1-img-0-rIdImg",
        uri: "file:///cache/pptx/img_0.jpg",
        mimeType: "image/jpeg",
        alt: "構成図",
        width: 1600,
        height: 900,
      },
    ]);
    expect(first?.notes).toBe("300MBデッキでも高速表示");

    expect(second?.number).toBe(2);
    expect(second?.hidden).toBe(true);
    expect(second?.title).toBe("付録テーブル");
    expect(second?.tables[0]?.rows.map((row) => row.cells.map((cell) => cell.text))).toEqual([
      ["項目", "値"],
      ["メモリ", "8 MB"],
    ]);
  });

  it("respects abort signals and rejects empty entry maps", () => {
    const controller = new AbortController();
    controller.abort();
    expect(() =>
      parsePptxFromEntries(
        {
          xmlEntries: {
            "ppt/slides/slide1.xml": "<p:sld/>",
          },
          mediaEntries: {},
        },
        { signal: controller.signal },
      ),
    ).toThrow();

    expect(() => parsePptxFromEntries({ xmlEntries: {}, mediaEntries: {} })).toThrow(
      /readable slides/i,
    );
  });
});
