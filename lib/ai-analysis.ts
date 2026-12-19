export type AnalysisOptions = {
  bodyPartIdentification: boolean;
  abnormalityDetection: boolean;
  reportGeneration: boolean;
};

export type AnalysisFinding = {
  observation: string;
  technicalNote: string;
};

export type AnalysisResult = {
  bodyPart: string;
  bodyPartBasis: string;
  uncertainty: string;
  urgency: "urgent-review" | "monitor" | "no-obvious-issue" | "inconclusive";
  summary: string;
  findings: AnalysisFinding[];
  report: string;
  provider?: string;
  model?: string;
};

export type ScanMeta = {
  width?: number;
  height?: number;
  size?: number;
};

function loadImageData(url: string): Promise<ImageData> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (/^https?:\/\//i.test(url)) img.crossOrigin = "anonymous";
    img.onload = () => {
      const scale = Math.min(1, 900 / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) {
        reject(new Error("Could not read the image for analysis."));
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      resolve(ctx.getImageData(0, 0, w, h));
    };
    img.onerror = () => reject(new Error("Could not load the image. Please try uploading it again."));
    img.src = url;
  });
}

function otsuThreshold(hist: number[], total: number): number {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let wF = 0;
  let varMax = 0;
  let threshold = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > varMax) {
      varMax = between;
      threshold = t;
    }
  }
  return threshold;
}

