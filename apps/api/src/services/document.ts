import {
  concatTransformationMatrix,
  degrees,
  PDFContentStream,
  PDFDocument,
  popGraphicsState,
  pushGraphicsState,
  type Color,
  type PDFFont,
  type PDFPage,
  rgb,
  StandardFonts,
} from "pdf-lib";
import sharp from "sharp";
import { loadAsset, type Asset } from "./assets";
import type { PortfolioData } from "./portfolio-data";

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 48;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const ANNEX_MARGIN_X = 36;
const ANNEX_MARGIN_TOP = 40;
const ANNEX_MARGIN_BOTTOM = 46;

const INK = rgb(0.09, 0.11, 0.14);
const SOFT = rgb(0.36, 0.4, 0.45);
const ACCENT = rgb(0.11, 0.24, 0.37);
const RULE = rgb(0.78, 0.8, 0.83);
const HIGHLIGHT = rgb(0.72, 0.55, 0.15);

type FontKey = "regular" | "bold" | "mono";
type FieldNote = {
  src: string;
  alt: string;
  index: string;
  meta: string;
  caption: string;
};
type Annex = { label: string; url: string; publicId: string | null };
type AnnexHeader = { label: string; pageCount: number };
type Skill = PortfolioData["skills"][number];

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function safeText(value: string): string {
  return value
    .replaceAll("\r\n", "\n")
    .replace(/[\u2018\u2019\u201a\u201b]/g, "'")
    .replace(/[\u201c\u201d\u201e]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/[\u2022\u25a0\u25cf]/g, "-")
    .replace(/[^\x20-\x7e\xa0-\xff]/g, "?")
    .trim();
}

function wrapText(text: string, font: PDFFont, size: number, width: number) {
  const lines: string[] = [];

  for (const paragraph of text.split("\n")) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean);
    if (!words.length) {
      lines.push("");
      continue;
    }

    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (!line || font.widthOfTextAtSize(candidate, size) <= width) {
        line = candidate;
      } else {
        lines.push(line);
        line = word;
      }
    }
    if (line) lines.push(line);
  }

  return lines.flatMap((line) => {
    if (font.widthOfTextAtSize(line, size) <= width) return [line];

    const parts: string[] = [];
    let part = "";
    for (const character of line) {
      if (part && font.widthOfTextAtSize(part + character, size) > width) {
        parts.push(part);
        part = character;
      } else {
        part += character;
      }
    }
    if (part) parts.push(part);
    return parts;
  });
}

function isPdf(bytes: Buffer) {
  return bytes.subarray(0, 5).toString("latin1") === "%PDF-";
}

async function prepareImage(
  asset: Asset,
): Promise<{ bytes: Uint8Array; format: "jpg" | "png" } | null> {
  try {
    const metadata = await sharp(asset.bytes).metadata();
    const usePng = metadata.hasAlpha === true || metadata.format === "png";
    const pipeline = sharp(asset.bytes)
      .rotate()
      .resize({ width: 1600, withoutEnlargement: true });
    const bytes = usePng
      ? await pipeline.png({ compressionLevel: 8 }).toBuffer()
      : await pipeline.jpeg({ quality: 82 }).toBuffer();

    return { bytes, format: usePng ? "png" : "jpg" };
  } catch {
    return null;
  }
}

class DocumentBuilder {
  private doc!: PDFDocument;
  private page!: PDFPage;
  private y = MARGIN;
  private regular!: PDFFont;
  private bold!: PDFFont;
  private mono!: PDFFont;
  private sections: { title: string; page: number }[] = [];
  private createdPages: PDFPage[] = [];
  private sectionIndex = 0;

  private constructor() {}

  static async create() {
    const builder = new DocumentBuilder();
    builder.doc = await PDFDocument.create();
    builder.regular = await builder.doc.embedFont(StandardFonts.Helvetica);
    builder.bold = await builder.doc.embedFont(StandardFonts.HelveticaBold);
    builder.mono = await builder.doc.embedFont(StandardFonts.Courier);
    builder.newPage();
    return builder;
  }

  private font(key: FontKey) {
    return key === "bold" ? this.bold : key === "mono" ? this.mono : this.regular;
  }

  private newPage() {
    this.page = this.doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    this.createdPages.push(this.page);
    this.y = MARGIN;
  }

  private ensure(height: number) {
    if (this.y + height > PAGE_HEIGHT - MARGIN) {
      this.newPage();
    }
  }

