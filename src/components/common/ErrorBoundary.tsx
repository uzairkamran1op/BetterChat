import { Component, type ErrorInfo, type ReactNode } from 'react';
import { BetterChatLogo } from './BetterChatLogo';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): State {
    let parsedMessage = error.message || 'An unexpected application error occurred.';
    try {
      const json = JSON.parse(error.message) as { error?: string; operationType?: string; path?: string };
      if (json.error && json.operationType) {
        parsedMessage = `Database ${json.operationType} error on ${json.path || 'record'}: ${json.error}`;
      }
    } catch {
      // Keep original message
    }
    return { hasError: true, message: parsedMessage };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('BetterChat ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[var(--bc-canvas)] text-[var(--bc-text)] p-6">
          <div className="max-w-md w-full border border-[var(--bc-border)] bg-[var(--bc-surface)] rounded-2xl p-8 space-y-5">
            <div className="flex items-center gap-3">
              <BetterChatLogo size={28} />
              <span className="font-display font-semibold text-lg tracking-tight">BetterChat</span>
            </div>
            <div className="space-y-2">
              <h1 className="font-display text-xl font-semibold">Something interrupted your session</h1>
              <p className="text-sm text-[var(--bc-text-secondary)] leading-relaxed break-words">
                {this.state.message}
              </p>
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full py-2.5 px-4 rounded-xl text-sm font-medium bg-[var(--bc-accent)] text-[var(--bc-accent-fg)] hover:opacity-90 transition-opacity cursor-pointer"
            >
              Reload BetterChat
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
