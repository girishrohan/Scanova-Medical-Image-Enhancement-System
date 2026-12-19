type Props = {
  guessedPart: string;
};

function pickRegion(guess: string): string {
  const g = guess.toLowerCase();
  if (g.includes("chest")) return "chest";
  if (g.includes("spine")) return "spine";
  if (g.includes("hand") || g.includes("wrist") || g.includes("foot")) return "hand";
  if (g.includes("knee") || g.includes("pelvis") || g.includes("joint")) return "knee";
  if (g.includes("leg") || g.includes("long bone")) return "leg";
  if (g.includes("arm") || g.includes("limb")) return "arm";
  return "unknown";
}

export default function BodyReference({ guessedPart }: Props) {
  const active = pickRegion(guessedPart);
  const base = "#d7e3f3";
  const hi = "#0ea5a5";
  const stroke = "#94a3b8";
  const fill = (key: string) => (active === key ? hi : base);

  return (
    <div style={{ border: "1px solid #e2e8f0", borderRadius: "8px", padding: "0.75rem", background: "#fff" }}>
      <p style={{ margin: "0 0 0.5rem 0", fontSize: "0.85rem", fontWeight: 700, color: "#0f2b46" }}>
        Body map (rough guess)
      </p>
      <div style={{ display: "flex", gap: "0.75rem", alignItems: "flex-start" }}>
        <svg viewBox="0 0 120 220" width="120" height="220" aria-label="Human body reference map" role="img">
          <circle cx="60" cy="22" r="14" fill={base} stroke={stroke} />
          <rect x="48" y="38" width="24" height="18" rx="5" fill={fill("chest")} stroke={stroke} /> {/* neck/upper */}
          <rect x="40" y="56" width="40" height="44" rx="8" fill={fill("chest")} stroke={stroke} /> {/* chest/torso */}
          <rect x="44" y="100" width="32" height="28" rx="7" fill={fill("spine")} stroke={stroke} /> {/* abdomen/spine */}
          <rect x="26" y="58" width="12" height="40" rx="6" fill={fill("arm")} stroke={stroke} /> {/* left arm */}
          <rect x="82" y="58" width="12" height="40" rx="6" fill={fill("arm")} stroke={stroke} /> {/* right arm */}
          <rect x="22" y="98" width="14" height="18" rx="6" fill={fill("hand")} stroke={stroke} /> {/* left hand */}
          <rect x="84" y="98" width="14" height="18" rx="6" fill={fill("hand")} stroke={stroke} /> {/* right hand */}
          <rect x="44" y="128" width="14" height="42" rx="6" fill={fill("leg")} stroke={stroke} /> {/* left leg */}
          <rect x="62" y="128" width="14" height="42" rx="6" fill={fill("leg")} stroke={stroke} /> {/* right leg */}
          <rect x="42" y="170" width="18" height="14" rx="5" fill={fill("knee")} stroke={stroke} /> {/* left knee */}
          <rect x="60" y="170" width="18" height="14" rx="5" fill={fill("knee")} stroke={stroke} /> {/* right knee */}
          <rect x="42" y="184" width="18" height="26" rx="6" fill={fill("leg")} stroke={stroke} /> {/* left lower leg */}
          <rect x="60" y="184" width="18" height="26" rx="6" fill={fill("leg")} stroke={stroke} /> {/* right lower leg */}
        </svg>
        <div style={{ fontSize: "0.8rem", color: "#475569", lineHeight: 1.6 }}>
          <p style={{ margin: "0 0 0.35rem 0" }}>
            <span style={{ display: "inline-block", width: 10, height: 10, background: hi, borderRadius: 2, marginRight: 6, verticalAlign: "middle" }} />
            Highlighted = rough guess
          </p>
          <p style={{ margin: 0 }}>
            Guess: <strong style={{ color: "#0f2b46" }}>{guessedPart}</strong>
          </p>
          <p style={{ margin: "0.35rem 0 0 0", color: "#64748b" }}>
            This is only a rough guide, not a confirmed body-part detection.
          </p>
        </div>
      </div>
    </div>
  );
}