  text(
    value: string,
    options: {
      size?: number;
      font?: FontKey;
      color?: Color;
      x?: number;
      width?: number;
      gap?: number;
    } = {},
  ) {
    const size = options.size ?? 10;
    const font = this.font(options.font ?? "regular");
    const clean = safeText(value);

    if (!clean) {
      this.y += size * 0.7;
      return;
    }

    for (const line of wrapText(
      clean,
      font,
      size,
      options.width ?? CONTENT_WIDTH,
    )) {
      if (!line) {
        this.y += size * 0.7;
        continue;
      }

      this.ensure(size * 1.6);
      this.page.drawText(line, {
        x: options.x ?? MARGIN,
        y: PAGE_HEIGHT - this.y - size,
        size,
        font,
        color: options.color ?? INK,
      });
      this.y += size * (options.gap ?? 1.45);
    }
  }

  spacer(height = 8) {
    this.ensure(height);
    this.y += height;
  }

  rule(color: Color = RULE) {
    this.ensure(10);
    const lineY = PAGE_HEIGHT - this.y;
    this.page.drawLine({
      start: { x: MARGIN, y: lineY },
      end: { x: PAGE_WIDTH - MARGIN, y: lineY },
      thickness: 0.7,
      color,
    });
    this.y += 10;
  }

  kicker(value: string) {
    this.ensure(14);
    this.page.drawText(safeText(value.toUpperCase()), {
      x: MARGIN,
      y: PAGE_HEIGHT - this.y - 8,
      size: 8,
      font: this.mono,
      color: ACCENT,
    });
    this.y += 14;
  }

  section(
    title: string,
    options: { newPage?: boolean; minHeight?: number } = {},
  ) {
    const { newPage = true, minHeight = 0 } = options;

    if (newPage) {
      this.newPage();
    } else {
      this.ensure(Math.max(72, minHeight));
    }

    this.sections.push({ title, page: this.doc.getPageCount() - 1 });
    this.kicker("AZANNAÏ - DOSSIER DE CANDIDATURE");
    this.text(title, { size: 19, font: "bold", gap: 1.2 });
    this.rule(ACCENT);
    this.spacer(4);
  }

  private numberedSection(
    title: string,
    options: { newPage?: boolean; minHeight?: number } = {},
  ) {
    this.sectionIndex += 1;
    const number = String(this.sectionIndex).padStart(2, "0");
    this.section(`${number} - ${title}`, options);
  }

  subheading(title: string) {
    this.ensure(30);
    this.y += 6;
    this.text(safeText(title.toUpperCase()), {
      size: 10,
      font: "bold",
      color: ACCENT,
    });
  }

  twoColumn(label: string, value: string) {
    const startY = this.y;
    const valueX = MARGIN + 140;

    this.text(label, {
      size: 8,
      font: "mono",
      color: SOFT,
      width: 130,
      gap: 1.35,
    });
    const labelEnd = this.y;
    this.y = startY;
    this.text(value, { x: valueX, width: CONTENT_WIDTH - 140, size: 10 });
    this.y = Math.max(labelEnd, this.y);
  }

  bullet(value: string) {
    this.text(`- ${value}`, { x: MARGIN + 8, width: CONTENT_WIDTH - 8 });
  }

  drawWrapped(
    value: string,
    x: number,
    topY: number,
    width: number,
    size: number,
    fontKey: FontKey = "regular",
    color: Color = INK,
    lineGap = 1.4,
  ) {
    let cursor = topY;
    const font = this.font(fontKey);

    for (const line of wrapText(safeText(value), font, size, width)) {
      if (!line) {
        cursor += size * 0.7;
        continue;
      }
      this.page.drawText(line, {
        x,
        y: PAGE_HEIGHT - cursor - size,
        size,
        font,
        color,
      });
      cursor += size * lineGap;
    }

    return cursor;
  }

  shortRule(x: number, topY: number, width: number, color: Color = HIGHLIGHT) {
    this.page.drawLine({
      start: { x, y: PAGE_HEIGHT - topY },
      end: { x: x + width, y: PAGE_HEIGHT - topY },
      thickness: 2,
      color,
    });
  }

  columnRow(
    label: string,
    value: string,
    x: number,
    labelWidth: number,
    valueWidth: number,
    topY: number,
  ) {
    const labelFont = this.font("mono");
    const valueFont = this.font("regular");
    const labelLines = wrapText(safeText(label), labelFont, 8, labelWidth);
    const valueLines = wrapText(safeText(value), valueFont, 10, valueWidth);

    labelLines.forEach((line, index) => {
      if (!line) return;
      this.page.drawText(line, {
        x,
        y: PAGE_HEIGHT - topY - index * 11 - 8,
        size: 8,
        font: labelFont,
        color: SOFT,
      });
    });

    valueLines.forEach((line, index) => {
      if (!line) return;
      this.page.drawText(line, {
        x: x + labelWidth + 10,
        y: PAGE_HEIGHT - topY - index * 14 - 10,
        size: 10,
        font: valueFont,
        color: INK,
      });
    });

    return topY + Math.max(labelLines.length * 11, valueLines.length * 14) + 6;
  }

