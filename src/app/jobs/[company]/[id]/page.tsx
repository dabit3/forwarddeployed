import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import Sidebar from "@/components/Sidebar";
import { companies, getPosting, getRoles, type PostingDetail } from "@/lib/jobs";
import { formatDate, postingHref } from "@/lib/roles";
import { postingJsonLd, postingMetadata, travelExpectation, workplaceLabel } from "@/lib/posting";
import { IncompleteSnapshotError } from "@/lib/snapshot";
import Footer from "@/components/Footer";

type Params = Promise<{ company: string; id: string }>;

// Job pages are built on first visit and then served from cache, refreshed hourly.
export const revalidate = 3600;

export function generateStaticParams(): { company: string; id: string }[] {
  return [];
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { company, id } = await params;
  const detail = await getPosting(decodeURIComponent(company), decodeURIComponent(id));
  return detail ? postingMetadata(detail.job) : { title: "Forward Deployed" };
}

function PostingLocations({ job, siblings }: Pick<PostingDetail, "job" | "siblings">) {
  if (!siblings.length) return <span>{job.location || "Unspecified"}</span>;

  const alternatives = [...siblings].sort((a, b) =>
    Number(b.remote) - Number(a.remote) || a.location.localeCompare(b.location),
  );
  const options = [job, ...alternatives].map((posting) => {
    const location = posting.location || "Unspecified";
    const label = posting.remote && !/remote/i.test(location) ? `${location} · Remote` : location;
    return { posting, label };
  });
  const links = options.map(({ posting, label }) => {
    const duplicate = options.some((o) => o.posting.id !== posting.id && o.label === label);
    const text = duplicate ? `${label} · ${posting.id.split("/")[1]}` : label;
    return posting.id === job.id ? (
      <strong key={posting.id} aria-current="page">{text}</strong>
    ) : (
      <Link key={posting.id} href={postingHref(posting)} replace prefetch={false}>{text}</Link>
    );
  });

  return (
    <nav aria-label="Choose location" className="posting-locations">
      {links.slice(0, 4)}
      {links.length > 4 && (
        <details key={job.id}>
          <summary>{links.length - 4} more</summary>
          {links.slice(4)}
        </details>
      )}
    </nav>
  );
}

export default async function JobPage({ params }: { params: Params }) {
  const { company, id } = await params;
  const [detail, roles] = await Promise.all([
    getPosting(decodeURIComponent(company), decodeURIComponent(id)),
    getRoles().catch((error: unknown) => {
      if (error instanceof IncompleteSnapshotError) return null;
      throw error;
    }),
  ]);
  if (!detail) notFound();
  const { job, html, siblings } = detail;
  const workplace = workplaceLabel(job);
  const travel = travelExpectation(html);
  const jsonLd = postingJsonLd(job, html);

  return (
    <>
      <a href="#job-details" className="skip-link">
        Skip to job details
      </a>
      {roles && <Sidebar roles={roles} companies={companies} filters={{}} />}
      <article id="job-details" role="main" tabIndex={-1}>
        <header>
          <Link href="/" className="back">
            All roles
          </Link>
          <h2>{job.title}</h2>
          <h3>{job.company}</h3>
          {job.postedAt && <p>Posted {formatDate(job.postedAt)}</p>}
        </header>
        <div className="article-body">
          <ul className="about-list">
            <li>
              <span>Location</span>
              <PostingLocations job={job} siblings={siblings} />
            </li>
            {workplace && (
              <li>
                <span>Workplace</span>
                <span>{workplace}</span>
              </li>
            )}
            {job.team && (
              <li>
                <span>Team</span>
                <span>{job.team}</span>
              </li>
            )}
            {job.compensation && (
              <li>
                <span>Compensation</span>
                <span>{job.compensation}</span>
              </li>
            )}
            {travel && (
              <li>
                <span>Travel</span>
                <q>{travel}</q>
              </li>
            )}
          </ul>

          <p className="apply">
            <a href={job.url} target="_blank" rel="noopener noreferrer">
              Apply at {job.company}
            </a>
          </p>

          {html ? (
            <div className="description" dangerouslySetInnerHTML={{ __html: html }} />
          ) : (
            <p className="empty">
              The full description lives on the <a href={job.url}>{job.company} job board</a>.
            </p>
          )}
        </div>
        <Footer />
        {jsonLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />}
      </article>
    </>
  );
}
