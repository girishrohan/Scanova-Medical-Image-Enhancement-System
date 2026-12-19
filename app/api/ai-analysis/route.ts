export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_IMAGE_SIZE = 30 * 1024 * 1024;
const MAX_REQUEST_SIZE = MAX_IMAGE_SIZE + 1024 * 1024;
const supportedMimeTypes = new Set(["image/png", "image/jpeg", "image/webp"]);

const urgencyTiers = [
  "urgent-review",
  "monitor",
  "no-obvious-issue",
  "inconclusive",
] as const;

type AnalysisFlags = {
  bodyPartIdentification: boolean;
  abnormalityDetection: boolean;
  reportGeneration: boolean;
};

type VisionResult = {
  bodyPart: string;
  bodyPartBasis: string;
  uncertainty: string;
  urgency: (typeof urgencyTiers)[number];
  summary: string;
  findings: Array<{ observation: string; technicalNote: string }>;
  report: string;
};

const responseSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    bodyPart: { type: "string" },
    bodyPartBasis: { type: "string" },
    uncertainty: { type: "string" },
    urgency: { type: "string", enum: urgencyTiers },
    summary: { type: "string" },
    findings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          observation: { type: "string" },
          technicalNote: { type: "string" },
        },
        required: ["observation", "technicalNote"],
      },
    },
    report: { type: "string" },
  },
  required: [
    "bodyPart",
    "bodyPartBasis",
    "uncertainty",
    "urgency",
    "summary",
    "findings",
    "report",
  ],
} as const;

const geminiSchema = {
  type: "OBJECT",
  properties: {
    bodyPart: { type: "STRING" },
    bodyPartBasis: { type: "STRING" },
    uncertainty: { type: "STRING" },
    urgency: { type: "STRING", enum: urgencyTiers },
    summary: { type: "STRING" },
    findings: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          observation: { type: "STRING" },
          technicalNote: { type: "STRING" },
        },
        required: ["observation", "technicalNote"],
      },
    },
    report: { type: "STRING" },
  },
  required: [
    "bodyPart",
    "bodyPartBasis",
    "uncertainty",
    "urgency",
    "summary",
    "findings",
    "report",
  ],
} as const;

type ProviderName = "openai" | "openrouter" | "gemini";

type ProviderConfig = {
  name: ProviderName;
  apiKey: string;
  model: string;
};

function jsonError(error: string, status: number, extra?: Record<string, unknown>) {
  return Response.json({ error, retryable: status >= 500 || status === 429, ...extra }, { status });
}

function readFlag(formData: FormData, key: keyof AnalysisFlags): boolean | null {
  const value = formData.get(key);
  if (value === "true") return true;
  if (value === "false") return false;
  return null;
}

function matchesImageSignature(bytes: Uint8Array, mimeType: string): boolean {
  if (mimeType === "image/png") {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (mimeType === "image/jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  return (
    mimeType === "image/webp" &&
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  );
}

function isVisionResult(value: unknown): value is VisionResult {
  if (typeof value !== "object" || value === null) return false;
  const result = value as Record<string, unknown>;
  return (
    typeof result.bodyPart === "string" &&
    typeof result.bodyPartBasis === "string" &&
    typeof result.uncertainty === "string" &&
    typeof result.urgency === "string" &&
    urgencyTiers.includes(result.urgency as (typeof urgencyTiers)[number]) &&
    typeof result.summary === "string" &&
    Array.isArray(result.findings) &&
    result.findings.length <= 8 &&
    result.findings.every((item) => {
      if (typeof item !== "object" || item === null) return false;
      const f = item as Record<string, unknown>;
      return typeof f.observation === "string" && typeof f.technicalNote === "string";
    }) &&
    typeof result.report === "string"
  );
}

function getOpenAIOutputText(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const record = payload as Record<string, unknown>;
  if (Array.isArray(record.output)) {
    for (const item of record.output) {
      if (typeof item !== "object" || item === null || !("content" in item)) continue;
      const content = (item as { content?: unknown }).content;
      if (!Array.isArray(content)) continue;
      for (const part of content) {
        if (
          typeof part === "object" &&
          part !== null &&
          (part as { type?: unknown }).type === "output_text" &&
          typeof (part as { text?: unknown }).text === "string"
        ) {
          return (part as { text: string }).text;
        }
      }
    }
  }
  if (typeof record.output_text === "string" && record.output_text.trim()) return record.output_text;
  return getChatCompletionText(payload);
}

function getChatCompletionText(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const message = (choices[0] as { message?: { content?: unknown } })?.message;
  const content = message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    const text = content
      .map((p) => (typeof p === "object" && p !== null && "text" in p ? (p as { text?: unknown }).text : null))
      .filter((t): t is string => typeof t === "string")
      .join("");
    return text || null;
  }
  return null;
}

