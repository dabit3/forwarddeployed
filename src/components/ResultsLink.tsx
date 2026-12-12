"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLayoutEffect, useState } from "react";

// Only a same-tab Next navigation sets this; copied job URLs never carry a search.
let pending: { job: string; results: string } | undefined;

export function rememberResults(job: string) {
  pending = { job, results: location.pathname + location.search };
}

export default function ResultsLink() {
  const router = useRouter();
  const [results, setResults] = useState<string>();

  useLayoutEffect(() => {
    if (pending?.job === location.pathname) {
      history.replaceState({ ...history.state, fromResults: pending.results }, "");
    }
    pending = undefined;
    setResults(history.state?.fromResults);
  }, []);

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