  async image(
    asset: Asset | null,
    maxWidth: number,
    maxHeight: number,
    options: { heading?: string; minHeight?: number } = {},
  ) {
    if (!asset) {
      if (options.heading) this.subheading(options.heading);
      return false;
    }

    const prepared = await prepareImage(asset);
    if (!prepared) {
      if (options.heading) this.subheading(options.heading);
      return false;
    }

    let image;
    try {
      image =
        prepared.format === "jpg"
          ? await this.doc.embedJpg(prepared.bytes)
          : await this.doc.embedPng(prepared.bytes);
    } catch {
      if (options.heading) this.subheading(options.heading);
      return false;
    }

    const headingLines = options.heading
      ? wrapText(safeText(options.heading.toUpperCase()), this.bold, 10, CONTENT_WIDTH)
      : [];
    const headingHeight = options.heading ? 6 + headingLines.length * 14.5 : 0;
    let availableHeight = maxHeight;

    if (options.heading) {
      const remaining =
        PAGE_HEIGHT - MARGIN - (this.y + headingHeight) - 12;
      if (remaining < (options.minHeight ?? 140)) {
        this.newPage();
      } else {
        availableHeight = Math.min(maxHeight, remaining);
      }
    }

    const scale = Math.min(maxWidth / image.width, availableHeight / image.height);
    const width = image.width * scale;
    const height = image.height * scale;

    if (options.heading) {
      this.subheading(options.heading);
    } else {
      this.ensure(height + 12);
    }

    this.page.drawImage(image, {
      x: MARGIN,
      y: PAGE_HEIGHT - this.y - height,
      width,
      height,
    });
    this.y += height + 12;
    return true;
  }

  async imageAt(
    asset: Asset | null,
    x: number,
    topY: number,
    maxWidth: number,
    maxHeight: number,
  ) {
    if (!asset) return 0;

    const prepared = await prepareImage(asset);
    if (!prepared) return 0;

    let embedded;
    try {
      embedded =
        prepared.format === "jpg"
          ? await this.doc.embedJpg(prepared.bytes)
          : await this.doc.embedPng(prepared.bytes);
    } catch {
      return 0;
    }

    const scale = Math.min(maxWidth / embedded.width, maxHeight / embedded.height);
    const width = embedded.width * scale;
    const height = embedded.height * scale;

    this.page.drawRectangle({
      x: x - 5,
      y: PAGE_HEIGHT - topY - height - 5,
      width: width + 10,
      height: height + 10,
      borderColor: RULE,
      borderWidth: 0.7,
    });
    this.page.drawImage(embedded, {
      x,
      y: PAGE_HEIGHT - topY - height,
      width,
      height,
    });

    return height;
  }

  private fieldNotes(profile: NonNullable<PortfolioData["profile"]>) {
    const raw = profile.fieldNotes;

    if (Array.isArray(raw)) {
      const notes = raw
        .filter((item) => typeof item === "object" && item !== null)
        .map((item) => {
          const record = item as Record<string, unknown>;
          return {
            src: asText(record.src),
            alt: asText(record.alt),
            index: asText(record.index),
            meta: asText(record.meta),
            caption: asText(record.caption),
          };
        })
        .filter((note) => note.src) as FieldNote[];

      if (notes.length) {
        return notes;
      }
    }

    const values = profile as unknown as Record<string, unknown>;
    return [1, 2, 3]
      .map((number) => ({
        src: asText(values[`fieldNote${number}Src`]),
        alt: asText(values[`fieldNote${number}Alt`]),
        index: asText(values[`fieldNote${number}Index`]),
        meta: asText(values[`fieldNote${number}Meta`]),
        caption: asText(values[`fieldNote${number}Caption`]),
      }))
      .filter((note) => note.src) as FieldNote[];
  }