function getGeminiText(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const candidates = (payload as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  const content = (candidates[0] as { content?: { parts?: unknown } })?.content;
  const parts = content?.parts;
  if (!Array.isArray(parts)) return null;
  const text = parts
    .map((p) => (typeof p === "object" && p !== null && "text" in p ? (p as { text?: unknown }).text : null))
    .filter((t): t is string => typeof t === "string")
    .join("");
  return text || null;
}

function resolveProvider(): ProviderConfig | null {
  const openai = process.env.OPENAI_API_KEY?.trim();
  if (openai) {
    return { name: "openai", apiKey: openai, model: process.env.OPENAI_VISION_MODEL?.trim() || "gpt-4.1-mini" };
  }
  const openrouter = process.env.OPENROUTER_API_KEY?.trim();
  if (openrouter) {
    return { name: "openrouter", apiKey: openrouter, model: process.env.OPENROUTER_VISION_MODEL?.trim() || "openai/gpt-4.1-mini" };
  }
  const gemini = process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim();
  if (gemini) {
    return {
      name: "gemini",
      apiKey: gemini,
      model: process.env.GEMINI_VISION_MODEL?.trim() || process.env.GOOGLE_VISION_MODEL?.trim() || "gemini-2.0-flash",
    };
  }
  return null;
}

async function callProvider(
  provider: ProviderConfig,
  instructions: string,
  imageDataUrl: string,
  mimeType: string,
  imageBytes: Uint8Array,
): Promise<Response> {
  const signal = AbortSignal.timeout(60_000);

  if (provider.name === "openai") {
    return fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: `Bearer ${provider.apiKey}`, "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        model: provider.model,
        temperature: 0.1,
        input: [
          {
            role: "user",
            content: [
              { type: "input_text", text: instructions },
              { type: "input_image", image_url: imageDataUrl, detail: "high" },
            ],
          },
        ],
        text: { format: { type: "json_schema", name: "scan_visual_findings", strict: true, schema: responseSchema } },
      }),
    });
  }

  if (provider.name === "openrouter") {
    return fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://scanova.local",
        "X-Title": "SCANOVA",
      },
      signal,
      body: JSON.stringify({
        model: provider.model,
        temperature: 0.1,
        messages: [
          { role: "user", content: [{ type: "text", text: instructions }, { type: "image_url", image_url: { url: imageDataUrl } }] },
        ],
        response_format: { type: "json_schema", json_schema: { name: "scan_visual_findings", strict: true, schema: responseSchema } },
      }),
    });
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(provider.model)}:generateContent`;
  return fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": provider.apiKey },
    signal,
    body: JSON.stringify({
      contents: [
        { role: "user", parts: [{ text: instructions }, { inline_data: { mime_type: mimeType, data: Buffer.from(imageBytes).toString("base64") } }] },
      ],
      generationConfig: { responseMimeType: "application/json", responseSchema: geminiSchema, temperature: 0.1 },
    }),
  });
}

function extractOutputText(provider: ProviderConfig, payload: unknown): string | null {
  if (provider.name === "openai") return getOpenAIOutputText(payload);
  if (provider.name === "openrouter") return getChatCompletionText(payload);
  return getGeminiText(payload);
}

function providerLabel(provider: ProviderConfig): string {
  if (provider.name === "openai") return "OpenAI";
  if (provider.name === "openrouter") return "OpenRouter";
  return "Gemini";
}

export async function GET() {
  const provider = resolveProvider();
  return Response.json(
    {
      configured: Boolean(provider),
      provider: provider ? provider.name : null,
      model: provider ? provider.model : null,
      supportedEnvVars: ["OPENAI_API_KEY", "OPENROUTER_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"],
      message: provider
        ? `Vision provider configured (${providerLabel(provider)} / ${provider.model}).`
        : "No vision provider key found. Set one of the supported server environment variables.",
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

function parseDataUrl(value: string): { mimeType: string; bytes: Uint8Array } | null {
  const match = value.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) return null;
  const mimeType = match[1].toLowerCase();
  try {
    const bytes = new Uint8Array(Buffer.from(match[2].replace(/\s/g, ""), "base64"));
    return bytes.length ? { mimeType, bytes } : null;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > MAX_REQUEST_SIZE) return jsonError("Image exceeds the 30 MB upload limit.", 413);

  const contentType = (request.headers.get("content-type") || "").toLowerCase();
  let imageBytes: Uint8Array;
  let mimeType: string;
  let flags: AnalysisFlags;
  let scanName = "uploaded-scan";
  let scanWidth = 0;
  let scanHeight = 0;
  let scanSizeBytes = 0;

  if (contentType.includes("multipart/form-data")) {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return jsonError("Send the image and analysis options as multipart form data.", 400);
    }

    const image = formData.get("image");
    if (!(image instanceof File) || image.size === 0) return jsonError("A non-empty image file is required.", 400);
    if (image.size > MAX_IMAGE_SIZE) return jsonError("Image exceeds the 30 MB upload limit.", 413);

    mimeType = image.type.toLowerCase();
    if (!supportedMimeTypes.has(mimeType)) return jsonError("Use a PNG, JPEG, or WebP image for vision analysis.", 415);

    flags = {
      bodyPartIdentification: readFlag(formData, "bodyPartIdentification") ?? false,
      abnormalityDetection: readFlag(formData, "abnormalityDetection") ?? false,
      reportGeneration: readFlag(formData, "reportGeneration") ?? false,
    };
    for (const key of Object.keys(flags) as (keyof AnalysisFlags)[]) {
      if (readFlag(formData, key) === null) return jsonError(`The ${key} option must be true or false.`, 400);
    }

    scanName = String(formData.get("scanName") || image.name || "uploaded-scan").slice(0, 160);
    scanWidth = Number(formData.get("scanWidth") || 0);
    scanHeight = Number(formData.get("scanHeight") || 0);
    scanSizeBytes = Number(formData.get("scanSizeBytes") || image.size || 0);
    imageBytes = new Uint8Array(await image.arrayBuffer());
  } else if (contentType.includes("application/json")) {
    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonError("Send a valid JSON body.", 400);
    }
    const raw = typeof body.imageDataUrl === "string" ? body.imageDataUrl : typeof body.image === "string" ? body.image : "";
    const parsed = parseDataUrl(raw);
    if (!parsed) return jsonError("Provide imageDataUrl as a base64 PNG/JPEG/WebP data URL.", 400);
    mimeType = parsed.mimeType;
    imageBytes = parsed.bytes;
    if (imageBytes.byteLength > MAX_IMAGE_SIZE) return jsonError("Image exceeds the 30 MB upload limit.", 413);
    flags = {
      bodyPartIdentification: body.bodyPartIdentification === true,
      abnormalityDetection: body.abnormalityDetection === true,
      reportGeneration: body.reportGeneration === true,
    };
    scanName = String(body.scanName || "uploaded-scan").slice(0, 160);
    scanWidth = Number(body.scanWidth || 0);
    scanHeight = Number(body.scanHeight || 0);
    scanSizeBytes = Number(body.scanSizeBytes || imageBytes.byteLength || 0);
  } else {
    return jsonError("Send the image as multipart form data (or JSON with imageDataUrl).", 415);
  }

  if (!supportedMimeTypes.has(mimeType)) return jsonError("Use a PNG, JPEG, or WebP image for vision analysis.", 415);
  if (!Object.values(flags).some(Boolean)) return jsonError("Select at least one analysis option.", 400);

  if (!matchesImageSignature(imageBytes, mimeType)) {
    return jsonError("The uploaded bytes do not match the declared image type.", 400);
  }

  const provider = resolveProvider();
  if (!provider) {
    return jsonError(
      "Vision analysis is not configured. Add one of these server environment variables: OPENAI_API_KEY, OPENROUTER_API_KEY, or GEMINI_API_KEY (or GOOGLE_API_KEY). For local dev use .env.local; for Vercel set it in Project Settings → Environment Variables, then redeploy/retry.",
      503,
      { configured: false },
    );
  }

  // Rebuild data URL from raw bytes (never trust a client-supplied prefix).
  const imageDataUrl = `data:${mimeType};base64,${Buffer.from(imageBytes).toString("base64")}`;

  const instructions = [
    "You are analyzing a medical scan image for educational visual assistance (NOT a diagnosis). Inspect the actual image pixels carefully.",
    "Do NOT guess from filename. Do NOT give a normal result unless you have carefully checked the image.",
    "",
    "TASK 1 - BODY PART IDENTIFICATION (if requested):",
    "- Identify the visible body part from the image. Choose the best match: hand, finger, wrist, forearm, elbow, humerus/upper arm, shoulder, foot, ankle, leg, knee, thigh/femur, hip, pelvis, spine, chest/ribs, skull, neck, abdomen, or 'Uncertain / Non-anatomical image'.",
    "- Give a short visual reason in bodyPartBasis (what bones/shapes you see). If unclear/cropped, say so in uncertainty.",
    "",
    "TASK 2 - ABNORMALITY / FRACTURE CHECK (if requested):",
    "- Carefully check bone continuity and alignment. Look for: a dark line/crack across bone, cortical break/step-off, gap/discontinuity, angulation, displacement, abnormal bend, missing bone alignment, swelling/soft-tissue shadow.",
    "- If you see ANY possible break, crack, discontinuity, angulation, or suspicious bone line: set urgency='urgent-review' and set summary to clearly say 'Broken bone/fracture suspected. Urgent medical support is required.' Also list the visible sign in findings.",
    "- If there is a suspicious but unclear sign: set urgency='urgent-review' and say 'Possible broken bone/fracture. Urgent medical support is required.' Explain what looks unusual.",
    "- Only set urgency='no-obvious-issue' when the image is clear and you checked bone edges/continuity and see no obvious break/displacement. Set summary to 'No obvious broken bone detected. It looks normal in this view.'",
    "- If image is blurry/cropped/unclear/non-anatomical: set urgency='inconclusive' and explain why clearly.",
    "- NEVER miss an obvious fracture. When in doubt, prefer 'urgent-review' over 'no-obvious-issue'.",
    "",
    "TASK 3 - REPORT (if requested): short plain-language summary of the requested findings only.",
    "",
    "Style rules: use simple everyday language. No diagnosis. No treatment advice. No confidence percentages.",
    `Scan metadata (context only): name=${scanName}, width=${scanWidth || "unknown"}, height=${scanHeight || "unknown"}, sizeBytes=${scanSizeBytes || "unknown"}.`,
    `Options: bodyPartIdentification=${flags.bodyPartIdentification}, abnormalityDetection=${flags.abnormalityDetection}, reportGeneration=${flags.reportGeneration}.`,
    flags.bodyPartIdentification
      ? "Fill bodyPart/bodyPartBasis/uncertainty from what you see."
      : "Body part identification not requested: bodyPart='Not requested', bodyPartBasis='Body part identification was not selected.', uncertainty='Body part identification was not selected.'",
    flags.abnormalityDetection
      ? "Fill summary/urgency/findings from what you see. Include at least one clear observation."
      : "Abnormality detection not requested: summary='Abnormality detection was not selected.', urgency='inconclusive', findings=[].",
    flags.reportGeneration
      ? "Fill report with a short plain report using only requested findings."
      : "Set report=''.",
  ].join("\n");

  let upstream: Response;
  try {
    upstream = await callProvider(provider, instructions, imageDataUrl, mimeType, imageBytes);
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return jsonError(
      timedOut
        ? "Vision analysis timed out before the provider responded. Please retry."
        : "The vision service could not be reached. Check the server's network/provider status and retry.",
      502,
    );
  }

  if (upstream.status === 429) {
    return jsonError(`The ${providerLabel(provider)} vision service is rate-limited or out of quota right now. Wait a moment, then retry.`, 429);
  }
  if (upstream.status === 401 || upstream.status === 403) {
    return jsonError(
      `The configured ${providerLabel(provider)} API key is invalid or does not have access to this model. Update the server environment variable (Vercel: Project Settings → Environment Variables, then redeploy; local: .env.local then restart) and retry.`,
      503,
      { configured: false },
    );
  }
  if (!upstream.ok) {
    let detail = "";
    try {
      const errBody = (await upstream.json()) as { error?: { message?: string }; message?: string };
      detail = errBody?.error?.message || errBody?.message || "";
    } catch {
      // ignore
    }
    const safeDetail = detail ? ` (${detail.slice(0, 160)})` : "";
    return jsonError(`Vision analysis failed at the ${providerLabel(provider)} provider${safeDetail}. Please retry.`, 502);
  }

  let responseBody: unknown;
  try {
    responseBody = await upstream.json();
  } catch {
    return jsonError("The vision service returned an unreadable response. Please retry.", 502);
  }

  const outputText = extractOutputText(provider, responseBody);
  if (!outputText) {
    return jsonError("The vision service returned no structured findings. Please retry.", 502);
  }

  let result: unknown;
  try {
    result = JSON.parse(outputText);
  } catch {
    return jsonError("The vision service returned malformed findings. Please retry.", 502);
  }
  if (!isVisionResult(result)) {
    return jsonError("The vision service returned invalid findings. Please retry.", 502);
  }

  if (!flags.bodyPartIdentification) {
    result.bodyPart = "Not requested";
    result.bodyPartBasis = "Body part identification was not selected.";
    if (!flags.abnormalityDetection) result.uncertainty = "Body part identification was not selected.";
  }
  if (!flags.abnormalityDetection) {
    result.summary = "Abnormality detection was not selected.";
    result.urgency = "inconclusive";
    result.findings = [];
  }
  if (!flags.reportGeneration) {
    result.report = "";
  } else {
    // Build report deterministically from returned vision findings + scan metadata + selected options.
    const lines: string[] = [];
    lines.push("SCANOVA educational visual report (not a diagnosis)");
    lines.push(`Scan: ${scanName} (${scanWidth || "?"} x ${scanHeight || "?"}, ${scanSizeBytes ? (scanSizeBytes / (1024 * 1024)).toFixed(2) + " MB" : "size unknown"})`);
    lines.push("");
    if (flags.bodyPartIdentification) {
      lines.push(`Visible body part: ${result.bodyPart}`);
      lines.push(`Basis: ${result.bodyPartBasis}`);
      if (result.uncertainty) lines.push(`Uncertainty: ${result.uncertainty}`);
      lines.push("");
    }
    if (flags.abnormalityDetection) {
      lines.push(`Review tier: ${result.urgency}`);
      lines.push(`Summary: ${result.summary}`);
      if (result.findings.length) {
        lines.push("Observations:");
        for (const f of result.findings) {
          lines.push(`- ${f.observation}${f.technicalNote ? ` (Technical note: ${f.technicalNote})` : ""}`);
        }
      } else {
        lines.push("Observations: No specific visual observation was returned. This is not a normal-result determination.");
      }
      lines.push("");
    }
    lines.push("Safety: Educational only. AI visual observations can be wrong or miss injuries. Seek prompt in-person clinician/radiology review for a suspected fracture or urgent finding.");
    result.report = lines.join("\n");
  }

  return Response.json({ ...result, provider: provider.name, model: provider.model }, { headers: { "Cache-Control": "no-store" } });
}
