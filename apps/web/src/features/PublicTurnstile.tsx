import { useEffect, useRef, useState } from 'react';
type Widget = {
  render: (el: HTMLElement, options: Record<string, unknown>) => string;
  remove: (id: string) => void;
  reset: (id: string) => void;
};
export function PublicTurnstile({
  action,
  onToken,
  reset,
}: {
  action: string;
  onToken: (token: string) => void;
  reset: number;
}) {
  const container = useRef<HTMLDivElement>(null);
  const widget = useRef<string | undefined>(undefined);
  const [message, setMessage] = useState('Loading security verification…');
  const key = import.meta.env.PUBLIC_TURNSTILE_SITE_KEY;
  const api = () => (window as unknown as { turnstile?: Widget }).turnstile;
  useEffect(() => {
    onToken('');
    if (!key) {
      setMessage('Security verification unavailable. Contact us directly.');
      return;
    }
    let active = true;
    const render = () => {
      if (
        !active ||
        !container.current ||
        widget.current !== undefined ||
        !api()
      )
        return;
      try {
        widget.current = api()!.render(container.current, {
          sitekey: key,
          action,
          size: 'flexible',
          'response-field': false,
          callback: (token: string) => {
            if (active) {
              onToken(token);
              setMessage('');
            }
          },
          'expired-callback': () => {
            if (active) {
              onToken('');
              setMessage('Verification expired. Please verify again.');
            }
          },
          'error-callback': () => {
            if (active) {
              onToken('');
              setMessage('Verification failed. Please retry.');
            }
          },
        });
      } catch {
        setMessage('Security verification unavailable. Reload the page.');
      }
    };
    const timer = window.setInterval(render, 250);
    const timeout = window.setTimeout(() => {
      if (widget.current === undefined)
        setMessage(
          'Verification could not load. Reload or contact us directly.',
        );
    }, 15000);
    render();
    return () => {
      active = false;
      window.clearInterval(timer);
      window.clearTimeout(timeout);
      if (widget.current !== undefined) api()?.remove(widget.current);
      widget.current = undefined;
    };
  }, [action, key, onToken]);
  useEffect(() => {
    onToken('');
    if (widget.current !== undefined) api()?.reset(widget.current);
  }, [reset, onToken]);
  return (
    <div>
      <div ref={container} />
      {message && <p role="status">{message}</p>}
    </div>
  );
}