  private async fieldNoteGallery(notes: FieldNote[]) {
    const assets = await Promise.all(
      notes.map((note) => loadAsset(note.src, null)),
    );
    const gap = 16;
    const columns = 2;
    const columnWidth = (CONTENT_WIDTH - gap) / 2;
    const imageHeight = 150;
    const captionGap = 8;
    const rowGap = 16;

    for (let start = 0; start < notes.length; start += columns) {
      const row = notes.slice(start, start + columns);
      let captionHeight = 0;
      const captions = row.map((note) => {
        const label = [note.index, note.meta].filter(Boolean).join(" - ");
        const body = note.caption || note.alt;
        const height =
          (label
            ? wrapText(safeText(label), this.mono, 8, columnWidth).length * 10
            : 0) +
          (body
            ? 2 +
              wrapText(safeText(body), this.regular, 9, columnWidth).length * 12
            : 0);
        captionHeight = Math.max(captionHeight, height);
        return { label, body };
      });

      const rowHeight = imageHeight + captionGap + captionHeight + rowGap;
      this.ensure(rowHeight);
      const rowTop = this.y;

      for (let column = 0; column < row.length; column++) {
        const note = row[column];
        const x = MARGIN + column * (columnWidth + gap);
        await this.imageAt(
          assets[start + column],
          x,
          rowTop,
          columnWidth,
          imageHeight,
        );

        let cursor = rowTop + imageHeight + captionGap;
        const caption = captions[column];
        if (caption.label) {
          cursor = this.drawWrapped(
            caption.label,
            x,
            cursor,
            columnWidth,
            8,
            "mono",
            SOFT,
            1.25,
          );
        }
        if (caption.body) {
          cursor = this.drawWrapped(
            caption.body,
            x,
            cursor + 2,
            columnWidth,
            9,
            "regular",
            INK,
            1.35,
          );
        }
      }

      this.y = rowTop + rowHeight;
    }
  }

  private async cover(data: PortfolioData) {
    const profile = data.profile;
    if (!profile) return;

    const leftX = MARGIN;
    const leftWidth = 300;
    const rightX = MARGIN + 320;
    const rightWidth = CONTENT_WIDTH - 320;

    this.page.drawText("DOSSIER DE CANDIDATURE - PL-2026", {
      x: leftX,
      y: PAGE_HEIGHT - MARGIN - 8,
      size: 8,
      font: this.mono,
      color: ACCENT,
    });
    this.shortRule(leftX, MARGIN + 18, CONTENT_WIDTH, HIGHLIGHT);

    let cursor = this.drawWrapped(
      profile.lastName.toUpperCase(),
      leftX,
      108,
      leftWidth,
      32,
      "bold",
      INK,
      1.05,
    );
    cursor = this.drawWrapped(
      profile.firstName,
      leftX,
      cursor + 2,
      leftWidth,
      22,
      "bold",
      INK,
      1.15,
    );
    this.shortRule(leftX, cursor + 4, 72, HIGHLIGHT);
    cursor = this.drawWrapped(
      profile.role,
      leftX,
      cursor + 20,
      leftWidth,
      13,
      "bold",
      ACCENT,
      1.25,
    );

    const lead = [profile.heroCopy, profile.statement, profile.objective].find(
      (value) => asText(value),
    );
    if (lead) {
      cursor = this.drawWrapped(
        lead,
        leftX,
        cursor + 12,
        leftWidth,
        10.5,
        "regular",
        INK,
        1.5,
      );
    }

    cursor = this.drawWrapped(
      "IDENTITE",
      leftX,
      cursor + 12,
      leftWidth,
      8,
      "mono",
      SOFT,
      1.2,
    );
    cursor += 6;
    const rowLabelWidth = 92;
    const rowValueWidth = leftWidth - rowLabelWidth - 10;
    cursor = this.columnRow(
      "Localisation",
      profile.location,
      leftX,
      rowLabelWidth,
      rowValueWidth,
      cursor,
    );
    cursor = this.columnRow(
      "Formation",
      `${profile.degree} - ${profile.school}`,
      leftX,
      rowLabelWidth,
      rowValueWidth,
      cursor,
    );
    cursor = this.columnRow(
      "Email",
      profile.email,
      leftX,
      rowLabelWidth,
      rowValueWidth,
      cursor,
    );
    cursor = this.columnRow(
      "Telephone",
      profile.phone,
      leftX,
      rowLabelWidth,
      rowValueWidth,
      cursor,
    );

    this.page.drawLine({
      start: { x: rightX - 16, y: PAGE_HEIGHT - 108 },
      end: { x: rightX - 16, y: PAGE_HEIGHT - 620 },
      thickness: 0.6,
      color: RULE,
    });

    const portraitTop = 108;
    const portrait =
      (await loadAsset(profile.avatarUrl, profile.avatarPublicId)) ??
      (await loadAsset(profile.heroImageSrc, null));
    let portraitHeight = await this.imageAt(
      portrait,
      rightX,
      portraitTop,
      rightWidth,
      300,
    );

    if (!portraitHeight) {
      portraitHeight = 230;
      this.page.drawRectangle({
        x: rightX,
        y: PAGE_HEIGHT - portraitTop - portraitHeight,
        width: rightWidth,
        height: portraitHeight,
        color: RULE,
      });
      const initials = safeText(
        `${profile.lastName[0] ?? ""}${profile.firstName[0] ?? ""}`.toUpperCase(),
      );
      this.page.drawText(initials, {
        x: rightX + (rightWidth - this.bold.widthOfTextAtSize(initials, 42)) / 2,
        y: PAGE_HEIGHT - portraitTop - portraitHeight / 2 - 21,
        size: 42,
        font: this.bold,
        color: ACCENT,
      });
    }

    this.drawWrapped(
      asText(profile.heroImageAlt) ||
        asText(profile.heroIndex) ||
        "Portrait du candidat",
      rightX,
      portraitTop + portraitHeight + 14,
      rightWidth,
      8,
      "mono",
      SOFT,
      1.2,
    );

    const bandTop = 660;
    this.page.drawLine({
      start: { x: leftX, y: PAGE_HEIGHT - bandTop },
      end: { x: leftX + CONTENT_WIDTH, y: PAGE_HEIGHT - bandTop },
      thickness: 0.7,
      color: RULE,
    });

    const metrics: [string, string][] = [
      ["Projets", String(data.projects.length)],
      ["Competences", String(data.skills.length)],
      [
        "Domaines",
        String(new Set(data.skills.map((skill) => skill.category)).size),
      ],
      ["Formations", String(data.education.length)],
    ];
    const metricWidth = CONTENT_WIDTH / metrics.length;

    metrics.forEach(([label, value], index) => {
      const x = leftX + index * metricWidth;
      this.page.drawText(safeText(label.toUpperCase()), {
        x,
        y: PAGE_HEIGHT - bandTop - 18,
        size: 7,
        font: this.mono,
        color: SOFT,
      });
      this.page.drawText(safeText(value), {
        x,
        y: PAGE_HEIGHT - bandTop - 48,
        size: 22,
        font: this.bold,
        color: ACCENT,
      });
      if (index < metrics.length - 1) {
        this.page.drawLine({
          start: { x: x + metricWidth - 14, y: PAGE_HEIGHT - bandTop - 8 },
          end: { x: x + metricWidth - 14, y: PAGE_HEIGHT - bandTop - 50 },
          thickness: 0.6,
          color: RULE,
        });
      }
    });

    this.page.drawText(
      safeText(
        `Document genere le ${new Intl.DateTimeFormat("fr-FR", { dateStyle: "long" }).format(new Date())}`,
      ),
      {
        x: leftX,
        y: PAGE_HEIGHT - 782,
        size: 8,
        font: this.mono,
        color: SOFT,
      },
    );
  }

