export interface PptxRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PptxCropRect {
  readonly l: number;
  readonly t: number;
  readonly r: number;
  readonly b: number;
}

export type PptxFill =
  | { readonly kind: "none" }
  | { readonly kind: "solid"; readonly color: string }
  | {
      readonly kind: "gradient";
      readonly angleDeg: number;
      readonly stops: readonly { readonly pos: number; readonly color: string }[];
    }
  | {
      readonly kind: "image";
      readonly uri: string;
      readonly crop?: PptxCropRect;
      readonly alpha?: number;
    };

export interface PptxStroke {
  readonly color: string;
  readonly width: number;
  readonly dash?: "solid" | "dash" | "dot";
}

export type PptxGeometry =
  | { readonly kind: "rect" }
  | { readonly kind: "roundRect"; readonly cornerRadiusRatio: number }
  | { readonly kind: "ellipse" }
  | {
      readonly kind: "line";
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
    }
  | {
      readonly kind: "path";
      readonly viewBoxWidth: number;
      readonly viewBoxHeight: number;
      readonly d: string;
      readonly closed: boolean;
      readonly preset?: string;
    };

export interface PptxTextRun {
  readonly text: string;
  readonly fontSizePt: number;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean;
  readonly strike?: boolean;
  readonly color?: string;
  readonly fontFamily?: string;
  readonly isLineBreak?: boolean;
}

export interface PptxRichParagraph {
  readonly align: "left" | "center" | "right" | "justify";
  readonly level: number;
  readonly bullet?: string | null;
  readonly spaceBeforePt?: number;
  readonly spaceAfterPt?: number;
  readonly lineSpacing?: number;
  readonly runs: readonly PptxTextRun[];
}

export interface PptxTextBody {
  readonly anchor: "top" | "center" | "bottom";
  readonly insets: {
    readonly l: number;
    readonly t: number;
    readonly r: number;
    readonly b: number;
  };
  readonly fontScale: number;
  readonly paragraphs: readonly PptxRichParagraph[];
}

export interface PptxSceneTableCell {
  readonly colSpan: number;
  readonly rowSpan: number;
  readonly merged?: boolean;
  readonly fill?: PptxFill;
  readonly stroke?: PptxStroke;
  readonly textBody?: PptxTextBody;
  readonly text: string;
}

export interface PptxSceneTableRow {
  readonly height: number;
  readonly cells: readonly PptxSceneTableCell[];
}

export interface PptxShapeElement {
  readonly kind: "shape";
  readonly spid: string;
  readonly groupSpids?: readonly string[];
  readonly rect: PptxRect;
  readonly rotationDeg: number;
  readonly flipH?: boolean;
  readonly flipV?: boolean;
  readonly geometry: PptxGeometry;
  readonly fill: PptxFill;
  readonly stroke?: PptxStroke;
  readonly textBody?: PptxTextBody;
}

export interface PptxPictureElement {
  readonly kind: "picture";
  readonly spid: string;
  readonly groupSpids?: readonly string[];
  readonly rect: PptxRect;
  readonly rotationDeg: number;
  readonly flipH?: boolean;
  readonly flipV?: boolean;
  readonly uri: string;
  readonly crop?: PptxCropRect;
  readonly geometry?: PptxGeometry;
  readonly alt?: string;
}

export interface PptxVideoElement {
  readonly kind: "video";
  readonly spid: string;
  readonly groupSpids?: readonly string[];
  readonly rect: PptxRect;
  readonly rotationDeg: number;
  readonly posterUri?: string;
  readonly mediaEntryPath: string;
  readonly mediaUri?: string;
  readonly mimeType: string;
  readonly sizeBytes?: number;
  readonly autoPlay?: boolean;
  readonly loop?: boolean;
  readonly title?: string;
}

export interface PptxAudioElement {
  readonly kind: "audio";
  readonly spid: string;
  readonly groupSpids?: readonly string[];
  readonly rect: PptxRect;
  readonly mediaEntryPath: string;
  readonly mediaUri?: string;
  readonly mimeType: string;
  readonly sizeBytes?: number;
  readonly autoPlay?: boolean;
  readonly loop?: boolean;
  readonly title?: string;
}

export interface PptxTableElement {
  readonly kind: "table";
  readonly spid: string;
  readonly groupSpids?: readonly string[];
  readonly rect: PptxRect;
  readonly columnWidths: readonly number[];
  readonly rows: readonly PptxSceneTableRow[];
}

export type PptxElement =
  | PptxShapeElement
  | PptxPictureElement
  | PptxVideoElement
  | PptxAudioElement
  | PptxTableElement;

export type PptxTransitionType =
  | "cut"
  | "fade"
  | "push"
  | "wipe"
  | "cover"
  | "pull"
  | "zoom"
  | "split"
  | "morph";

export type PptxTransitionDirection = "left" | "right" | "up" | "down" | "in" | "out";

export interface PptxSlideTransition {
  readonly type: PptxTransitionType;
  readonly direction?: PptxTransitionDirection;
  readonly durationMs: number;
}

export type PptxAnimationClass = "entrance" | "exit" | "emphasis" | "media";

export type PptxAnimationEffect =
  | "appear"
  | "fade"
  | "flyIn"
  | "floatIn"
  | "zoom"
  | "wipe"
  | "split"
  | "pulse"
  | "playMedia"
  | "pauseMedia";

export type PptxAnimationDirection = "left" | "right" | "up" | "down";

export type PptxAnimationTrigger = "onClick" | "withPrevious" | "afterPrevious";

export interface PptxAnimationAction {
  readonly targetSpid: string;
  readonly paragraphRange?: { readonly start: number; readonly end: number };
  readonly class: PptxAnimationClass;
  readonly effect: PptxAnimationEffect;
  readonly direction?: PptxAnimationDirection;
  readonly durationMs: number;
  readonly delayMs: number;
  readonly trigger: PptxAnimationTrigger;
}

export interface PptxAnimationStep {
  readonly index: number;
  readonly actions: readonly PptxAnimationAction[];
}

export interface PptxSceneSlide {
  readonly slideNumber: number;
  readonly hidden?: boolean;
  readonly background: PptxFill;
  readonly elements: readonly PptxElement[];
  readonly transition: PptxSlideTransition | null;
  readonly animationSteps: readonly PptxAnimationStep[];
  readonly initialHiddenSpids: readonly string[];
  readonly notes: string;
}

export interface PptxSceneDeck {
  readonly width: number;
  readonly height: number;
  readonly slideCount: number;
  readonly totalSlideCount: number;
  readonly truncatedSlides: boolean;
  readonly slides: readonly PptxSceneSlide[];
}

export interface PptxExtractedImageEntry {
  readonly uri: string;
  readonly mimeType: string;
  readonly width: number | null;
  readonly height: number | null;
}

export interface PptxExtractedEmbeddedMediaEntry {
  readonly entryPath: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}

export interface PptxExtractedPackageInput {
  readonly xmlEntries: Readonly<Record<string, string>>;
  readonly mediaEntries: Readonly<Record<string, PptxExtractedImageEntry>>;
  readonly embeddedMedia?: Readonly<Record<string, PptxExtractedEmbeddedMediaEntry>>;
}
