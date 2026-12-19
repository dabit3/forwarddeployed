"use client";

export default function SkipLink({ target, children }: { target: string; children: string }) {
  return (
    <a
      href={`#${target}`}
      className="skip-link"
      onClick={(e) => {
        // Native fragment navigation would insert an extra step before Back to results.
        const main = document.getElementById(target);
        if (!main) return;
        e.preventDefault();
        main.scrollTop = 0;
        main.focus();
        main.scrollIntoView();
      }}
    >
      {children}
    </a>
  );
}
