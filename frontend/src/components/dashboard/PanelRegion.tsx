import type { ReactNode } from "react";

/**
 * A panel's content as a named region with a heading, so screen reader users
 * can move between panels by landmark or heading (WCAG 1.3.1, 2.4.6).
 */
export function PanelRegion({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  const headingId = `panel-heading-${id}`;
  return (
    <section aria-labelledby={headingId} className="h-full overflow-hidden bg-page">
      <h2 id={headingId} className="sr-only">
        {title}
      </h2>
      {children}
    </section>
  );
}
