import { Component, type ErrorInfo, type ReactNode } from "react";
import { ErrorState } from "./StatePanels";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Unhandled UI error:", error, info.componentStack);
  }

  override render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 32, maxWidth: 640, margin: "0 auto" }}>
          <ErrorState
            title="Unexpected console error"
            error={this.state.error}
            onRetry={() => this.setState({ error: null })}
          />
        </div>
      );
    }
    return this.props.children;
  }
}