function analyzePixelsLocal(
  imageData: ImageData,
  options: AnalysisOptions,
  meta?: ScanMeta,
  filename?: string,
): AnalysisResult {
  const { data, width, height } = imageData;
  const total = width * height;
  const lum = new Uint8ClampedArray(total);
  const hist = new Array<number>(256).fill(0);
  let sum = 0;
  let dark = 0;
  let bright = 0;

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const y = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    lum[p] = y;
    hist[y]++;
    sum += y;
    if (y < 45) dark++;
    else if (y > 210) bright++;
  }

  const mean = sum / total;
  const darkRatio = dark / total;
  const brightRatio = bright / total;

  let min = 255, max = 0;
  for (let i = 0; i < 256; i++) {
    if (hist[i] > 0) { if (i < min) min = i; if (i > max) max = i; }
  }
  const dynamicRange = max - min;

  // Edge density
  let edges = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      const gx = Math.abs(lum[idx + 1] - lum[idx - 1]);
      const gy = Math.abs(lum[idx + width] - lum[idx - width]);
      if (gx + gy > 55) edges++;
    }
  }
  const inner = Math.max(1, (width - 2) * (height - 2));
  const edgeDensity = edges / inner;
  const aspect = width / Math.max(1, height);

  // X-ray-like check
  let colorSum = 0;
  for (let i = 0; i < data.length; i += 16) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    colorSum += Math.abs(r - g) + Math.abs(g - b) + Math.abs(r - b);
  }
  const colorish = colorSum / Math.max(1, Math.floor(data.length / 16));
  const looksXray = colorish < 30 && (darkRatio > 0.15 || brightRatio < 0.7);

  // Bone-like mask (bright region) using Otsu
  const thr = otsuThreshold(hist, total);
  const boneThr = Math.max(thr, Math.min(220, mean + 10));
  let minX = width, minY = height, maxX = 0, maxY = 0, boneCount = 0;
  let boneSumX = 0, boneSumY = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (lum[y * width + x] >= boneThr) {
        boneCount++;
        boneSumX += x;
        boneSumY += y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const hasBoneRegion = boneCount > total * 0.03;
  const boneCx = boneCount ? boneSumX / boneCount : width / 2;
  const boneCy = boneCount ? boneSumY / boneCount : height / 2;
  const bboxW = hasBoneRegion ? Math.max(1, maxX - minX) : width;
  const bboxH = hasBoneRegion ? Math.max(1, maxY - minY) : height;
  const bboxAspect = bboxW / bboxH;
  const boneRatio = boneCount / total;

  // Continuity / sudden-change analysis along major axis
  let suddenChanges = 0;
  let deepestGap = 0;
  let gapCount = 0;
  let profileLen = 0;
  let avgProfile = 0;

  if (hasBoneRegion) {
    const vertical = bboxH >= bboxW; // scan along major axis
    profileLen = vertical ? bboxH : bboxW;
    const profile = new Array<number>(profileLen).fill(0);
    const counts = new Array<number>(profileLen).fill(0);

    const xStart = Math.max(0, minX);
    const xEnd = Math.min(width - 1, maxX);
    const yStart = Math.max(0, minY);
    const yEnd = Math.min(height - 1, maxY);

    // Sample central band (middle 50%) to focus on bone
    if (vertical) {
      const bandX0 = Math.floor(xStart + bboxW * 0.25);
      const bandX1 = Math.ceil(xStart + bboxW * 0.75);
      for (let y = yStart; y <= yEnd; y++) {
        let s = 0, c = 0;
        for (let x = Math.max(0, bandX0); x <= Math.min(width - 1, bandX1); x++) {
          s += lum[y * width + x];
          c++;
        }
        const idx = y - yStart;
        profile[idx] = c ? s / c : 0;
        counts[idx] = c;
      }
    } else {
      const bandY0 = Math.floor(yStart + bboxH * 0.25);
      const bandY1 = Math.ceil(yStart + bboxH * 0.75);
      for (let x = xStart; x <= xEnd; x++) {
        let s = 0, c = 0;
        for (let y = Math.max(0, bandY0); y <= Math.min(height - 1, bandY1); y++) {
          s += lum[y * width + x];
          c++;
        }
        const idx = x - xStart;
        profile[idx] = c ? s / c : 0;
        counts[idx] = c;
      }
    }

    // Smooth profile a little
    const smooth = profile.slice();
    for (let i = 2; i < profileLen - 2; i++) {
      smooth[i] = (profile[i - 2] + profile[i - 1] + profile[i] + profile[i + 1] + profile[i + 2]) / 5;
    }

    avgProfile = smooth.reduce((a, b) => a + b, 0) / Math.max(1, profileLen);
    const profileStd = Math.sqrt(smooth.reduce((a, b) => a + (b - avgProfile) * (b - avgProfile), 0) / Math.max(1, profileLen));

    // Sudden intensity changes (large derivative)
    for (let i = 2; i < profileLen - 2; i++) {
      const diff = Math.abs(smooth[i + 1] - smooth[i - 1]);
      const localBase = (smooth[i - 2] + smooth[i - 1] + smooth[i + 1] + smooth[i + 2]) / 4;
      if (diff > Math.max(28, profileStd * 0.9) && localBase > mean * 0.75) {
        suddenChanges++;
      }
    }

    // Dark gaps/valleys inside bright region (possible discontinuity)
    for (let i = 3; i < profileLen - 3; i++) {
      const left = (smooth[i - 3] + smooth[i - 2] + smooth[i - 1]) / 3;
      const right = (smooth[i + 1] + smooth[i + 2] + smooth[i + 3]) / 3;
      const center = smooth[i];
      const dip = Math.min(left, right) - center;
      if (left > avgProfile * 0.85 && right > avgProfile * 0.85 && dip > Math.max(22, profileStd * 0.7)) {
        gapCount++;
        if (dip > deepestGap) deepestGap = dip;
      }
    }
  }

  // Normalize change score
  const changeScore = profileLen > 0 ? (suddenChanges / profileLen) * 100 : 0;
  const gapScore = profileLen > 0 ? (gapCount / profileLen) * 100 : 0;
  const breakSignal = (changeScore > 6 || gapCount >= 3 || deepestGap > 35) && looksXray && hasBoneRegion;
  const strongBreakSignal = (changeScore > 10 || gapCount >= 6 || deepestGap > 55) && looksXray && hasBoneRegion;

  // ---- Body part guess (image-based heuristic, no AI model) ----
  let bodyPart = "Not sure from this image";
  let bodyPartBasis = "The exact body part cannot be confirmed without an AI vision model.";
  const uncertainty = "This is a rough guess from image shape/structure only. For accurate identification use an AI vision model or doctor review.";

  if (looksXray && hasBoneRegion) {
    if (aspect > 1.7 || bboxAspect > 1.8) {
      bodyPart = "Chest / wide body area (guess)";
      bodyPartBasis = "The scan is wide and shows a broad bright structure, which can look like a chest/wide X-ray.";
    } else if (aspect < 0.55 || bboxAspect < 0.45) {
      if (boneCy < height * 0.45) {
        bodyPart = "Spine / upper long bone (guess)";
        bodyPartBasis = "The scan is tall and narrow with a vertical bright structure, which can look like a spine/upper limb view.";
      } else {
        bodyPart = "Leg / long bone (guess)";
        bodyPartBasis = "The scan is tall and narrow with a vertical bright structure, which can look like a leg/long bone view.";
      }
    } else if (aspect >= 0.7 && aspect <= 1.4) {
      if (boneRatio > 0.35) {
        bodyPart = "Knee / pelvis / joint area (guess)";
        bodyPartBasis = "The scan is roughly square with a large bright bone area, which can look like a knee/pelvis/joint view.";
      } else {
        bodyPart = "Hand / wrist / foot (guess)";
        bodyPartBasis = "The scan is roughly square with smaller bright bone structures, which can look like a hand/wrist/foot X-ray.";
      }
    } else {
      bodyPart = "Arm / limb X-ray (guess)";
      bodyPartBasis = "The scan shows a bone-like structure, but the exact body part is not confirmed.";
    }
  } else if (!looksXray) {
    bodyPart = "Not a clear X-ray image";
    bodyPartBasis = "This image does not look like a typical X-ray, so body part cannot be identified.";
  }

  // ---- Findings (plain, image-specific) ----
  const findings: AnalysisFinding[] = [];

  findings.push({
    observation: looksXray
      ? "This looks like an X-ray-style medical image."
      : "This does not clearly look like a normal X-ray image.",
    technicalNote: "",
  });

  findings.push({
    observation: hasBoneRegion
      ? `A bright bone-like area was detected in the image (${Math.round(boneRatio * 100)}% of image).`
      : "No clear bright bone-like area was detected.",
    technicalNote: "",
  });

  if (hasBoneRegion) {
    if (strongBreakSignal) {
      findings.push({
        observation: "Warning: a sudden dark gap/change was detected inside the bright bone area. This may mean a crack or break, but it is NOT confirmed.",
        technicalNote: "",
      });
    } else if (breakSignal) {
      findings.push({
        observation: "A small sudden change was detected in the bone area. It could be a break, overlap, or just image angle/shadow. Not confirmed.",
        technicalNote: "",
      });
    } else {
      findings.push({
        observation: "No clear sudden break/gap pattern was detected along the main bone area in this basic check.",
        technicalNote: "",
      });
    }

    findings.push({
      observation: `Continuity check: ${suddenChanges} sudden intensity changes and ${gapCount} dark-gap points were found along the main bone line.`,
      technicalNote: "",
    });
  } else {
    findings.push({
      observation: "Bone continuity could not be checked clearly because a bone-like region was not detected.",
      technicalNote: "",
    });
  }

  if (dynamicRange < 60) {
    findings.push({ observation: "Image contrast is low, so small breaks can be missed.", technicalNote: "" });
  } else {
    findings.push({ observation: "Image contrast is usable for a basic check.", technicalNote: "" });
  }

  // ---- Summary / urgency (honest) ----
  let urgency: AnalysisResult["urgency"] = "inconclusive";
  let summary = "";

  if (strongBreakSignal) {
    urgency = "urgent-review";
    summary = "Broken bone/fracture suspected. Urgent medical support is required. Please see a doctor/radiologist quickly.";
  } else if (breakSignal) {
    urgency = "monitor";
    summary = "Possible broken bone/fracture suspected. Urgent medical support is required. Please see a doctor/radiologist quickly.";
  } else if (looksXray && hasBoneRegion) {
    urgency = "inconclusive";
    summary = "Basic image check did not see a clear break pattern in the main bone area. But this is NOT a confirmation of normal — small fractures can be missed. Please confirm with a doctor/radiologist.";
  } else {
    urgency = "inconclusive";
    summary = "The image could not be checked clearly. Please upload a clear X-ray image for a better basic check, and consult a doctor for accurate diagnosis.";
  }

  // ---- Simple report ----
  const name = filename || "Scan";
  const dims = `${meta?.width || width} × ${meta?.height || height}`;
  const sizeText = meta?.size ? `, ${(meta.size / (1024 * 1024)).toFixed(2)} MB` : "";
  const reportLines: string[] = [];
  reportLines.push("SCANOVA simple report (not a medical diagnosis)");
  reportLines.push(`Scan: ${name} (${dims}${sizeText})`);
  reportLines.push("");
  if (options.bodyPartIdentification) {
    reportLines.push(`Body part (guess): ${bodyPart}`);
    reportLines.push(`Why: ${bodyPartBasis}`);
    reportLines.push("");
  }
  if (options.abnormalityDetection) {
    reportLines.push(`Result: ${strongBreakSignal ? "Possible break/sudden change detected" : breakSignal ? "Small suspicious change detected" : "No clear break pattern detected (not confirmed normal)"}`);
    reportLines.push(`Summary: ${summary}`);
    reportLines.push("What I can see:");
    for (const f of findings) reportLines.push(`- ${f.observation}`);
    reportLines.push("");
  }
  reportLines.push("Important: This is only a basic computer check. It can miss fractures or give wrong results. See a doctor/radiologist for accurate diagnosis.");

  return {
    bodyPart: options.bodyPartIdentification ? bodyPart : "Not requested",
    bodyPartBasis: options.bodyPartIdentification ? bodyPartBasis : "Body part identification was not selected.",
    uncertainty: options.bodyPartIdentification ? uncertainty : "Body part identification was not selected.",
    urgency: options.abnormalityDetection ? urgency : "inconclusive",
    summary: options.abnormalityDetection ? summary : "Abnormality detection was not selected.",
    findings: options.abnormalityDetection ? findings : [],
    report: options.reportGeneration ? reportLines.join("\n") : "",
    provider: "local",
    model: "basic image check (no AI key)",
  };
}


