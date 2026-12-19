"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeftRight, UploadCloud } from "lucide-react";
import Link from "next/link";
import { COLORS } from "@/lib/config";
import { useSharedImage } from "@/lib/image-context";
import { analyzeImage, type AnalysisOptions, type AnalysisResult } from "@/lib/ai-analysis";
import BodyReference from "@/components/body-reference";

const initialOptions: AnalysisOptions = {
  bodyPartIdentification: true,
  abnormalityDetection: true,
  reportGeneration: false,
};

const allowedTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
const maxImageSize = 30 * 1024 * 1024;

export default function AIAnalysisPage() {
  const { image: sharedImage, setImage: setSharedImage, clearImage } = useSharedImage();
  const [options, setOptions] = useState(initialOptions);
  const [analysis, setAnalysis] = useState<{
    scanUrl: string;
    result: AnalysisResult;
    options: AnalysisOptions;
    processingTime: string;
  } | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState("");
  const analysisController = useRef<AbortController | null>(null);
  const requestId = useRef(0);

  useEffect(() => {
    analysisController.current?.abort();
    analysisController.current = null;
    requestId.current += 1;
    setAnalysis(null);
    setAnalyzing(false);
    setError("");
  }, [sharedImage]);

  const handleImageUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!allowedTypes.has(file.type.toLowerCase())) {
      setError("Use a PNG, JPEG, or WebP image for vision analysis.");
      return;
    }
    if (file.size === 0 || file.size > maxImageSize) {
      setError(file.size ? "Choose an image under 30 MB." : "The selected image is empty.");
      return;
    }
    try {
      const url = URL.createObjectURL(file);
      const imageElement = new Image();
      imageElement.src = url;
      await imageElement.decode();
      setSharedImage({ url, name: file.name, width: imageElement.naturalWidth, height: imageElement.naturalHeight, size: file.size });
    } catch {
      setError("This image could not be decoded. Select a valid PNG, JPEG, or WebP image.");
    }
  };

  const runAnalysis = useCallback(async () => {
    if (!sharedImage) return;
    analysisController.current?.abort();
    const controller = new AbortController();
    analysisController.current = controller;
    const currentRequest = ++requestId.current;
    const selectedOptions = { ...options };
    const startedAt = performance.now();

    setAnalyzing(true);
    setError("");
    setAnalysis(null);
    try {
      const result = await analyzeImage(
        sharedImage.url,
        sharedImage.name,
        selectedOptions,
        controller.signal,
        { width: sharedImage.width, height: sharedImage.height, size: sharedImage.size },
      );
      if (currentRequest !== requestId.current) return;
      setAnalysis({ scanUrl: sharedImage.url, result, options: selectedOptions, processingTime: `${((performance.now() - startedAt) / 1000).toFixed(1)} s` });
    } catch (caught) {
      if (controller.signal.aborted || currentRequest !== requestId.current) return;
      setError(caught instanceof Error ? caught.message : "Vision analysis failed. Please retry.");
    } finally {
      if (currentRequest === requestId.current) {
        setAnalyzing(false);
        analysisController.current = null;
      }
    }
  }, [options, sharedImage]);

  const updateOption = (key: keyof AnalysisOptions, checked: boolean) => {
    analysisController.current?.abort();
    analysisController.current = null;
    requestId.current += 1;
    setAnalyzing(false);
    setOptions((current) => ({ ...current, [key]: checked }));
    setAnalysis(null);
    setError("");
  };

  const activeAnalysis = analysis && sharedImage && analysis.scanUrl === sharedImage.url ? analysis : null;
  const urgent = activeAnalysis?.result.urgency === "urgent-review";

  return (
    <main style={{ minHeight: "100vh", background: COLORS.background, padding: "2rem" }}>
      <header style={{ marginBottom: "1.25rem" }}>
        <h1 style={{ color: COLORS.navy, margin: "0 0 0.5rem", fontSize: "1.75rem", fontWeight: 800 }}>AI Analysis</h1>
        <p style={{ color: COLORS.muted, margin: 0, fontSize: "0.9rem" }}>Image-grounded visual observations for educational review</p>
      </header>

      <section aria-label="Medical safety notice" style={{ background: "#fef9f2", border: "1px solid #fed8b1", borderRadius: "8px", padding: "1rem", marginBottom: "1.5rem" }}>
        <p style={{ color: COLORS.text, margin: 0, fontSize: "0.9rem", lineHeight: 1.5 }}>
          <strong>Educational only — not a medical diagnosis.</strong> AI visual observations can be wrong or miss injuries and must not replace a qualified clinician or radiologist. Seek prompt in-person review for a suspected fracture or urgent finding.
        </p>
      </section>

      {error && (
        <div role="alert" style={{ background: "#fef2f2", border: "1px solid #fecaca", borderRadius: "8px", padding: "0.75rem 1rem", marginBottom: "1rem", color: "#991b1b" }}>
          <p style={{ margin: 0 }}>{error}</p>
          <p style={{ margin: "0.5rem 0 0", fontSize: "0.8rem", color: "#7f1d1d", lineHeight: 1.5 }}>
            Deployment note: set the key in server environment variables (Vercel: Project Settings → Environment Variables), then redeploy. <code>.env.local</code> is for local development only.
          </p>
          {sharedImage && (
            <button type="button" onClick={runAnalysis} disabled={analyzing} style={{ marginTop: "0.5rem", padding: "0.4rem 0.75rem" }}>
              Retry
            </button>
          )}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 2fr) minmax(280px, 1fr)", gap: "1rem", marginBottom: "1.5rem" }}>
        <section style={{ background: "white", borderRadius: "12px", padding: "1.5rem", border: "1px solid #e2e8f0" }}>
          <h2 style={{ color: COLORS.navy, margin: "0 0 1rem", fontSize: "1.2rem" }}>Active scan</h2>
          <label style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", padding: "0.65rem 0.9rem", border: "1px solid #cbd5e1", borderRadius: "8px", cursor: "pointer", color: COLORS.blue }}>
            <UploadCloud size={18} />
            {sharedImage ? "Replace scan" : "Choose scan"}
            <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleImageUpload} style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0, 0, 0, 0)" }} />
          </label>

          {sharedImage ? (
            <>
              <p style={{ color: COLORS.muted, fontSize: "0.85rem", overflowWrap: "anywhere" }}>
                {sharedImage.name} · {sharedImage.width || "?"} × {sharedImage.height || "?"} · {(sharedImage.size / (1024 * 1024)).toFixed(2)} MB
              </p>
              <img src={sharedImage.url} alt="Active scan for visual analysis" style={{ display: "block", maxWidth: "100%", maxHeight: "360px", objectFit: "contain", border: "1px solid #e2e8f0", borderRadius: "8px" }} />
              <div style={{ display: "flex", gap: "0.75rem", marginTop: "1rem" }}>
                <button type="button" onClick={runAnalysis} disabled={analyzing || !Object.values(options).some(Boolean)} style={{ flex: 1, padding: "0.75rem", border: 0, borderRadius: "8px", background: analyzing ? "#cbd5e1" : COLORS.teal, color: "white", fontWeight: 600, cursor: analyzing ? "wait" : "pointer" }}>
                  {analyzing ? "Analyzing image…" : "Run vision analysis"}
                </button>
                <button type="button" onClick={clearImage} disabled={analyzing} style={{ padding: "0.75rem", border: "1px solid #cbd5e1", borderRadius: "8px", background: "white" }}>
                  Clear
                </button>
              </div>
              <p style={{ color: COLORS.muted, fontSize: "0.78rem", lineHeight: 1.5 }}>
                The selected image is sent to the configured vision provider for analysis. The provider/model is shown with the result.
              </p>
            </>
          ) : (
            <p style={{ color: COLORS.muted }}>Choose an image or load a scan in the dashboard first.</p>
          )}
        </section>

        <section style={{ background: "white", borderRadius: "12px", padding: "1.5rem", border: "1px solid #e2e8f0" }}>
          <h2 style={{ color: COLORS.navy, margin: "0 0 1rem", fontSize: "1.05rem" }}>Analysis options</h2>
          <div style={{ display: "grid", gap: "0.8rem" }}>
            {(["bodyPartIdentification", "abnormalityDetection", "reportGeneration"] as const).map((key) => {
              const label = key === "bodyPartIdentification" ? "Body Part Identification" : key === "abnormalityDetection" ? "Abnormality Detection" : "Report Generation";
              return (
                <label key={key} style={{ display: "flex", alignItems: "center", gap: "0.5rem", cursor: "pointer" }}>
                  <input type="checkbox" checked={options[key]} onChange={(event) => updateOption(key, event.target.checked)} />
                  <span>{label}</span>
                </label>
              );
            })}
          </div>
          <p style={{ color: COLORS.muted, fontSize: "0.8rem", lineHeight: 1.5 }}>
            Reports are composed only from selected findings and the active scan metadata.
          </p>
        </section>
      </div>

      {activeAnalysis && (
        <section aria-live="polite" style={{ background: "white", borderRadius: "12px", padding: "1.5rem", border: "1px solid #e2e8f0", marginBottom: "1.5rem" }}>
          <h2 style={{ color: COLORS.navy, margin: "0 0 1rem", fontSize: "1.2rem" }}>Results</h2>

          {activeAnalysis.options.bodyPartIdentification && (
            <div style={{ background: "#f0f9ff", border: "1px solid #bae6fd", borderRadius: "8px", padding: "1rem", marginBottom: "1rem" }}>
              <p style={{ margin: 0, color: COLORS.navy, fontSize: "1rem", fontWeight: 700 }}>Body part: {activeAnalysis.result.bodyPart}</p>
              <p style={{ margin: "0.35rem 0 0", color: COLORS.text, lineHeight: 1.6 }}>{activeAnalysis.result.bodyPartBasis}</p>
              <div style={{ marginTop: "0.75rem" }}>
                <BodyReference guessedPart={activeAnalysis.result.bodyPart} />
              </div>
            </div>
          )}

          {activeAnalysis.options.abnormalityDetection && (
            <div style={{ background: urgent ? "#fef2f2" : "#f8fafc", border: `1px solid ${urgent ? "#fecaca" : "#e2e8f0"}`, borderRadius: "8px", padding: "1rem", marginBottom: "1rem" }}>
              <p style={{ margin: "0 0 0.5rem", color: urgent ? "#991b1b" : COLORS.navy, fontSize: "1rem", fontWeight: 700 }}>
                {urgent ? "?? Broken bone suspected ? Urgent medical support required" : "What we found"}
              </p>
              <p style={{ margin: "0 0 0.75rem", color: COLORS.text, lineHeight: 1.6 }}>{activeAnalysis.result.summary}</p>
              {activeAnalysis.result.findings.length > 0 && (
                <ul style={{ margin: 0, paddingLeft: "1.2rem", color: COLORS.text }}>
                  {activeAnalysis.result.findings.map((finding, index) => (
                    <li key={`${index}-${finding.observation}`} style={{ marginBottom: "0.4rem", lineHeight: 1.5 }}>
                      {finding.observation}
                    </li>
                  ))}
                </ul>
              )}
              {urgent && <p style={{ margin: "0.75rem 0 0", color: "#7f1d1d", fontWeight: 600 }}>Please get urgent medical support now.</p>}
            </div>
          )}

          {activeAnalysis.options.reportGeneration && sharedImage && (
            <div style={{ marginTop: "0.25rem", padding: "1rem", background: "#f8fafc", borderRadius: "8px", border: "1px solid #e2e8f0" }}>
              <p style={{ margin: "0 0 0.5rem", color: COLORS.navy, fontSize: "1rem", fontWeight: 700 }}>Simple report</p>
              <pre style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere", color: COLORS.text, font: "inherit", lineHeight: 1.7 }}>
                {activeAnalysis.result.report || "No report was created."}
              </pre>
            </div>
          )}

          <p style={{ margin: "0.75rem 0 0", color: COLORS.muted, fontSize: "0.78rem" }}>
            {activeAnalysis.result.provider === "local" ? "Basic local check (no AI key connected)." : "AI analysis result."} Not a medical diagnosis.
          </p>
        </section>
      )}

      <Link href="/dashboard" style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", padding: "0.75rem", border: "1px solid #e2e8f0", borderRadius: "8px", textDecoration: "none", color: COLORS.blue }}>
        <ArrowLeftRight size={16} /> Back to Dashboard
      </Link>
    </main>
  );
}
