import { Component, type ErrorInfo, type ReactNode } from 'react'

type ErrorBoundaryProps = {
  children: ReactNode
}

type ErrorBoundaryState = {
  hasError: boolean
}

/**
 * Last line of defense: an unexpected render error shows a calm recovery
 * screen instead of a blank page. No user data is lost, everything lives
 * in localStorage and the wallet.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Pact render error:', error, info.componentStack)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="error-screen" role="alert">
          <img alt="" src="/pact-logo.svg" />
          <h1>Something slipped.</h1>
          <p>
            An unexpected error interrupted the page. Your pacts and wallet are untouched, reload to pick up where you left off.
          </p>
          <button type="button" onClick={() => window.location.reload()}>
            Reload Pact
          </button>
        </div>
      )
    }

    return this.props.children
  }
}
