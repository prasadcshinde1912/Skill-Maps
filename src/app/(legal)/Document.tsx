import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { BrandMark } from "../../brand/Mark";
import type { ReactNode } from "react";
import { appName } from "../../map/config";
import styles from "./document.module.css";

type Section = { id: string; title: string; body: ReactNode };

export default function Document({
  page,
  summary,
  sections,
}: {
  page: "privacy" | "terms";
  summary: string;
  sections: Section[];
}) {
  return (
    <div className={styles.document}>
      <a className={styles.skip} href="#content">
        Skip to content
      </a>
      <header>
        <Link href="/" prefetch={false}>
          <BrandMark />
          {appName}
        </Link>
        <nav aria-label="Legal drafts">
          <Link href="/privacy" aria-current={page === "privacy" ? "page" : undefined}>
            Privacy Policy
          </Link>
          <Link href="/terms" aria-current={page === "terms" ? "page" : undefined}>
            Terms of Use
          </Link>
        </nav>
      </header>
      <main id="content" tabIndex={-1}>
        <div className={styles.intro}>
          <span>Draft for review</span>
          <h1>{page === "privacy" ? "Privacy Policy" : "Terms of Use"}</h1>
          <p>{summary}</p>
        </div>
        <div className={styles.columns}>
          <nav aria-label="On this page">
            <strong>On this page</strong>
            {sections.map(({ id, title }) => (
              <a key={id} href={"#" + id}>
                {title}
              </a>
            ))}
          </nav>
          <article>
            {sections.map(({ id, title, body }) => (
              <section key={id} aria-labelledby={id}>
                <h2 id={id} tabIndex={-1}>
                  {title}
                </h2>
                {body}
              </section>
            ))}
            <Link href="/" prefetch={false}>
              <ArrowLeft size={17} aria-hidden="true" />
              Back to map
            </Link>
          </article>
        </div>
      </main>
    </div>
  );
}
