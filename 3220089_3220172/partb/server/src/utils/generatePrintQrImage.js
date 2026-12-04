import QRCode from "qrcode";
import { createCanvas, loadImage, registerFont } from "canvas";
import path from "path";
import {
  colorizeQrImage,
  trimTransparent,
  resolveFillStyle,
  wrapText,
} from "./qrImageHelpers.js";

registerFont(path.join(process.cwd(), "fonts", "DejaVuSans-Bold.ttf"), {
  family: "PrintFont",
});

export async function generatePrintQrImage(url, config = {}) {
  try {
    const qrColor = config.qrColor || config.color || "#000000";
    const textColor = config.textColor || qrColor;
    const text = String(config.textPrint ?? config.text ?? "").trim();
    const textPosition = config.textPosition === "top" ? "top" : "bottom";
    const width = Number(config.size) || 3540;

    const parsedGap = Number(config.gap);
    const gap = Number.isFinite(parsedGap) ? parsedGap : Math.round(width * 0.02);
    const qrRawBuffer = await QRCode.toBuffer(url, {
      type: "png",
      width,
      margin: 4,
      errorCorrectionLevel: "H",
      color: { dark: "#000000", light: "#00000000" },
    });

    let qrCanvas = await loadImage(qrRawBuffer);
    qrCanvas = colorizeQrImage(qrCanvas, qrColor);
    qrCanvas = trimTransparent(qrCanvas);

    // ⚠️ SAFETY: επιβεβαίωσε ότι το QR canvas έχει έγκυρες διαστάσεις
    if (!qrCanvas || !qrCanvas.width || !qrCanvas.height) {
      throw new Error(
        `Invalid QR canvas after colorize/trim (width=${qrCanvas?.width}, height=${qrCanvas?.height}). qrColor was: ${JSON.stringify(qrColor)}`
      );
    }

    const qrW = qrCanvas.width;
    const qrH = qrCanvas.height;

    let fontSize = Math.round(width * 0.1);
    const padding = Math.round(width * 0.01);
    const maxTextWidth = qrW;

    const hasText = text.length > 0;
    const measureCanvas = createCanvas(10, 10);
    const measureCtx = measureCanvas.getContext("2d");
    // Production T-shirt slogans have intentional two-line typography.
    // Measure using the actual print font, not the canvas default 10px font.
    measureCtx.font = `bold ${fontSize}px "PrintFont"`;
    const normalizedText = text.toUpperCase().replace(/\\s+/g, " ").trim();
    const fixedLines = {
      "SCAN TO DISCOVER": ["SCAN TO", "DISCOVER"],
      "WANNA RIDE WITH ME": ["WANNA RIDE", "WITH ME"],
    };
    // Only accessory callers opt in. Keep the existing shirt typography and
    // modular DTF artwork exactly as before.
    const singleLine = config.singleLineText === true;
    const slogan = singleLine ? text.toUpperCase().replace(/\s+/g, " ").trim() : normalizedText;
    const lines = !hasText ? [] : singleLine ? [slogan] : (fixedLines[normalizedText] ||
      wrapText(measureCtx, normalizedText, maxTextWidth));
    if (hasText && singleLine) {
      // Fit the whole slogan at its largest allowed font size, with a small
      // horizontal breathing margin. Do not shrink or stretch the QR itself.
      const limit = maxTextWidth * 0.98;
      let low = 1;
      let high = fontSize;
      let best = 0;
      while (low <= high) {
        const candidate = Math.floor((low + high) / 2);
        measureCtx.font = `bold ${candidate}px "PrintFont"`;
        if (measureCtx.measureText(slogan).width <= limit) {
          best = candidate;
          low = candidate + 1;
        } else {
          high = candidate - 1;
        }
      }
      if (!best) throw new Error("QR slogan exceeds printable width");
      fontSize = best;
      measureCtx.font = `bold ${fontSize}px "PrintFont"`;
    }
    const lineHeight = Math.round(fontSize * 1.15);
    if (lines.some(line => measureCtx.measureText(line).width > maxTextWidth)) {
      throw new Error("QR slogan exceeds printable width");
    }
    const textBlockHeight = hasText ? lines.length * lineHeight : 0;

    const canvasWidth = qrW + padding * 2;
    const canvasHeight = qrH + padding * 2 + (hasText ? textBlockHeight + gap : 0);

    // ⚠️ SAFETY: επιβεβαίωσε έγκυρες διαστάσεις πριν το createCanvas
    if (
      !Number.isFinite(canvasWidth) ||
      !Number.isFinite(canvasHeight) ||
      canvasWidth <= 0 ||
      canvasHeight <= 0
    ) {
      throw new Error(
        `Invalid final canvas dimensions: ${canvasWidth}x${canvasHeight} (qrW=${qrW}, qrH=${qrH}, padding=${padding}, textBlockHeight=${textBlockHeight}, gap=${gap})`
      );
    }

    const canvas = createCanvas(canvasWidth, canvasHeight);
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvasWidth, canvasHeight);

    if (hasText) {
      ctx.font = `bold ${fontSize}px "PrintFont"`;
      ctx.textAlign = "center";
      ctx.fillStyle = resolveFillStyle(ctx, textColor, canvasWidth, textBlockHeight);
      ctx.textBaseline = "top";
    }

    const center = canvasWidth / 2;

    if (hasText) {
      if (textPosition === "top") {
        lines.forEach((line, i) => ctx.fillText(line, center, padding + i * lineHeight));
        ctx.drawImage(qrCanvas, padding, padding + textBlockHeight + gap);
      } else {
        ctx.drawImage(qrCanvas, padding, padding);
        const textStartY = padding + qrH + gap;
        lines.forEach((line, i) => ctx.fillText(line, center, textStartY + i * lineHeight));
      }
    } else {
      ctx.drawImage(qrCanvas, padding, padding);
    }

    const buffer = canvas.toBuffer("image/png");
    console.log("PRINT FINAL IMAGE:", {
      qrColor, textColor, text, textPosition,
      canvasWidth, canvasHeight, lines: lines.length, bytes: buffer.length,
    });
    return buffer;
  } catch (err) {
    console.error("generatePrintQrImage ERROR:", err);
    throw err;
  }
}