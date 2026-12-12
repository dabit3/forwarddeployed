"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useLayoutEffect, useState, type ReactNode } from "react";

// Only a same-tab Next navigation sets this; copied job URLs never carry a search.
let pending: { job: string; results: string } | undefined;

export function PostingLink({ href, sibling, children }: { href: string; sibling?: boolean; children: ReactNode }) {
  function navigate() {
    const results = sibling ? history.state?.fromResults : location.pathname + location.search;
    pending = results ? { job: href, results } : undefined;
  }

  return (
    <Link href={href} replace={sibling} prefetch={sibling ? false : null} onNavigate={navigate}>
      {children}
    </Link>
  );
}

export default function ResultsLink() {
  const router = useRouter();
  const pathname = usePathname();
  const [results, setResults] = useState<string>();

  useLayoutEffect(() => {
    if (pending?.job === pathname) {
      history.replaceState({ ...history.state, fromResults: pending.results }, "");
    }
    pending = undefined;
    setResults(history.state?.fromResults);
  }, [pathname]);

  if (!results) return <Link className="back" href="/">All roles</Link>;
  return (
    <Link className="back" href={results} onNavigate={(e) => {
      e.preventDefault();
      router.back();
    }}>
      Back to results
    </Link>
  );
}
