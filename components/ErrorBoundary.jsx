"use client";

import { Component } from "react";
import { T, DISPLAY } from "@/lib/tokens";

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    // Log to console for debugging — no third-party error reporting yet
    console.error("[forge:boundary]", error, errorInfo);
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  handleClearAndReload = () => {
    // Deletes exactly four device-level flags and nothing else. None of them
    // holds training data: losing one re-shows Welcome, a milestone or the
    // install hint, or forgets the last-sync time until the next sync.
    // Deliberately NOT here (wipe protocol): forge:programmeBlock and
    // forge:weekConfig stay the fallback until a profile has adopted its own
    // copy (lib/storage.js), and forge:pendingPushes is the unsent-sync queue.
    // Every forge:<profile>:* store survives.
    if (typeof window === "undefined") return;
    import("@/lib/storage")
      .then((m) => m.flushPendingPushes?.())
      .catch(() => {})
      .finally(() => {
        const FLAG_KEYS = ["forge:onboarded", "forge:lastSyncAt", "forge:tonnageMilestoneSeen", "forge:iosInstallDismissed"];
        for (const k of FLAG_KEYS) localStorage.removeItem(k);
        window.location.reload();
      });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: "100vh",
            background: T.ground,
            color: T.ink,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            padding: 32,
            fontFamily: T.text,
          }}
        >
          <div
            style={{
              ...DISPLAY,
              fontSize: 34,
              marginBottom: 16,
              color: T.ink,
            }}
          >
            Something broke
          </div>
          <p
            style={{
              fontSize: 14,
              color: T.ink2,
              textAlign: "center",
              maxWidth: 320,
              lineHeight: 1.6,
              marginBottom: 32,
            }}
          >
            The app tripped over itself. Your training on this device is safe.
          </p>

          <div style={{ display: "flex", gap: 12 }}>
            <button
              onClick={this.handleReset}
              style={{
                background: T.commit,
                color: T.commitInk,
                border: "none",
                borderRadius: T.r,
                padding: "14px 28px",
                fontSize: 14,
                fontWeight: 500,
                cursor: "pointer",
              }}
            >
              Try again
            </button>
            <button
              onClick={this.handleClearAndReload}
              style={{
                background: T.surface,
                color: T.ink2,
                border: "none",
                boxShadow: T.elev,
                borderRadius: T.r,
                padding: "14px 28px",
                fontSize: 14,
                fontWeight: 500,
                cursor: "pointer",
              }}
            >
              Clear cache
            </button>
          </div>

          {process.env.NODE_ENV === "development" && this.state.error && (
            <pre
              style={{
                marginTop: 32,
                padding: 16,
                background: T.well,
                borderRadius: T.r,
                fontSize: 11,
                color: T.ink2,
                maxWidth: "90vw",
                overflow: "auto",
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
              }}
            >
              {this.state.error.toString()}
              {"\n"}
              {this.state.error.stack}
            </pre>
          )}
        </div>
      );
    }

    return this.props.children;
  }
}
