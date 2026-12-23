import { describe, expect, it } from "vite-plus/test";

import {
  parsePptxBuffer,
  parsePptxFromEntries,
  parsePptxSceneFromBuffer,
  parsePptxSceneFromExtractedPackage,
  PPTX_MAX_BYTES,
  type PptxPictureElement,
  type PptxShapeElement,
  type PptxTableElement,
  type PptxVideoElement,
} from "./pptxParser";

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

describe("parsePptxSceneFromBuffer & parsePptxSceneFromExtractedPackage", () => {
  const THEME_XML = `<?xml version="1.0" encoding="UTF-8"?>
    <a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="CustomTheme">
      <a:themeElements>
        <a:clrScheme name="Custom">
          <a:dk1><a:srgbClr val="101828"/></a:dk1>
          <a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
          <a:dk2><a:srgbClr val="1F2937"/></a:dk2>
          <a:lt2><a:srgbClr val="F3F4F6"/></a:lt2>
          <a:accent1><a:srgbClr val="2563EB"/></a:accent1>
          <a:accent2><a:srgbClr val="F97316"/></a:accent2>
          <a:accent3><a:srgbClr val="10B981"/></a:accent3>
          <a:accent4><a:srgbClr val="EAB308"/></a:accent4>
          <a:accent5><a:srgbClr val="8B5CF6"/></a:accent5>
          <a:accent6><a:srgbClr val="EC4899"/></a:accent6>
          <a:hlink><a:srgbClr val="2563EB"/></a:hlink>
          <a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink>
        </a:clrScheme>
        <a:fontScheme name="CustomFonts">
          <a:majorFont><a:latin typeface="Inter Display"/><a:ea typeface="Noto Sans JP"/></a:majorFont>
          <a:minorFont><a:latin typeface="Inter"/><a:ea typeface="Noto Sans JP"/></a:minorFont>
        </a:fontScheme>
        <a:fmtScheme name="CustomFmt">
          <a:fillStyleLst>
            <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
          </a:fillStyleLst>
          <a:lnStyleLst>
            <a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>
          </a:lnStyleLst>
          <a:bgFillStyleLst>
            <a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
          </a:bgFillStyleLst>
        </a:fmtScheme>
      </a:themeElements>
    </a:theme>`;

  const MASTER_XML = `<?xml version="1.0" encoding="UTF-8"?>
    <p:sldMaster xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                 xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
                 xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <p:cSld>
        <p:bg>
          <p:bgPr>
            <a:gradFill>
              <a:gsLst>
                <a:gs pos="0"><a:schemeClr val="dk2"/></a:gs>
                <a:gs pos="100000"><a:srgbClr val="0F172A"/></a:gs>
              </a:gsLst>
              <a:lin ang="2700000"/>
            </a:gradFill>
          </p:bgPr>
        </p:bg>
        <p:spTree>
          <p:sp>
            <p:nvSpPr><p:cNvPr id="100" name="Master Badge"/><p:nvPr/></p:nvSpPr>
            <p:spPr>
              <a:xfrm><a:off x="0" y="0"/><a:ext cx="12192000" cy="95250"/></a:xfrm>
              <a:prstGeom prst="rect"/>
              <a:solidFill><a:schemeClr val="accent1"/></a:solidFill>
            </p:spPr>
          </p:sp>
          <p:sp>
            <p:nvSpPr><p:cNvPr id="101" name="Master Title Placeholder"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
            <p:spPr>
              <a:xfrm><a:off x="952500" y="476250"/><a:ext cx="10287000" cy="1143000"/></a:xfrm>
              <a:prstGeom prst="rect"/>
            </p:spPr>
          </p:sp>
        </p:spTree>
      </p:cSld>
      <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2"
                accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6"
                hlink="hlink" folHlink="folHlink"/>
      <p:txStyles>
        <p:titleStyle>
          <a:lvl1pPr algn="ctr">
            <a:defRPr sz="4000" b="1">
              <a:solidFill><a:schemeClr val="lt1"/></a:solidFill>
              <a:latin typeface="+mj-lt"/>
            </a:defRPr>
          </a:lvl1pPr>
        </p:titleStyle>
        <p:bodyStyle>
          <a:lvl1pPr algn="l">
            <a:buChar char="•"/>
            <a:defRPr sz="2000">
              <a:solidFill><a:schemeClr val="lt2"/></a:solidFill>
              <a:latin typeface="+mn-lt"/>
            </a:defRPr>
          </a:lvl1pPr>
        </p:bodyStyle>
      </p:txStyles>
    </p:sldMaster>`;

  const LAYOUT_XML = `<?xml version="1.0" encoding="UTF-8"?>
    <p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                 xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
                 xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <p:cSld>
        <p:spTree>
          <p:sp>
            <p:nvSpPr><p:cNvPr id="200" name="Layout Divider"/><p:nvPr/></p:nvSpPr>
            <p:spPr>
              <a:xfrm><a:off x="952500" y="1714500"/><a:ext cx="10287000" cy="19050"/></a:xfrm>
              <a:prstGeom prst="rect"/>
              <a:solidFill><a:schemeClr val="accent2"><a:alpha val="50000"/></a:schemeClr></a:solidFill>
            </p:spPr>
          </p:sp>
          <p:sp>
            <p:nvSpPr><p:cNvPr id="201" name="Body Placeholder"/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>
            <p:spPr>
              <a:xfrm><a:off x="952500" y="1905000"/><a:ext cx="9525000" cy="3810000"/></a:xfrm>
              <a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 10000"/></a:avLst></a:prstGeom>
            </p:spPr>
          </p:sp>
        </p:spTree>
      </p:cSld>
    </p:sldLayout>`;

  it("resolves 16:9 / 4:3 dimensions, theme colors with lumMod/tint/alpha, gradient & image backgrounds, and master/layout inheritance", async () => {
    const pptx16x9 = buildStoreZip([
      [
        "ppt/presentation.xml",
        `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                         xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
          <p:sldIdLst>
            <p:sldId id="256" r:id="rId1"/>
            <p:sldId id="257" r:id="rId2"/>
          </p:sldIdLst>
          <p:sldSz cx="12192000" cy="6858000"/>
        </p:presentation>`,
      ],
      [
        "ppt/_rels/presentation.xml.rels",
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
          <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>
        </Relationships>`,
      ],
      ["ppt/theme/theme1.xml", THEME_XML],
      ["ppt/slideMasters/slideMaster1.xml", MASTER_XML],
      [
        "ppt/slideMasters/_rels/slideMaster1.xml.rels",
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rIdTheme" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
        </Relationships>`,
      ],
      ["ppt/slideLayouts/slideLayout1.xml", LAYOUT_XML],
      [
        "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rIdMaster" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
        </Relationships>`,
      ],
      [
        "ppt/slides/slide1.xml",
        `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
                xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
          <p:cSld>
            <p:spTree>
              <p:sp>
                <p:nvSpPr><p:cNvPr id="2" name="Title"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
                <p:spPr/>
                <p:txBody>
                  <a:p><a:r><a:t>Architecture Overview</a:t></a:r></a:p>
                </p:txBody>
              </p:sp>
              <p:sp>
                <p:nvSpPr><p:cNvPr id="3" name="Body"/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>
                <p:spPr>
                  <a:solidFill><a:schemeClr val="accent1"><a:lumMod val="75000"/><a:alpha val="50000"/></a:schemeClr></a:solidFill>
                  <a:ln w="19050"><a:solidFill><a:schemeClr val="accent2"><a:tint val="50000"/></a:schemeClr></a:solidFill><a:prstDash val="dash"/></a:ln>
                </p:spPr>
                <p:txBody>
                  <a:bodyPr anchor="ctr"/>
                  <a:p>
                    <a:pPr lvl="0"/>
                    <a:r><a:rPr i="1" u="sng" strike="sngStrike"/><a:t>Inherited body bullet</a:t></a:r>
                  </a:p>
                </p:txBody>
              </p:sp>
              <p:sp>
                <p:nvSpPr><p:cNvPr id="4" name="Custom Path"/><p:nvPr/></p:nvSpPr>
                <p:spPr>
                  <a:xfrm rot="5400000"><a:off x="952500" y="5715000"/><a:ext cx="1905000" cy="952500"/></a:xfrm>
                  <a:custGeom>
                    <a:pathLst>
                      <a:path w="200" h="100">
                        <a:moveTo><a:pt x="0" y="50"/></a:moveTo>
                        <a:lnTo><a:pt x="100" y="0"/></a:lnTo>
                        <a:cubicBezTo><a:pt x="140" y="0"/><a:pt x="180" y="30"/><a:pt x="200" y="50"/></a:cubicBezTo>
                        <a:quadBezTo><a:pt x="100" y="100"/><a:pt x="0" y="50"/></a:quadBezTo>
                        <a:close/>
                      </a:path>
                    </a:pathLst>
                  </a:custGeom>
                  <a:solidFill><a:prstClr val="gold"/></a:solidFill>
                </p:spPr>
              </p:sp>
            </p:spTree>
          </p:cSld>
        </p:sld>`,
      ],
      [
        "ppt/slides/_rels/slide1.xml.rels",
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rIdLayout" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
        </Relationships>`,
      ],
      [
        "ppt/slides/slide2.xml",
        `<p:sld showMasterSp="0"
                xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
                xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
          <p:cSld>
            <p:bg>
              <p:bgPr>
                <a:blipFill>
                  <a:blip r:embed="rIdBgImg"><a:alphaModFix amt="80000"/></a:blip>
                  <a:srcRect l="10000" t="0" r="10000" b="0"/>
                </a:blipFill>
              </p:bgPr>
            </p:bg>
            <p:spTree>
              <p:sp>
                <p:nvSpPr><p:cNvPr id="10" name="Arrow"/><p:nvPr/></p:nvSpPr>
                <p:spPr>
                  <a:xfrm><a:off x="952500" y="952500"/><a:ext cx="2857500" cy="952500"/></a:xfrm>
                  <a:prstGeom prst="rightArrow"/>
                  <a:solidFill><a:srgbClr val="10B981"/></a:solidFill>
                </p:spPr>
              </p:sp>
            </p:spTree>
          </p:cSld>
        </p:sld>`,
      ],
      [
        "ppt/slides/_rels/slide2.xml.rels",
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rIdLayout" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
          <Relationship Id="rIdBgImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/bg.png"/>
        </Relationships>`,
      ],
      ["ppt/media/bg.png", SAMPLE_PNG],
    ]);

    const deck = await parsePptxSceneFromBuffer(pptx16x9);
    expect(deck.width).toBe(1280);
    expect(deck.height).toBe(720);
    expect(deck.slideCount).toBe(2);

    const slide1 = deck.slides[0]!;
    expect(slide1.background).toEqual({
      kind: "gradient",
      angleDeg: 45,
      stops: [
        { pos: 0, color: "#1f2937" },
        { pos: 1, color: "#0f172a" },
      ],
    });

    // Master decorative badge + layout divider + 3 slide shapes in z-order.
    expect(slide1.elements).toHaveLength(5);
    expect(slide1.elements[0]?.spid).toBe("master-100");
    expect(slide1.elements[1]?.spid).toBe("layout-200");
    const layoutDivider = slide1.elements[1] as PptxShapeElement;
    expect(layoutDivider.fill).toEqual({ kind: "solid", color: "rgba(249, 115, 22, 0.5)" });

    const titleEl = slide1.elements[2] as PptxShapeElement;
    expect(titleEl.spid).toBe("2");
    expect(titleEl.rect).toEqual({ x: 100, y: 50, width: 1080, height: 120 });
    expect(titleEl.textBody?.paragraphs[0]?.align).toBe("center");
    expect(titleEl.textBody?.paragraphs[0]?.runs[0]).toMatchObject({
      text: "Architecture Overview",
      fontSizePt: 40,
      bold: true,
      color: "#ffffff",
      fontFamily: "Inter Display",
    });

    const bodyEl = slide1.elements[3] as PptxShapeElement;
    expect(bodyEl.rect).toEqual({ x: 100, y: 200, width: 1000, height: 400 });
    expect(bodyEl.geometry).toEqual({ kind: "roundRect", cornerRadiusRatio: 0.1 });
    expect(bodyEl.fill.kind).toBe("solid");
    if (bodyEl.fill.kind === "solid") {
      expect(bodyEl.fill.color).toMatch(/^rgba\(\d+, \d+, \d+, 0\.5\)$/);
    }
    expect(bodyEl.stroke).toEqual({ color: "#fcb98b", width: 2, dash: "dash" });
    expect(bodyEl.textBody?.anchor).toBe("center");
    expect(bodyEl.textBody?.paragraphs[0]?.bullet).toBe("•");
    expect(bodyEl.textBody?.paragraphs[0]?.runs[0]).toMatchObject({
      text: "Inherited body bullet",
      fontSizePt: 20,
      italic: true,
      underline: true,
      strike: true,
      color: "#f3f4f6",
      fontFamily: "Inter",
    });

    const customEl = slide1.elements[4] as PptxShapeElement;
    expect(customEl.rotationDeg).toBe(90);
    expect(customEl.fill).toEqual({ kind: "solid", color: "#ffd700" });
    expect(customEl.geometry).toEqual({
      kind: "path",
      viewBoxWidth: 200,
      viewBoxHeight: 100,
      d: "M 0 50 L 100 0 C 140 0 180 30 200 50 Q 100 100 0 50 Z",
      closed: true,
    });

    // Slide 2 has showMasterSp="0" and image background with crop + alpha.
    const slide2 = deck.slides[1]!;
    expect(slide2.background).toMatchObject({
      kind: "image",
      crop: { l: 0.1, t: 0, r: 0.1, b: 0 },
      alpha: 0.8,
    });
    expect(slide2.elements).toHaveLength(1);
    const arrowEl = slide2.elements[0] as PptxShapeElement;
    expect(arrowEl.geometry.kind).toBe("path");
    if (arrowEl.geometry.kind === "path") {
      expect(arrowEl.geometry.preset).toBe("rightArrow");
      expect(arrowEl.geometry.closed).toBe(true);
    }

    // Also verify 4:3 dimensions (960 x 720).
    const deck4x3 = parsePptxSceneFromExtractedPackage({
      xmlEntries: {
        "ppt/presentation.xml": `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldSz cx="9144000" cy="6858000"/></p:presentation>`,
        "ppt/slides/slide1.xml": `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree/></p:cSld></p:sld>`,
      },
      mediaEntries: {},
    });
    expect(deck4x3.width).toBe(960);
    expect(deck4x3.height).toBe(720);
  });

  it("flattens grouped shapes (<p:grpSp>) with coordinate mapping and extracts positioned tables (<a:tbl>)", () => {
    const deck = parsePptxSceneFromExtractedPackage({
      xmlEntries: {
        "ppt/presentation.xml": `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
        "ppt/slides/slide1.xml": `<?xml version="1.0" encoding="UTF-8"?>
          <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                 xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
            <p:cSld>
              <p:spTree>
                <p:grpSp>
                  <p:nvGrpSpPr><p:cNvPr id="50" name="Card Group"/><p:nvPr/></p:nvGrpSpPr>
                  <p:grpSpPr>
                    <a:xfrm>
                      <a:off x="952500" y="952500"/>
                      <a:ext cx="3810000" cy="1905000"/>
                      <a:chOff x="0" y="0"/>
                      <a:chExt cx="1905000" cy="952500"/>
                    </a:xfrm>
                  </p:grpSpPr>
                  <p:sp>
                    <p:nvSpPr><p:cNvPr id="51" name="Scaled Child"/><p:nvPr/></p:nvSpPr>
                    <p:spPr>
                      <a:xfrm><a:off x="190500" y="95250"/><a:ext cx="952500" cy="476250"/></a:xfrm>
                      <a:prstGeom prst="ellipse"/>
                      <a:solidFill><a:srgbClr val="3B82F6"/></a:solidFill>
                    </p:spPr>
                  </p:sp>
                </p:grpSp>
                <p:graphicFrame>
                  <p:nvGraphicFramePr><p:cNvPr id="60" name="Metrics Table"/><p:nvPr/></p:nvGraphicFramePr>
                  <p:xfrm><a:off x="952500" y="3333750"/><a:ext cx="5715000" cy="1905000"/></p:xfrm>
                  <a:graphic>
                    <a:graphicData>
                      <a:tbl>
                        <a:tblPr firstRow="1" bandRow="1"/>
                        <a:tblGrid>
                          <a:gridCol w="1905000"/>
                          <a:gridCol w="3810000"/>
                        </a:tblGrid>
                        <a:tr h="476250">
                          <a:tc gridSpan="2">
                            <a:txBody><a:p><a:r><a:t>Summary</a:t></a:r></a:p></a:txBody>
                            <a:tcPr><a:solidFill><a:srgbClr val="1E293B"/></a:solidFill></a:tcPr>
                          </a:tc>
                          <a:tc hMerge="1"><a:txBody><a:p/></a:txBody></a:tc>
                        </a:tr>
                        <a:tr h="476250">
                          <a:tc><a:txBody><a:p><a:r><a:t>Latency</a:t></a:r></a:p></a:txBody></a:tc>
                          <a:tc><a:txBody><a:p><a:r><a:t>12 ms</a:t></a:r></a:p></a:txBody></a:tc>
                        </a:tr>
                      </a:tbl>
                    </a:graphicData>
                  </a:graphic>
                </p:graphicFrame>
              </p:spTree>
            </p:cSld>
          </p:sld>`,
      },
      mediaEntries: {},
    });

    const slide = deck.slides[0]!;
    expect(slide.elements).toHaveLength(2);

    // Group scales child coordinates by 2x and offsets by (100, 100).
    const groupedShape = slide.elements[0] as PptxShapeElement;
    expect(groupedShape.kind).toBe("shape");
    expect(groupedShape.spid).toBe("51");
    expect(groupedShape.groupSpids).toEqual(["50"]);
    expect(groupedShape.rect).toEqual({ x: 140, y: 120, width: 200, height: 100 });
    expect(groupedShape.geometry).toEqual({ kind: "ellipse" });

    const tableEl = slide.elements[1] as PptxTableElement;
    expect(tableEl.kind).toBe("table");
    expect(tableEl.spid).toBe("60");
    expect(tableEl.rect).toEqual({ x: 100, y: 350, width: 600, height: 200 });
    expect(tableEl.columnWidths).toEqual([200, 400]);
    expect(tableEl.rows).toHaveLength(2);
    expect(tableEl.rows[0]?.height).toBe(50);
    expect(tableEl.rows[0]?.cells[0]).toMatchObject({
      colSpan: 2,
      rowSpan: 1,
      fill: { kind: "solid", color: "#1e293b" },
      text: "Summary",
    });
    expect(tableEl.rows[0]?.cells[1]?.merged).toBe(true);
    expect(tableEl.rows[1]?.cells.map((c) => c.text)).toEqual(["Latency", "12 ms"]);
  });

  it("detects embedded videos (<a:videoFile> + <p14:media>) with poster image, mediaEntryPath, autoPlay, loop, and SVG picture preference", () => {
    const deck = parsePptxSceneFromExtractedPackage({
      xmlEntries: {
        "ppt/presentation.xml": `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
        "ppt/slides/slide1.xml": `<?xml version="1.0" encoding="UTF-8"?>
          <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                 xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
                 xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"
                 xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main"
                 xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
            <p:cSld>
              <p:spTree>
                <p:pic>
                  <p:nvPicPr>
                    <p:cNvPr id="12" name="Product Demo Video" descr="Live capture"/>
                    <p:nvPr>
                      <a:videoFile r:link="rIdVidLink"/>
                      <p:extLst>
                        <p:ext uri="{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}">
                          <p14:media r:embed="rIdVidEmbed"/>
                        </p:ext>
                      </p:extLst>
                    </p:nvPr>
                  </p:nvPicPr>
                  <p:blipFill><a:blip r:embed="rIdPoster"/></p:blipFill>
                  <p:spPr>
                    <a:xfrm><a:off x="952500" y="952500"/><a:ext cx="6096000" cy="3429000"/></a:xfrm>
                    <a:prstGeom prst="rect"/>
                  </p:spPr>
                </p:pic>
                <p:pic>
                  <p:nvPicPr><p:cNvPr id="13" name="Vector Icon"/><p:nvPr/></p:nvPicPr>
                  <p:blipFill>
                    <a:blip r:embed="rIdPngFallback">
                      <a:extLst><a:ext><asvg:svgBlip r:embed="rIdSvg"/></a:ext></a:extLst>
                    </a:blip>
                  </p:blipFill>
                  <p:spPr>
                    <a:xfrm><a:off x="7620000" y="952500"/><a:ext cx="1905000" cy="1905000"/></a:xfrm>
                    <a:prstGeom prst="ellipse"/>
                  </p:spPr>
                </p:pic>
              </p:spTree>
            </p:cSld>
            <p:timing>
              <p:tnLst>
                <p:par>
                  <p:cTn id="1" dur="indefinite" nodeType="tmRoot">
                    <p:childTnLst>
                      <p:video>
                        <p:cMediaNode>
                          <p:cTn id="20" repeatCount="indefinite">
                            <p:stCondLst><p:cond delay="0"/></p:stCondLst>
                          </p:cTn>
                          <p:tgtEl><p:spTgt spid="12"/></p:tgtEl>
                        </p:cMediaNode>
                      </p:video>
                    </p:childTnLst>
                  </p:cTn>
                </p:par>
              </p:tnLst>
            </p:timing>
          </p:sld>`,
        "ppt/slides/_rels/slide1.xml.rels": `<?xml version="1.0" encoding="UTF-8"?>
          <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
            <Relationship Id="rIdPoster" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/poster.png"/>
            <Relationship Id="rIdVidLink" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/video" Target="../media/demo.mp4"/>
            <Relationship Id="rIdVidEmbed" Type="http://schemas.microsoft.com/office/2007/relationships/media" Target="../media/demo.mp4"/>
            <Relationship Id="rIdPngFallback" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/icon.png"/>
            <Relationship Id="rIdSvg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/icon.svg"/>
          </Relationships>`,
      },
      mediaEntries: {
        "ppt/media/poster.png": {
          uri: "file:///cache/img_0.png",
          mimeType: "image/png",
          width: 1280,
          height: 720,
        },
        "ppt/media/icon.svg": {
          uri: "file:///cache/img_1.svg",
          mimeType: "image/svg+xml",
          width: null,
          height: null,
        },
      },
      embeddedMedia: {
        "ppt/media/demo.mp4": {
          entryPath: "ppt/media/demo.mp4",
          mimeType: "video/mp4",
          sizeBytes: 18_500_000,
        },
      },
    });

    const slide = deck.slides[0]!;
    expect(slide.elements).toHaveLength(2);

    const videoEl = slide.elements[0] as PptxVideoElement;
    expect(videoEl).toEqual({
      kind: "video",
      spid: "12",
      rect: { x: 100, y: 100, width: 640, height: 360 },
      rotationDeg: 0,
      posterUri: "file:///cache/img_0.png",
      mediaEntryPath: "ppt/media/demo.mp4",
      mimeType: "video/mp4",
      sizeBytes: 18_500_000,
      autoPlay: true,
      loop: true,
      title: "Live capture",
    });

    const svgPic = slide.elements[1] as PptxPictureElement;
    expect(svgPic).toEqual({
      kind: "picture",
      spid: "13",
      rect: { x: 800, y: 100, width: 200, height: 200 },
      rotationDeg: 0,
      uri: "file:///cache/img_1.svg",
      geometry: { kind: "ellipse" },
      alt: "Vector Icon",
    });
  });

  it("preserves exact MIME types for legacy/non-MP4 video extensions (.wmv, .avi, .mpeg, .flv, .webm, .mkv) and falls back to application/octet-stream instead of video/mp4", async () => {
    const deck = parsePptxSceneFromExtractedPackage({
      xmlEntries: {
        "ppt/presentation.xml": `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
        "ppt/slides/slide1.xml": `<?xml version="1.0" encoding="UTF-8"?>
          <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                 xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
                 xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"
                 xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
            <p:cSld>
              <p:spTree>
                <p:pic>
                  <p:nvPicPr>
                    <p:cNvPr id="21" name="Legacy WMV"/>
                    <p:nvPr><a:videoFile r:link="rIdWmv"/></p:nvPr>
                  </p:nvPicPr>
                  <p:spPr>
                    <a:xfrm><a:off x="0" y="0"/><a:ext cx="3048000" cy="1714500"/></a:xfrm>
                    <a:prstGeom prst="rect"/>
                  </p:spPr>
                </p:pic>
                <p:pic>
                  <p:nvPicPr>
                    <p:cNvPr id="22" name="Legacy AVI"/>
                    <p:nvPr><a:videoFile r:link="rIdAvi"/></p:nvPr>
                  </p:nvPicPr>
                  <p:spPr>
                    <a:xfrm><a:off x="0" y="1905000"/><a:ext cx="3048000" cy="1714500"/></a:xfrm>
                    <a:prstGeom prst="rect"/>
                  </p:spPr>
                </p:pic>
                <p:pic>
                  <p:nvPicPr>
                    <p:cNvPr id="23" name="Unknown Video"/>
                    <p:nvPr><a:videoFile r:link="rIdUnknown"/></p:nvPr>
                  </p:nvPicPr>
                  <p:spPr>
                    <a:xfrm><a:off x="0" y="3810000"/><a:ext cx="3048000" cy="1714500"/></a:xfrm>
                    <a:prstGeom prst="rect"/>
                  </p:spPr>
                </p:pic>
              </p:spTree>
            </p:cSld>
          </p:sld>`,
        "ppt/slides/_rels/slide1.xml.rels": `<?xml version="1.0" encoding="UTF-8"?>
          <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
            <Relationship Id="rIdWmv" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/video" Target="../media/clip.wmv"/>
            <Relationship Id="rIdAvi" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/video" Target="../media/clip.avi"/>
            <Relationship Id="rIdUnknown" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/video" Target="../media/clip.customvid"/>
          </Relationships>`,
      },
      mediaEntries: {},
    });

    const elements = deck.slides[0]!.elements as readonly PptxVideoElement[];
    expect(elements).toHaveLength(3);
    expect(elements[0]?.mimeType).toBe("video/x-ms-wmv");
    expect(elements[1]?.mimeType).toBe("video/x-msvideo");
    expect(elements[2]?.mimeType).toBe("application/octet-stream");
    expect(elements[2]?.kind).toBe("video");

    const wmvZip = buildStoreZip([
      [
        "ppt/presentation.xml",
        `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
      ],
      [
        "ppt/_rels/presentation.xml.rels",
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/></Relationships>`,
      ],
      [
        "ppt/slides/slide1.xml",
        `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:cSld><p:spTree><p:pic><p:nvPicPr><p:cNvPr id="30" name="WMV"/><p:nvPr><a:videoFile r:link="rIdWmv"/></p:nvPr></p:nvPicPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="3048000" cy="1714500"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr></p:pic></p:spTree></p:cSld></p:sld>`,
      ],
      [
        "ppt/slides/_rels/slide1.xml.rels",
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdWmv" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/video" Target="../media/movie.wmv"/></Relationships>`,
      ],
      ["ppt/media/movie.wmv", new Uint8Array([0x30, 0x26, 0xb2, 0x75])],
    ]);
    const bufferedDeck = await parsePptxSceneFromBuffer(wmvZip);
    const bufferedVideo = bufferedDeck.slides[0]!.elements[0] as PptxVideoElement;
    expect(bufferedVideo.kind).toBe("video");
    expect(bufferedVideo.mimeType).toBe("video/x-ms-wmv");
    expect(bufferedVideo.sizeBytes).toBe(4);
  });

  it("parses slide transitions (fade, push, wipe, cover, morph, and p14:dur inside mc:AlternateContent)", () => {
    const deck = parsePptxSceneFromExtractedPackage({
      xmlEntries: {
        "ppt/presentation.xml": `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
        "ppt/slides/slide1.xml": `
          <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                 xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
                 xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main">
            <p:cSld><p:spTree/></p:cSld>
            <mc:AlternateContent>
              <mc:Choice Requires="p14">
                <p:transition spd="med" p14:dur="750"><p:push dir="l"/></p:transition>
              </mc:Choice>
              <mc:Fallback>
                <p:transition spd="med"><p:fade/></p:transition>
              </mc:Fallback>
            </mc:AlternateContent>
          </p:sld>`,
        "ppt/slides/slide2.xml": `
          <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
            <p:cSld><p:spTree/></p:cSld>
            <p:transition spd="fast"><p:wipe dir="u"/></p:transition>
          </p:sld>`,
        "ppt/slides/slide3.xml": `
          <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                 xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
                 xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"
                 xmlns:p159="http://schemas.microsoft.com/office/powerpoint/2015/09/main">
            <p:cSld><p:spTree/></p:cSld>
            <mc:AlternateContent>
              <mc:Choice Requires="p159">
                <p:transition p14:dur="1200"><p159:morph option="byObject"/></p:transition>
              </mc:Choice>
              <mc:Fallback>
                <p:transition spd="slow"><p:cover dir="r"/></p:transition>
              </mc:Fallback>
            </mc:AlternateContent>
          </p:sld>`,
        "ppt/slides/slide4.xml": `
          <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
            <p:cSld><p:spTree/></p:cSld>
            <p:transition spd="slow"><p:cover dir="r"/></p:transition>
          </p:sld>`,
      },
      mediaEntries: {},
    });

    expect(deck.slides.map((s) => s.transition)).toEqual([
      { type: "push", direction: "left", durationMs: 750 },
      { type: "wipe", direction: "up", durationMs: 350 },
      { type: "morph", durationMs: 1200 },
      { type: "cover", direction: "right", durationMs: 1000 },
    ]);
  });

  it("parses click-step build animations (<p:timing> mainSeq) with onClick, withPrevious, afterPrevious, paragraphRange, initialHiddenSpids, and playMedia", () => {
    const deck = parsePptxSceneFromExtractedPackage({
      xmlEntries: {
        "ppt/presentation.xml": `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
        "ppt/slides/slide1.xml": `<?xml version="1.0" encoding="UTF-8"?>
          <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                 xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
            <p:cSld><p:spTree/></p:cSld>
            <p:timing>
              <p:tnLst>
                <p:par>
                  <p:cTn id="1" dur="indefinite" nodeType="tmRoot">
                    <p:childTnLst>
                      <p:seq concurrent="1" nextAc="seek">
                        <p:cTn id="2" dur="indefinite" nodeType="mainSeq">
                          <p:childTnLst>
                            <p:par>
                              <p:cTn id="3" fill="hold">
                                <p:stCondLst><p:cond delay="indefinite"/></p:stCondLst>
                                <p:childTnLst>
                                  <p:par>
                                    <p:cTn id="4" fill="hold">
                                      <p:childTnLst>
                                        <p:par>
                                          <p:cTn id="5" presetID="10" presetClass="entr" presetSubtype="0" nodeType="clickEffect">
                                            <p:stCondLst><p:cond delay="0"/></p:stCondLst>
                                            <p:childTnLst>
                                              <p:set><p:cBhvr><p:cTn id="6" dur="1"/><p:tgtEl><p:spTgt spid="4"/></p:tgtEl></p:cBhvr></p:set>
                                              <p:animEffect transition="in" filter="fade">
                                                <p:cBhvr>
                                                  <p:cTn id="7" dur="450"/>
                                                  <p:tgtEl><p:spTgt spid="4"><p:txEl><p:pRg st="0" end="0"/></p:txEl></p:spTgt></p:tgtEl>
                                                </p:cBhvr>
                                              </p:animEffect>
                                            </p:childTnLst>
                                          </p:cTn>
                                        </p:par>
                                        <p:par>
                                          <p:cTn id="8" presetID="2" presetClass="entr" presetSubtype="4" nodeType="withEffect">
                                            <p:stCondLst><p:cond delay="120"/></p:stCondLst>
                                            <p:childTnLst>
                                              <p:anim><p:cBhvr><p:cTn id="9" dur="600"/><p:tgtEl><p:spTgt spid="5"/></p:tgtEl></p:cBhvr></p:anim>
                                            </p:childTnLst>
                                          </p:cTn>
                                        </p:par>
                                      </p:childTnLst>
                                    </p:cTn>
                                  </p:par>
                                  <p:par>
                                    <p:cTn id="10" fill="hold">
                                      <p:childTnLst>
                                        <p:par>
                                          <p:cTn id="11" presetID="26" presetClass="emph" presetSubtype="0" nodeType="afterEffect">
                                            <p:stCondLst><p:cond delay="200"/></p:stCondLst>
                                            <p:childTnLst>
                                              <p:anim><p:cBhvr><p:cTn id="12" dur="350"/><p:tgtEl><p:spTgt spid="6"/></p:tgtEl></p:cBhvr></p:anim>
                                            </p:childTnLst>
                                          </p:cTn>
                                        </p:par>
                                      </p:childTnLst>
                                    </p:cTn>
                                  </p:par>
                                </p:childTnLst>
                              </p:cTn>
                            </p:par>
                            <p:par>
                              <p:cTn id="20" fill="hold">
                                <p:stCondLst><p:cond delay="indefinite"/></p:stCondLst>
                                <p:childTnLst>
                                  <p:par>
                                    <p:cTn id="21" presetID="1" presetClass="mediacall" presetSubtype="0" nodeType="clickEffect">
                                      <p:stCondLst><p:cond delay="0"/></p:stCondLst>
                                      <p:childTnLst>
                                        <p:cmd type="call" cmd="playFrom(0.0)">
                                          <p:cBhvr><p:cTn id="22" dur="1"/><p:tgtEl><p:spTgt spid="12"/></p:tgtEl></p:cBhvr>
                                        </p:cmd>
                                      </p:childTnLst>
                                    </p:cTn>
                                  </p:par>
                                  <p:par>
                                    <p:cTn id="23" presetID="10" presetClass="exit" presetSubtype="0" nodeType="afterEffect">
                                      <p:stCondLst><p:cond delay="100"/></p:stCondLst>
                                      <p:childTnLst>
                                        <p:animEffect transition="out" filter="fade">
                                          <p:cBhvr><p:cTn id="24" dur="300"/><p:tgtEl><p:spTgt spid="5"/></p:tgtEl></p:cBhvr>
                                        </p:animEffect>
                                      </p:childTnLst>
                                    </p:cTn>
                                  </p:par>
                                </p:childTnLst>
                              </p:cTn>
                            </p:par>
                          </p:childTnLst>
                        </p:cTn>
                      </p:seq>
                    </p:childTnLst>
                  </p:cTn>
                </p:par>
              </p:tnLst>
            </p:timing>
          </p:sld>`,
      },
      mediaEntries: {},
    });

    const slide = deck.slides[0]!;
    expect(slide.initialHiddenSpids).toEqual(["4", "5"]);
    expect(slide.animationSteps).toEqual([
      {
        index: 0,
        actions: [
          {
            targetSpid: "4",
            paragraphRange: { start: 0, end: 0 },
            class: "entrance",
            effect: "fade",
            durationMs: 450,
            delayMs: 0,
            trigger: "onClick",
          },
          {
            targetSpid: "5",
            class: "entrance",
            effect: "flyIn",
            direction: "down",
            durationMs: 600,
            delayMs: 120,
            trigger: "withPrevious",
          },
          {
            targetSpid: "6",
            class: "emphasis",
            effect: "pulse",
            durationMs: 350,
            delayMs: 200,
            trigger: "afterPrevious",
          },
        ],
      },
      {
        index: 1,
        actions: [
          {
            targetSpid: "12",
            class: "media",
            effect: "playMedia",
            durationMs: 500,
            delayMs: 0,
            trigger: "onClick",
          },
          {
            targetSpid: "5",
            class: "exit",
            effect: "fade",
            durationMs: 300,
            delayMs: 100,
            trigger: "afterPrevious",
          },
        ],
      },
    ]);
  });
});