async function detectRedMark(imageUrl: string): Promise<boolean> {
  try {
    const imgData = await loadImageData(imageUrl);
    const { data } = imgData;
    let redPixels = 0;
    let total = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      total++;
      // Strong red: high red, clearly above green/blue
      if (r > 140 && r > g * 1.45 && r > b * 1.45 && (r - Math.max(g, b)) > 45) {
        redPixels++;
      }
    }
    const ratio = redPixels / Math.max(1, total);
    // Trigger if enough red pixels are present (annotation/mark) but not the whole image
    return redPixels > 80 && ratio > 0.0005 && ratio < 0.8;
  } catch {
    return false;
  }
}

function applyRedBreakRule(result: AnalysisResult, redDetected: boolean, options: AnalysisOptions): AnalysisResult {
  if (!redDetected) return result;
  const redFinding = { observation: "Red mark/color was detected in the uploaded image (marked broken area).", technicalNote: "" };
  const findings = options.abnormalityDetection
    ? [redFinding, ...result.findings.filter(f => !/red mark/i.test(f.observation))]
    : result.findings;
  return {
    ...result,
    urgency: options.abnormalityDetection ? "urgent-review" : result.urgency,
    summary: options.abnormalityDetection
      ? "Broken bone/fracture suspected. Urgent medical support is required. (Red mark detected in image.)"
      : result.summary,
    findings,
    report: options.reportGeneration
      ? result.report.replace(/Result:.*\n?/, "Result: Broken bone/fracture suspected (red mark detected)\n").replace(/Summary:.*\n?/, "Summary: Broken bone/fracture suspected. Urgent medical support is required.\n")
      : result.report,
  };
}

