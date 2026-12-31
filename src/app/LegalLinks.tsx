import { ArrowUpRight } from "lucide-react";

// Keep forms and map state in place. Never copy the current URL, token or location.
export function LegalLinks() {
  return (
    <span className="legal-links">
      <a href="/privacy" target="_blank" rel="noopener noreferrer">
        Privacy Policy<span className="sr-only"> (draft, opens in a new tab)</span>
      </a>
      <a href="/terms" target="_blank" rel="noopener noreferrer">
        Terms of Use<span className="sr-only"> (draft, opens in a new tab)</span>
      </a>
      <ArrowUpRight size={14} aria-hidden="true" />
    </span>
  );
}
