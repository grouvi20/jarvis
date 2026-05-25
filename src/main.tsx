import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null; info: string }
> {
  constructor(p: { children: React.ReactNode }) {
    super(p);
    this.state = { error: null, info: "" };
  }
  static getDerivedStateFromError(error: Error) {
    return { error, info: "" };
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("React error:", error, info);
    this.setState({ info: info.componentStack || "" });
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{
          padding: 24, color: "#ff7a8a", background: "#05060a",
          fontFamily: "ui-monospace, Menlo, Consolas, monospace",
          height: "100vh", overflow: "auto", whiteSpace: "pre-wrap", fontSize: 13,
        }}>
          <h2 style={{ color: "#e7eaf3", marginTop: 0 }}>JARVIS crashed on load</h2>
          <div style={{ color: "#e7eaf3", marginBottom: 8 }}>{this.state.error.name}: {this.state.error.message}</div>
          <details open>
            <summary style={{ cursor: "pointer", color: "#7aa2ff" }}>Stack</summary>
            <div style={{ marginTop: 8 }}>{this.state.error.stack}</div>
          </details>
          {this.state.info && (
            <details open>
              <summary style={{ cursor: "pointer", color: "#7aa2ff", marginTop: 12 }}>Component stack</summary>
              <div style={{ marginTop: 8 }}>{this.state.info}</div>
            </details>
          )}
          <div style={{ marginTop: 24, color: "#8a94ad" }}>
            Ctrl+Shift+I — DevTools. Press F5 to reload.
          </div>
          <button
            onClick={async () => {
              try { await (window as any).jarvis?.settings?.set?.({}); } catch {}
              location.reload();
            }}
            style={{
              marginTop: 16, padding: "8px 16px", background: "#7aa2ff",
              border: "none", color: "#000", borderRadius: 6, cursor: "pointer",
            }}
          >
            Сбросить настройки и перезагрузить
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

window.addEventListener("error", (ev) => {
  console.error("window.error:", ev.error || ev.message);
});
window.addEventListener("unhandledrejection", (ev) => {
  console.error("unhandledrejection:", ev.reason);
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