  async build(data: PortfolioData) {
    const { profile, education, experiences, training, skills, projects } = data;
    if (!profile) {
      throw new Error("Le profil est requis pour générer le document.");
    }

    const annexes: Annex[] = [];

    await this.cover(data);

    this.numberedSection("Profil et intention");
    this.subheading("Identite");
    this.twoColumn("Nom complet", profile.fullName);
    this.twoColumn("Role", profile.role);
    this.twoColumn("Etablissement", profile.school);
    this.twoColumn("Diplome", profile.degree);
    this.twoColumn("Localisation", profile.location);
    this.spacer(6);
    this.subheading("Note d'intention");
    for (const paragraph of [profile.statement, profile.intro, profile.method]) {
      if (paragraph) {
        this.text(paragraph);
        this.spacer(4);
      }
    }

    const notes = this.fieldNotes(profile);
    if (notes.length) {
      this.numberedSection("Registre terrain");
      if (profile.registerTitle) {
        this.text(profile.registerTitle, { size: 12, font: "bold" });
      }
      if (profile.registerNote) {
        this.text(profile.registerNote, { size: 9, color: SOFT });
      }
      this.spacer(4);
      await this.fieldNoteGallery(notes);
    }

    this.numberedSection("Projets et planches");
    if (profile.projectsTitle) {
      this.text(profile.projectsTitle, { size: 12, font: "bold" });
    }
    if (profile.projectsIntro) {
      this.text(profile.projectsIntro, { size: 9, color: SOFT });
    }
    if (!projects.length) {
      this.text("Aucun projet enregistre.", { color: SOFT });
    }

    for (const [index, project] of projects.entries()) {
      this.section(`${project.plate} - ${project.title}`, {
        newPage: index > 0,
        minHeight: 170,
      });
      this.twoColumn("Categorie", project.category);
      this.twoColumn("Periode", project.period);
      this.twoColumn("Role", project.role);
      this.twoColumn("Outils", project.tools.join(", "));
      this.spacer(4);
      this.subheading("Resume");
      this.text(project.summary);

      if (project.description.length) {
        this.subheading("Description");
        for (const paragraph of project.description) {
          this.text(paragraph);
        }
      }
      if (project.scope.length) {
        this.subheading("Perimetre");
        for (const item of project.scope) {
          this.bullet(item);
        }
      }

      const noteParts = [
        project.intentNote,
        project.introLine1,
        project.introLine2,
      ].filter((value): value is string => Boolean(value));
      if (noteParts.length) {
        this.subheading(project.intentNoteTitle ?? "Note d'intention");
        for (const paragraph of noteParts) {
          this.text(paragraph);
        }
      }

      const technicalRows: [string, string][] = [];
      const addTechnical = (label: string, value: string | null) => {
        if (value) technicalRows.push([label, value]);
      };
      addTechnical("Intitule", project.technicalSheetTitle);
      addTechnical("Sous-titre", project.technicalSheetSubtitle);
      addTechnical("Projet", project.technicalProject);
      addTechnical("Reference planche", project.technicalPlateRef);
      addTechnical("Echelle", project.technicalScale);
      addTechnical("Discipline", project.technicalDiscipline);
      addTechnical("Norme", project.technicalNorm);
      addTechnical("Materiaux", project.technicalMaterials);
      addTechnical("Etablissement", project.technicalEstablishment);
      if (technicalRows.length) {
        this.subheading("Fiche technique");
        for (const [label, value] of technicalRows) {
          this.twoColumn(label, value);
        }
      }
      if (project.conformText) {
        this.subheading("Conformite");
        this.text(project.conformText);
      }

      const cover =
        project.media.find((media) => media.id === project.coverMediaId) ??
        project.media.find((media) => media.kind === "image" && Boolean(media.url));

      if (cover?.url) {
        await this.image(
          await loadAsset(cover.url, cover.publicId),
          360,
          250,
          { heading: "Illustration" },
        );
        if (cover.caption) {
          this.text(cover.caption, { size: 9, color: SOFT });
        }
      }

      for (const media of project.media) {
        if (media.id === cover?.id) continue;

        if (media.kind === "image" && media.url) {
          await this.image(
            await loadAsset(media.url, media.publicId),
            320,
            230,
            { heading: `${media.code} - ${media.caption || "Image"}` },
          );
        } else if (media.kind === "pdf" || media.mimeType === "application/pdf") {
          if (media.url) {
            annexes.push({
              label: `${project.plate} - ${media.code} - ${media.caption}`,
              url: media.url,
              publicId: media.publicId,
            });
          }
          this.text(
            `${media.code} : ${media.caption || "Document PDF"} (joint en annexe)`,
            { size: 9, color: SOFT },
          );
        } else {
          this.text(`${media.code} : ${media.caption || media.kind}`, {
            size: 9,
            color: SOFT,
          });
        }
      }
    }

    this.numberedSection("Parcours");
    this.subheading("Formation");
    for (const item of education) {
      this.text(`${item.year} - ${item.degree}`, { size: 11, font: "bold" });
      this.text(item.school);
      if (item.detail) this.text(item.detail, { size: 9, color: SOFT });
      this.spacer(4);
    }
    this.subheading("Experiences");
    for (const item of experiences) {
      this.text(`${item.company} - ${item.period}`, { size: 11, font: "bold" });
      this.text(item.focus);
      for (const mission of item.missions) {
        this.bullet(mission);
      }
      this.spacer(4);
    }
    this.subheading("Formations complementaires");
    for (const item of training) {
      this.text(item.title, { size: 11, font: "bold" });
      this.text(item.provider, { size: 9, color: SOFT });
      this.text(item.detail);
      this.spacer(4);
    }

    this.numberedSection("Competences");
    const groupedSkills = new Map<string, Skill[]>();
    for (const skill of skills) {
      const family = groupedSkills.get(skill.category) ?? [];
      family.push(skill);
      groupedSkills.set(skill.category, family);
    }

    const categories = Array.from(groupedSkills.entries());
    if (!categories.length) {
      this.text("Aucune competence enregistree.", { color: SOFT });
    } else {
      const columns: [string, Skill[]][][] = [[], []];
      const weights = [0, 0];
      for (const category of categories) {
        const target = weights[0] <= weights[1] ? 0 : 1;
        columns[target].push(category);
        weights[target] += category[1].length + 1;
      }

      const gap = 28;
      const columnWidth = (CONTENT_WIDTH - gap) / 2;
      const columnX = [MARGIN, MARGIN + columnWidth + gap];

      columns.forEach((column, columnIndex) => {
        let topY = 110;
        const x = columnX[columnIndex];

        for (const [category, family] of column) {
          if (topY > PAGE_HEIGHT - MARGIN - 80) {
            this.newPage();
            topY = 110;
          }

          topY = this.drawWrapped(
            category,
            x,
            topY,
            columnWidth,
            12,
            "bold",
            ACCENT,
            1.2,
          );
          topY += 10;

          for (const skill of family) {
            if (topY > PAGE_HEIGHT - MARGIN - 60) {
              this.newPage();
              topY = 110;
            }

            topY = this.drawWrapped(
              skill.name,
              x,
              topY,
              columnWidth,
              11,
              "bold",
              INK,
              1.25,
            );
            topY += 6;
            this.page.drawLine({
              start: { x, y: PAGE_HEIGHT - topY },
              end: { x: x + columnWidth, y: PAGE_HEIGHT - topY },
              thickness: 0.5,
              color: RULE,
            });
            topY += 18;
          }

          topY += 14;
        }
      });
    }

    this.numberedSection("Vision et contact");
    this.subheading("Vision");
    for (const paragraph of profile.vision.split(/\n\s*\n/)) {
      if (paragraph.trim()) this.text(paragraph);
    }
    this.spacer(6);
    this.subheading("Coordonnees");
    this.twoColumn("Email", profile.email);
    this.twoColumn("Telephone", profile.phone);
    this.twoColumn("Localisation", profile.location);
    this.twoColumn("Etablissement", profile.school);
    for (const [label, value] of [
      ["LinkedIn", profile.linkedin],
      ["GitHub", profile.github],
      ["Facebook", profile.facebook],
    ]) {
      if (value) this.twoColumn(label, value);
    }

    if (profile.cvUrl) {
      annexes.unshift({
        label: `CV - ${profile.fullName}`,
        url: profile.cvUrl,
        publicId: profile.cvPublicId,
      });
    }

    this.numberedSection("Annexes");
    if (!annexes.length) {
      this.text("Aucun document joint.", { color: SOFT });
    }
    for (const annex of annexes) {
      const asset = await loadAsset(annex.url, annex.publicId);

      if (!asset || !isPdf(asset.bytes)) {
        this.newPage();
        this.subheading(annex.label);
        this.text("Document indisponible lors de la generation.", {
          size: 9,
          color: SOFT,
        });
        continue;
      }

      try {
        const source = await PDFDocument.load(asset.bytes, {
          ignoreEncryption: true,
        });
        await this.appendAnnexPages(source, {
          label: annex.label,
          pageCount: source.getPageCount(),
        });
      } catch {
        this.newPage();
        this.subheading(annex.label);
        this.text("Document illisible lors de la generation.", {
          size: 9,
          color: SOFT,
        });
      }
    }
  }