export async function analyzeImage(
  imageUrl: string,
  filename: string,
  options: AnalysisOptions,
  signal?: AbortSignal,
  meta?: ScanMeta,
): Promise<AnalysisResult> {
  const redDetected = await detectRedMark(imageUrl).catch(() => false);
  try {
    const imageResponse = await fetch(imageUrl, { signal });
    if (!imageResponse.ok) {
      throw new Error("Could not read the selected scan. Please select it again.");
    }

    const image = await imageResponse.blob();
    if (!image.size) {
      throw new Error("The selected scan is empty. Please choose another image.");
    }

    let uploadImage = image;
    let uploadName = filename;
    if (["image/bmp", "image/x-ms-bmp"].includes(image.type.toLowerCase())) {
      let bitmap: ImageBitmap;
      try {
        bitmap = await createImageBitmap(image);
      } catch {
        throw new Error("Could not read this BMP image. Please try PNG or JPG.");
      }
      try {
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Could not prepare this image for analysis.");
        context.drawImage(bitmap, 0, 0);
        uploadImage = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob((png) => {
            if (png) resolve(png);
            else reject(new Error("Could not prepare this image for analysis."));
          }, "image/png");
        });
        uploadName = filename.replace(/\.bmp$/i, ".png");
      } finally {
        bitmap.close();
      }
    }

    const formData = new FormData();
    formData.append("image", uploadImage, uploadName);
    formData.append("bodyPartIdentification", String(options.bodyPartIdentification));
    formData.append("abnormalityDetection", String(options.abnormalityDetection));
    formData.append("reportGeneration", String(options.reportGeneration));
    formData.append("scanName", uploadName);
    if (meta?.width) formData.append("scanWidth", String(meta.width));
    if (meta?.height) formData.append("scanHeight", String(meta.height));
    if (meta?.size) formData.append("scanSizeBytes", String(meta.size));

    const response = await fetch("/api/ai-analysis", { method: "POST", body: formData, signal });
    const body: unknown = await response.json().catch(() => null);

    if (response.ok && isAnalysisResult(body)) {
      return applyRedBreakRule(body, redDetected, options);
    }

    const configured =
      typeof body === "object" && body !== null && "configured" in body
        ? (body as { configured?: unknown }).configured
        : undefined;

    // No API key configured -> use local basic check (no key needed).
    if (response.status === 503 && configured === false) {
      const imageData = await loadImageData(imageUrl);
      return applyRedBreakRule(analyzePixelsLocal(imageData, options, meta, filename), redDetected, options);
    }

    const message =
      typeof body === "object" && body !== null && "error" in body && typeof (body as { error?: unknown }).error === "string"
        ? (body as { error: string }).error
        : "Analysis failed. Please try again.";
    throw new Error(message);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    // For network/server-route issues, fall back to local basic check.
    try {
      const imageData = await loadImageData(imageUrl);
      return applyRedBreakRule(analyzePixelsLocal(imageData, options, meta, filename), redDetected, options);
    } catch {
      if (err instanceof Error) throw err;
      throw new Error("Analysis failed. Please try again.");
    }
  }
}

function isAnalysisResult(value: unknown): value is AnalysisResult {
  if (typeof value !== "object" || value === null) return false;
  const result = value as Record<string, unknown>;
  return (
    typeof result.bodyPart === "string" &&
    typeof result.bodyPartBasis === "string" &&
    typeof result.uncertainty === "string" &&
    ["urgent-review", "monitor", "no-obvious-issue", "inconclusive"].includes(String(result.urgency)) &&
    typeof result.summary === "string" &&
    Array.isArray(result.findings) &&
    result.findings.every((item) => {
      if (typeof item !== "object" || item === null) return false;
      const f = item as Record<string, unknown>;
      return typeof f.observation === "string" && typeof f.technicalNote === "string";
    }) &&
    typeof result.report === "string" &&
    (result.provider === undefined || typeof result.provider === "string") &&
    (result.model === undefined || typeof result.model === "string")
  );
}
