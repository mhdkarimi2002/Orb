import { useRef, useState } from 'react';
import { Copy } from 'lucide-react';

export function LinuxCommand({ command }: { command: string }) {
  const field = useRef<HTMLInputElement>(null);
  const [feedback, setFeedback] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setFeedback('Copied');
    } catch {
      field.current?.focus();
      field.current?.select();
      setFeedback('Press Ctrl+C to copy');
    }
  }

  return <section className="linux-command" aria-label="Linux command preview">
    <label className="field">
      Linux command
      <input ref={field} className="mono" value={command} readOnly spellCheck={false} onFocus={event => event.currentTarget.select()} />
    </label>
    <button className="small" type="button" onClick={copy}><Copy size={15} /> Copy command</button>
    {feedback && <span role="status">{feedback}</span>}
  </section>;
}