  private wrapPageContent(
    page: PDFPage,
    matrix: [number, number, number, number, number, number],
  ) {
    page.node.normalize();
    const start = PDFContentStream.of(this.doc.context.obj({}), [
      pushGraphicsState(),
      concatTransformationMatrix(...matrix),
    ]);
    const end = PDFContentStream.of(this.doc.context.obj({}), [
      popGraphicsState(),
    ]);
    page.node.wrapContentStreams(
      this.doc.context.register(start),
      this.doc.context.register(end),
    );
  }

  private async appendAnnexPages(source: PDFDocument, header?: AnnexHeader) {
    const boxX = ANNEX_MARGIN_X;
    const boxY = ANNEX_MARGIN_BOTTOM;
    const boxWidth = PAGE_WIDTH - ANNEX_MARGIN_X * 2;
    const headerLineHeight = 12;
    const headerLines = header
      ? wrapText(safeText(header.label.toUpperCase()), this.bold, 9, boxWidth)
      : [];
    const headerHeight = header
      ? 8 + headerLines.length * headerLineHeight + 12
      : 0;
    const copied = await this.doc.copyPages(source, source.getPageIndices());

    for (const [index, page] of copied.entries()) {
      const mediaBox = page.getMediaBox();
      if (!mediaBox.width || !mediaBox.height) continue;

      const contentTop =
        index === 0 && header ? ANNEX_MARGIN_TOP + headerHeight : ANNEX_MARGIN_TOP;
      const boxHeight = PAGE_HEIGHT - contentTop - ANNEX_MARGIN_BOTTOM;
      const sourceRotation =
        ((page.getRotation().angle % 360) + 360) % 360;
      const displayedWidth =
        sourceRotation % 180 === 0 ? mediaBox.width : mediaBox.height;
      const displayedHeight =
        sourceRotation % 180 === 0 ? mediaBox.height : mediaBox.width;
      const extraRotation = displayedWidth > displayedHeight ? 90 : 0;
      const rotation = (sourceRotation + extraRotation) % 360;
      const rotated = rotation % 180 === 90;
      const finalWidth = rotated ? mediaBox.height : mediaBox.width;
      const finalHeight = rotated ? mediaBox.width : mediaBox.height;
      const scale = Math.min(boxWidth / finalWidth, boxHeight / finalHeight);
      const outWidth = finalWidth * scale;
      const outHeight = finalHeight * scale;
      const bboxX = boxX + (boxWidth - outWidth) / 2;
      const bboxY = boxY + (boxHeight - outHeight) / 2;

      let a = scale;
      let b = 0;
      let c = 0;
      let d = scale;
      let tx = bboxX;
      let ty = bboxY;

      if (rotation === 90) {
        a = 0;
        b = scale;
        c = -scale;
        d = 0;
        tx = bboxX + outWidth;
      } else if (rotation === 180) {
        a = -scale;
        b = 0;
        c = 0;
        d = -scale;
        tx = bboxX + outWidth;
        ty = bboxY + outHeight;
      } else if (rotation === 270) {
        a = 0;
        b = -scale;
        c = scale;
        d = 0;
        ty = bboxY + outHeight;
      }

      const e = tx - (a * mediaBox.x + c * mediaBox.y);
      const f = ty - (b * mediaBox.x + d * mediaBox.y);

      page.setMediaBox(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
      page.setCropBox(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
      page.setRotation(degrees(0));
      this.wrapPageContent(page, [a, b, c, d, e, f]);
      this.doc.addPage(page);
      this.createdPages.push(page);

      if (index === 0 && header) {
        headerLines.forEach((line, lineIndex) => {
          page.drawText(line, {
            x: boxX,
            y:
              PAGE_HEIGHT -
              ANNEX_MARGIN_TOP -
              9 -
              lineIndex * headerLineHeight,
            size: 9,
            font: this.bold,
            color: ACCENT,
          });
        });
        page.drawText(`${header.pageCount} page(s)`, {
          x: boxX,
          y:
            PAGE_HEIGHT -
            ANNEX_MARGIN_TOP -
            9 -
            headerLines.length * headerLineHeight -
            4,
          size: 8,
          font: this.mono,
          color: SOFT,
        });
      }
    }
  }

  private insertSummary() {
    const page = this.doc.insertPage(1, [PAGE_WIDTH, PAGE_HEIGHT]);
    this.createdPages.push(page);
    let cursor = MARGIN;

    page.drawText("SOMMAIRE", {
      x: MARGIN,
      y: PAGE_HEIGHT - cursor - 18,
      size: 18,
      font: this.bold,
      color: ACCENT,
    });
    cursor += 32;
    page.drawLine({
      start: { x: MARGIN, y: PAGE_HEIGHT - cursor },
      end: { x: PAGE_WIDTH - MARGIN, y: PAGE_HEIGHT - cursor },
      thickness: 0.7,
      color: ACCENT,
    });
    cursor += 22;

    const numberColumnWidth = 38;
    const titleWidth = CONTENT_WIDTH - numberColumnWidth - 8;
    const lineHeight = 15;

    for (const section of this.sections) {
      const lines = wrapText(safeText(section.title), this.regular, 11, titleWidth);
      lines.forEach((line, index) => {
        page.drawText(line, {
          x: MARGIN,
          y: PAGE_HEIGHT - cursor - 11 - index * lineHeight,
          size: 11,
          font: this.regular,
          color: INK,
        });
      });
      const number = String(section.page + 2);
      page.drawText(number, {
        x: PAGE_WIDTH - MARGIN - this.bold.widthOfTextAtSize(number, 11),
        y: PAGE_HEIGHT - cursor - 11,
        size: 11,
        font: this.bold,
        color: INK,
      });
      cursor += Math.max(24, lines.length * lineHeight + 9);
    }
  }

  private addFooters() {
    const pages = this.doc.getPages();

    for (const page of this.createdPages) {
      const index = pages.indexOf(page);
      if (index <= 0) continue;

      page.drawLine({
        start: { x: MARGIN, y: 30 },
        end: { x: PAGE_WIDTH - MARGIN, y: 30 },
        thickness: 0.5,
        color: RULE,
      });
      page.drawText("AZANNAÏ - DOSSIER DE CANDIDATURE", {
        x: MARGIN,
        y: 16,
        size: 7,
        font: this.mono,
        color: SOFT,
      });
      const number = String(index + 1);
      page.drawText(number, {
        x: PAGE_WIDTH - MARGIN - this.bold.widthOfTextAtSize(number, 8),
        y: 16,
        size: 8,
        font: this.bold,
        color: ACCENT,
      });
    }
  }

  async save(fullName: string) {
    this.insertSummary();
    this.addFooters();
    this.doc.setTitle(`Dossier de candidature - ${safeText(fullName)}`);
    this.doc.setAuthor(safeText(fullName));
    this.doc.setSubject("Dossier de candidature - portfolio");
    this.doc.setCreator("Azanai Portfolio Admin");
    return this.doc.save({ useObjectStreams: true });
  }
}

export async function buildPortfolioDocument(
  data: PortfolioData,
): Promise<Uint8Array> {
  if (!data.profile) {
    throw new Error("Le profil est requis pour générer le document.");
  }

  const builder = await DocumentBuilder.create();
  await builder.build(data);
  return builder.save(data.profile.fullName);
}
