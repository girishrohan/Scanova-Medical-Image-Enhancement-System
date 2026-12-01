"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Menu, X } from "lucide-react";
import { COLORS, APP_NAME, APP_VERSION } from "@/lib/config";
// auth removed

const NAV_LINKS = [
  { label: "Dashboard", href: "/dashboard" },
  { label: "Image Enhancement", href: "/image-enhancement" },
  { label: "X-Ray Mirror AR", href: "/xray-mirror" },
  { label: "AI Analysis", href: "/ai-analysis" },
  { label: "Histogram", href: "/histogram-analysis" },
  { label: "Image Info", href: "/image-information" },
  { label: "Comparison", href: "/image-comparison" },
  { label: "About", href: "/about" },
];

export default function Navbar() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <>
      <header style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        padding: "1rem 2rem",
        background: "#ffffff",
        borderBottom: "1px solid #e2e8f0",
        gap: "1rem",
      }}>
        <Link href="/" style={{ display: "flex", alignItems: "center", gap: "0.75rem", textDecoration: "none", flexShrink: 0 }}>
          <div style={{
            width: "36px",
            height: "36px",
            borderRadius: "8px",
            background: "#0f2c4d",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "white",
            fontSize: "1.1rem",
            fontWeight: 700,
          }} aria-label="Scanova Home">
            S
          </div>
          <div>
            <span style={{ fontWeight: 700, fontSize: "1rem", color: "#0f2c4d" }}>{APP_NAME}</span>
            <span style={{ color: "#64748b", fontSize: "0.8rem", marginLeft: "0.5rem" }}>v{APP_VERSION}</span>
          </div>
        </Link>

        {/* Desktop navigation (visible on md+ screens) */}
        <nav className="desktop-nav" style={{
          display: "none",
          alignItems: "center",
          gap: "0.25rem",
          flex: "1",
          justifyContent: "center",
          flexWrap: "wrap",
        }}>
          {NAV_LINKS.map((link) => (
            <Link
              key={link.label}
              href={link.href}
              style={{
                padding: "0.4rem 0.75rem",
                borderRadius: "6px",
                color: "#0f2c4d",
                textDecoration: "none",
                fontSize: "0.9rem",
                fontWeight: 500,
                whiteSpace: "nowrap",
              }}
            >
              {link.label}
            </Link>
          ))}
        </nav>

        {/* Mobile menu toggle (visible on small screens) */}
        <button
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          aria-label="Toggle navigation menu"
          aria-expanded={mobileMenuOpen}
          className="mobile-menu-btn"
          style={{
            display: "none",
            background: "none",
            border: "1px solid #e2e8f0",
            borderRadius: "6px",
            padding: "0.5rem",
            cursor: "pointer",
            color: "#475569",
          }}
        >
          {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
        </button>

        <div style={{ display: "flex", alignItems: "center", gap: "1rem", flexShrink: 0 }} />
      </header>

      {/* Mobile drawer */}
      {mobileMenuOpen && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 100,
            background: "rgba(0,0,0,0.5)",
          }}
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            style={{
              position: "absolute",
              top: 0,
              right: 0,
              width: "280px",
              height: "100%",
              background: "white",
              padding: "1.5rem",
              boxShadow: "-4px 0 20px rgba(0,0,0,0.15)",
              overflowY: "auto",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1.5rem" }}>
              <span style={{ fontWeight: 700, fontSize: "1.1rem", color: "#0f2c4d" }}>Navigation</span>
              <button
                onClick={() => setMobileMenuOpen(false)}
                style={{ background: "none", border: "none", fontSize: "1.5rem", cursor: "pointer", color: "#475569" }}
                aria-label="Close menu"
              >
                ✕
              </button>
            </div>
            <nav style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
              {NAV_LINKS.map((link) => (
                <Link
                  key={link.label}
                  href={link.href}
                  onClick={() => setMobileMenuOpen(false)}
                  style={{
                    padding: "0.75rem 1rem",
                    borderRadius: "8px",
                    color: "#0f2c4d",
                    textDecoration: "none",
                    fontSize: "0.95rem",
                    fontWeight: 500,
                    background: "#f8fafc",
                  }}
                >
                  {link.label}
                </Link>
              ))}
            </nav>
            {/* Auth removed */}
          </div>
        </div>
      )}

      <style>{`
        @media (min-width: 768px) {
          .mobile-menu-btn { display: none !important; }
          .desktop-nav { display: flex !important; }
        }
        @media (max-width: 767px) {
          .mobile-menu-btn { display: flex !important; }
          .desktop-nav { display: none !important; }
        }
      `}</style>
    </>
  );
}