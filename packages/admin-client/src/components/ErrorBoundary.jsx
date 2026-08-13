import { Component } from 'react';

// React unmounts the entire tree when a render throws, which is how a single
// bad row turned the whole console into a blank screen. This contains the
// damage to the page that failed: the nav, the topbar, and the help widget
// stay usable, and the user is told what happened instead of staring at nothing.
//
// Still a class — hooks have no equivalent of componentDidCatch.
export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // The console still gets the real stack; the UI gets the readable version.
    console.error('Screen failed to render:', error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="screen-error">
        <h3>This screen couldn&apos;t be displayed</h3>
        <p className="muted">
          Something in the data on this page broke the view. The rest of the console still works — try again, or move to another
          screen.
        </p>
        <pre className="box mono">{error.message}</pre>
        <button type="button" className="btn primary" onClick={() => this.setState({ error: null })}>
          Try again
        </button>
      </div>
    );
  }
}
